import { expect, test } from "vitest";

import { checkFault, type Tab } from "../durability/check-fault.js";
import { FAULTS } from "../durability/faults.js";
import type { Bridge, DownloadRequest } from "../src/bridges/bridge.js";
import { jspiBridge } from "../src/bridges/jspi.js";
import { DiveComputerError } from "../src/errors.js";

/** Only pretends to be hidden. The test of the command really hides a tab. */
const VISIBLE_TAB: Tab = { setHidden: () => Promise.resolve() };

function check(bridge: Bridge, faultName: string, tab = VISIBLE_TAB) {
  const fault = FAULTS.find(({ name }) => name === faultName)!;
  return checkFault(bridge, fault, tab);
}

/** Creates a bridge that runs downloads differently from the JSPI bridge. */
function createBridge(
  run: (
    request: DownloadRequest,
    runWithJspi: (request: DownloadRequest) => Promise<void>,
  ) => Promise<void>,
): Bridge {
  return {
    ...jspiBridge,
    async prepare(model) {
      const download = await jspiBridge.prepare(model);
      return {
        ...download,
        run: (request) => run(request, (changed) => download.run(changed)),
      };
    },
  };
}

test("a bridge passes if it reports the failure and can start again", async () => {
  expect(await check(jspiBridge, "disconnect")).toEqual({
    passed: true,
    outcome: "connectionLost",
  });
});

test("the tab is hidden during the download, and shown again before the next one", async () => {
  const states: boolean[] = [];
  const tab: Tab = {
    setHidden(hidden) {
      states.push(hidden);
      return Promise.resolve();
    },
  };

  await check(jspiBridge, "hiddenTab", tab);

  expect(states).toEqual([true, false]);
});

test("a tab that cannot be hidden does not count against the bridge", async () => {
  const error = new Error("The tab stayed visible");
  const tab: Tab = {
    setHidden: (hidden) => (hidden ? Promise.reject(error) : Promise.resolve()),
  };

  await expect(check(jspiBridge, "hiddenTab", tab)).rejects.toBe(error);
});

test("a bridge does not pass if it hides that dives are missing", async () => {
  const bridge = createBridge((request, run) => run(request).catch(() => {}));

  expect(await check(bridge, "disconnect")).toEqual({
    passed: false,
    outcome: "finished",
    problem: "It finished with 0 of 1 dives",
  });
});

test("a bridge does not pass if it delivers a wrong dive", async () => {
  const bridge = createBridge((request, run) =>
    run({
      ...request,
      onDive: ({ id, rawData }) =>
        request.onDive({ id, rawData: rawData.with(100, rawData[100]! ^ 1) }),
    }),
  );

  expect(await check(bridge, "hiddenTab")).toEqual({
    passed: false,
    outcome: "finished",
    problem: "It delivered a wrong dive",
  });
});

test.each(["disconnect", "cancel"])(
  "a bridge does not pass %s if its error is unclear",
  async (fault) => {
    const bridge = createBridge((request, run) =>
      run(request).catch(() => {
        throw new RangeError("offset is out of bounds");
      }),
    );

    expect(await check(bridge, fault)).toEqual({
      passed: false,
      outcome: "unclearError",
      problem: "RangeError: offset is out of bounds",
    });
  },
);

test("a bridge does not pass if it reports a cancel that did not happen", async () => {
  const bridge = createBridge((request, run) =>
    run(request).catch(() => {
      throw new DOMException("Cancelled", "AbortError");
    }),
  );

  expect(await check(bridge, "disconnect")).toEqual({
    passed: false,
    outcome: "unclearError",
    problem: "AbortError: Cancelled",
  });
});

test("a bridge does not pass if it goes on after a cancel", async () => {
  const bridge = createBridge(async (request, run) => {
    await run(request).catch(() => {});
    await request.transport.read(20);
  });

  expect(await check(bridge, "cancel")).toMatchObject({
    passed: false,
    outcome: "unclearError",
    problem: expect.stringContaining("The replay differs") as string,
  });
});

test("a bridge does not pass if its error is about something else", async () => {
  const bridge = createBridge((request, run) =>
    run(request).catch(() => {
      throw new DiveComputerError("noDiveComputerChosen", "None was chosen");
    }),
  );

  expect(await check(bridge, "disconnect")).toEqual({
    passed: false,
    outcome: "noDiveComputerChosen",
    problem: "Its error should have been connectionLost",
  });
});

test("a bridge does not pass if it fails although the connection works", async () => {
  const bridge = createBridge(async (request, run) => {
    await run(request);
    throw new DiveComputerError("timeout", "It did not answer in time");
  });

  expect(await check(bridge, "hiddenTab")).toEqual({
    passed: false,
    outcome: "timeout",
    problem: "It should have finished",
  });
});

test("lost data takes as long as the timeout that the bridge passes on", async () => {
  const bridge = createBridge((request, run) => {
    const { transport } = request;
    const setTimeout = transport.setTimeout.bind(transport);
    transport.setTimeout = () => setTimeout(10);
    return run(request);
  });

  const start = performance.now();
  expect(await check(bridge, "lostData")).toMatchObject({ outcome: "timeout" });
  // libdivecomputer sets 3 seconds.
  expect(performance.now() - start).toBeLessThan(2500);
});

test("a bridge does not pass if it cannot start again", async () => {
  let downloads = 0;
  const bridge = createBridge(async (request, run) => {
    downloads++;
    await run(request);
    if (downloads > 1) throw new Error("The bridge is broken");
  });

  expect(await check(bridge, "disconnect")).toEqual({
    passed: false,
    outcome: "connectionLost",
    problem: "The next download did not work: Error: The bridge is broken",
  });
});
