import { expect, onTestFinished, test, vi } from "vitest";

import {
  DiveComputerError,
  downloadDives,
  parseDive,
  type Dive,
  type DiveComputerDetails,
  type Model,
} from "../src/index.js";
import { FakeBluetooth, fromHex } from "./fakes/bluetooth.js";
import { removeJspi, removeWebBluetooth } from "./fakes/browser.js";
import {
  CLOSING_MESSAGE,
  createDive,
  FAILURES,
  FakePeregrine,
  PEREGRINE,
  PEREGRINE_BLUETOOTH,
  type Failure,
} from "./fakes/peregrine.js";
import { PEREGRINE_DIVE } from "./fakes/shearwater-dive.js";

const ENDED = [`write ${CLOSING_MESSAGE}`, "disconnect"];

async function collect(download: AsyncIterable<Dive>): Promise<Dive[]> {
  const dives: Dive[] = [];
  for await (const dive of download) dives.push(dive);
  return dives;
}

function endOfSession(peregrine: FakePeregrine): string[] {
  return peregrine.bluetooth.history.slice(-2);
}

test("downloads the raw dive data of every dive, newest first", async () => {
  const newest = createDive("6a000002", 1000);
  const oldest = createDive("69000001", 300);
  new FakePeregrine([newest, oldest]).bluetooth.install();

  expect(await collect(downloadDives(PEREGRINE))).toEqual([
    { id: "6a000002", rawData: newest },
    { id: "69000001", rawData: oldest },
  ]);
});

test("downloads every dive in parsed form too", async () => {
  new FakePeregrine([PEREGRINE_DIVE]).bluetooth.install();

  const [dive] = await collect(downloadDives(PEREGRINE));

  expect(dive!.parsed).toMatchObject({
    startTime: { year: 2026, month: 8, day: 26, hour: 10 },
    maxDepth: 18.3,
  });
  expect(await parseDive(PEREGRINE, dive!.rawData)).toEqual(dive!.parsed);
});

test("delivers an unreadable dive without the parsed form, and goes on", async () => {
  const unreadable = createDive("6a000002", 300);
  new FakePeregrine([unreadable, PEREGRINE_DIVE]).bluetooth.install();

  const dives = await collect(downloadDives(PEREGRINE));

  expect(dives).toHaveLength(2);
  expect(dives[0]).toStrictEqual({ id: "6a000002", rawData: unreadable });
  expect(dives[1]!.parsed).toBeDefined();
});

test("times out when the dive computer never answers, without freezing the page", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => false;
  peregrine.bluetooth.install();
  let longestPause = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    longestPause = Math.max(longestPause, performance.now() - last);
    last = performance.now();
  }, 10);

  await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
    code: "timeout",
  });

  clearInterval(timer);
  expect(longestPause).toBeGreaterThan(0);
  expect(longestPause).toBeLessThan(500);
});

test.each(FAILURES)(
  "delivers the dives that arrived before a failure, then disconnects and fails with $code",
  async ({ code, cause, arrivedDives }) => {
    const peregrine = new FakePeregrine([
      createDive("6a000002", 1000),
      createDive("69000001", 300),
    ]);
    cause(peregrine);
    peregrine.bluetooth.install();

    const ids: string[] = [];
    const download = (async () => {
      for await (const dive of downloadDives(PEREGRINE)) ids.push(dive.id);
    })();

    await expect(download).rejects.toBeInstanceOf(DiveComputerError);
    await expect(download).rejects.toMatchObject({ code });
    expect(ids).toEqual(["6a000002"].slice(0, arrivedDives));
    expect(peregrine.bluetooth.connected).toBe(false);
  },
);

test("ends the session before disconnecting after the last dive", async () => {
  const peregrine = new FakePeregrine([createDive("6a000002", 300)]);
  peregrine.bluetooth.install();

  await collect(downloadDives(PEREGRINE));

  expect(endOfSession(peregrine)).toEqual(ENDED);
});

test("stops and ends the session when the application leaves the loop", async () => {
  const peregrine = new FakePeregrine([
    createDive("6a000002", 300),
    createDive("69000001", 100_000),
  ]);
  peregrine.bluetooth.install();

  const ids: string[] = [];
  for await (const dive of downloadDives(PEREGRINE)) {
    ids.push(dive.id);
    break;
  }

  expect(ids).toEqual(["6a000002"]);
  expect(endOfSession(peregrine)).toEqual(ENDED);
  // The second dive alone would take hundreds of messages.
  expect(peregrine.bluetooth.history.length).toBeLessThan(100);
});

test.each([
  { chosen: "Perdix 2", modelNumber: 9, told: "Peregrine" },
  // The Petrel and the Petrel 2 have the same number.
  { chosen: "Petrel 2", modelNumber: 3, told: "Petrel 2" },
  { chosen: "Peregrine", modelNumber: 3, told: undefined },
  { chosen: "Peregrine", modelNumber: 99, told: undefined },
])(
  "tells the model $told for number $modelNumber if the $chosen was chosen",
  async ({ chosen, modelNumber, told }) => {
    const peregrine = new FakePeregrine([]);
    peregrine.modelNumber = modelNumber;
    peregrine.bluetooth.install();

    const details: DiveComputerDetails[] = [];
    await collect(
      downloadDives(
        { ...PEREGRINE, product: chosen },
        { onDiveComputer: (diveComputer) => details.push(diveComputer) },
      ),
    );

    expect(details).toHaveLength(1);
    expect(details[0]!.model?.product).toBe(told);
  },
);

test("leaves out a serial number that libdivecomputer does not know", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.serialNumber = "00000000";
  peregrine.bluetooth.install();

  const details: DiveComputerDetails[] = [];
  await collect(
    downloadDives(PEREGRINE, {
      onDiveComputer: (diveComputer) => details.push(diveComputer),
    }),
  );

  expect(details).toStrictEqual([{ firmware: 93, model: PEREGRINE }]);
});

test("does not open the device picker when it is already cancelled", async () => {
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.install();
  const signal = AbortSignal.abort();

  await expect(collect(downloadDives(PEREGRINE, { signal }))).rejects.toBe(
    signal.reason,
  );

  expect(bluetooth.pickers).toEqual([]);
});

test("does not connect when it is cancelled while the device picker is open", async () => {
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.install();
  const controller = new AbortController();

  const download = collect(
    downloadDives(PEREGRINE, { signal: controller.signal }),
  );
  controller.abort();

  await expect(download).rejects.toMatchObject({ name: "AbortError" });
  expect(bluetooth.pickers).toHaveLength(1);
  expect(bluetooth.history).toEqual([]);
});

test("only ends the session when it is cancelled while connecting", async () => {
  const peregrine = new FakePeregrine([createDive("6a000002", 300)]);
  peregrine.bluetooth.install();
  const controller = new AbortController();
  peregrine.bluetooth.onConnect = () => controller.abort();

  await expect(
    collect(downloadDives(PEREGRINE, { signal: controller.signal })),
  ).rejects.toMatchObject({ name: "AbortError" });

  expect(peregrine.bluetooth.history).toEqual(["connect", ...ENDED]);
  expect(peregrine.leftBluetoothMode).toBe(true);
});

test("rejects with the cancel when connecting fails after it", async () => {
  const bluetooth = new FakeBluetooth({
    ...PEREGRINE_BLUETOOTH,
    service: "0000180f-0000-1000-8000-00805f9b34fb",
  }).install();
  const controller = new AbortController();
  bluetooth.onConnect = () => controller.abort();

  await expect(
    collect(downloadDives(PEREGRINE, { signal: controller.signal })),
  ).rejects.toMatchObject({ name: "AbortError" });
});

test("still delivers dives that arrived before a cancel to a slow application", async () => {
  const peregrine = new FakePeregrine([
    createDive("6a000003", 300),
    createDive("69000002", 300),
    createDive("68000001", 300),
  ]);
  peregrine.bluetooth.install();
  const controller = new AbortController();

  const ids: string[] = [];
  const download = (async () => {
    for await (const dive of downloadDives(PEREGRINE, {
      signal: controller.signal,
      onProgress: (fraction) => {
        // After the list of dives and two of the three dives.
        if (fraction >= 3 / 4) controller.abort();
      },
    })) {
      ids.push(dive.id);
      await vi.waitUntil(() => !peregrine.bluetooth.connected);
    }
  })();

  await expect(download).rejects.toMatchObject({ name: "AbortError" });
  expect(ids).toEqual(["6a000003", "69000002"]);
});

test("reports an error in a callback of the application, and goes on", async () => {
  const reportError = vi
    .spyOn(globalThis, "reportError")
    .mockImplementation(() => {});
  onTestFinished(() => reportError.mockRestore());
  const peregrine = new FakePeregrine([createDive("6a000002", 300)]);
  peregrine.bluetooth.install();
  const error = new Error("The application failed");

  const dives = await collect(
    downloadDives(PEREGRINE, {
      onProgress: () => {
        throw error;
      },
    }),
  );

  expect(dives).toHaveLength(1);
  expect(reportError).toHaveBeenCalledWith(error);
  expect(endOfSession(peregrine)).toEqual(ENDED);
});

test("gives the dive computer time to act on the closing message", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.bluetooth.install();

  await collect(downloadDives(PEREGRINE));

  expect(peregrine.leftBluetoothMode).toBe(true);
});

test("fails clearly in a browser without JSPI, before opening the device picker", async () => {
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.install();
  removeJspi();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
    code: "unsupportedBrowser",
    message: expect.stringContaining("JSPI") as string,
  });
  expect(bluetooth.pickers).toEqual([]);
});

test("fails clearly in a browser without Web Bluetooth", async () => {
  removeWebBluetooth();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
    code: "unsupportedBrowser",
    message: expect.stringContaining("Web Bluetooth") as string,
  });
});

test("fails clearly when the diver chooses no dive computer", async () => {
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.closeNextPicker();
  bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
    code: "noDiveComputerChosen",
  });
  expect(bluetooth.history).toEqual([]);
});

test("fails clearly when connecting fails", async () => {
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.failNextConnection();
  bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
    code: "connectionFailed",
    cause: { name: "NetworkError" },
  });
});

test("ends the session after a timeout", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => false;
  peregrine.bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toThrow();

  expect(endOfSession(peregrine)).toEqual(ENDED);
});

test("does not connect when the download cannot start", async () => {
  // A connection dropped without a session can leave the Peregrine unreachable.
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.install();

  await expect(
    collect(downloadDives({ ...PEREGRINE, product: "Unknown" })),
  ).rejects.toThrow("Unknown model");

  expect(bluetooth.pickers).toHaveLength(1);
  expect(bluetooth.history).toEqual([]);
});

test("fails with protocolError when the dive computer refuses a request", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => {
    // The Peregrine does not support reading the serial number.
    peregrine.bluetooth.notify(fromHex("010001ff04007f2231c0"));
    return false;
  };
  peregrine.bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
    code: "protocolError",
    message: expect.stringContaining("unsupported operation") as string,
  });
});

test("tells the failure that ended the download, not one of the closing message", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => {
    peregrine.bluetooth.disconnect();
    throw new DOMException("GATT operation failed.", "NotSupportedError");
  };
  peregrine.bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
    code: "connectionLost",
    cause: { cause: { message: "GATT operation failed." } },
  });
});

test("does not blame a lost connection for an earlier protocol error", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => {
    peregrine.bluetooth.notify(fromHex("0100aaaaaaaac0"));
    peregrine.bluetooth.disconnect();
    return false;
  };
  peregrine.bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toSatisfy(
    (error: DiveComputerError) =>
      error.code === "protocolError" && error.cause === undefined,
  );
});

test("refuses a second download while one is running, which goes on", async () => {
  const peregrine = new FakePeregrine([
    createDive("6a000002", 1000),
    createDive("69000001", 300),
  ]);
  peregrine.bluetooth.install();

  const ids: string[] = [];
  for await (const dive of downloadDives(PEREGRINE)) {
    ids.push(dive.id);
    if (ids.length > 1) continue;
    await expect(collect(downloadDives(PEREGRINE))).rejects.toMatchObject({
      code: "downloadRunning",
    });
  }

  expect(ids).toEqual(["6a000002", "69000001"]);
  expect(peregrine.bluetooth.pickers).toHaveLength(1);
});

test("refuses a second download while the device picker is open", async () => {
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.install();

  const first = collect(downloadDives(PEREGRINE));
  const second = collect(downloadDives(PEREGRINE));

  await expect(second).rejects.toMatchObject({ code: "downloadRunning" });
  expect(await first).toEqual([]);
  expect(bluetooth.pickers).toHaveLength(1);
});

test("a new download works after the application has abandoned one", async () => {
  const peregrine = new FakePeregrine([
    createDive("6a000002", 300),
    createDive("69000001", 300),
  ]);
  peregrine.bluetooth.install();
  await downloadDives(PEREGRINE).next();
  await vi.waitUntil(() => !peregrine.bluetooth.connected);

  expect(await collect(downloadDives(PEREGRINE))).toHaveLength(2);
});

const ALL_FAILURES: (Failure & { model?: Model })[] = [
  {
    code: "unsupportedTransport",
    cause: () => {},
    model: { vendor: "Suunto", product: "Vyper", transports: ["serial"] },
  },
  {
    code: "noDiveComputerChosen",
    cause: ({ bluetooth }) => bluetooth.closeNextPicker(),
  },
  {
    code: "connectionFailed",
    cause: ({ bluetooth }) => bluetooth.failNextConnection(),
  },
  ...FAILURES,
];

test.each(ALL_FAILURES)(
  "a new download works right after $code",
  async ({ code, cause, model = PEREGRINE }) => {
    const peregrine = new FakePeregrine([
      createDive("6a000002", 1000),
      createDive("69000001", 300),
    ]);
    peregrine.bluetooth.install();
    cause(peregrine);
    let dives: Dive[] = [];

    try {
      await collect(downloadDives(model));
    } catch (error) {
      expect(error).toMatchObject({ code });
      dives = await collect(downloadDives(PEREGRINE));
    }

    expect(dives.map(({ id }) => id)).toEqual(["6a000002", "69000001"]);
    expect(endOfSession(peregrine)).toEqual(ENDED);
  },
);
