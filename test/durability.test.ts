import { expect, test } from "vitest";

import { checkFault, type Tab } from "../durability/check-fault.js";
import { FAULTS } from "../durability/faults.js";
import type { Bridge, DownloadRequest } from "../src/bridges/bridge.js";
import { jspiBridge } from "../src/bridges/jspi.js";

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
    async setHidden(hidden) {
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

test("a bridge does not pass if its error is unclear", async () => {
  const bridge = createBridge((request, run) =>
    run(request).catch(() => {
      throw new RangeError("offset is out of bounds");
    }),
  );

  expect(await check(bridge, "disconnect")).toEqual({
    passed: false,
    outcome: "unclearError",
    problem: "RangeError: offset is out of bounds",
  });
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
