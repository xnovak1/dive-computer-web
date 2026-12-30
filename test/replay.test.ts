import { describe, expect, test, vi } from "vitest";

import {
  downloadThrough,
  type LimitedDownloadOptions,
} from "../src/download.js";
import {
  listModels,
  type Dive,
  type DiveComputerDetails,
} from "../src/index.js";
import { record, type Recording } from "../src/recording.js";
import { replay } from "../src/replay.js";
import type { ChooseDiveComputer } from "../src/transport.js";
import { chooseBluetooth } from "../src/transports/bluetooth.js";
import { BRIDGES } from "./bridges.js";
import {
  CLOSING_MESSAGE,
  createDive,
  FAILURES,
  FakePeregrine,
  PEREGRINE,
} from "./fakes/peregrine.js";
import { watchWebAssemblyMemory } from "./webassembly-memory.js";

describe.each(BRIDGES)("with the $name bridge", ({ bridge }) => {
  function recordDownload(
    peregrine: FakePeregrine,
    options?: LimitedDownloadOptions,
  ) {
    peregrine.bluetooth.install();
    return recordFrom(() => chooseBluetooth(PEREGRINE), options);
  }

  /** Records a download, and returns the recording as read back from a file. */
  async function recordFrom(
    choose: ChooseDiveComputer,
    options?: LimitedDownloadOptions,
  ) {
    let file = "";
    const recorded = record(
      PEREGRINE,
      choose,
      (recording) => (file = JSON.stringify(recording)),
      options?.maxDives,
    );
    const outcome = await run(
      downloadThrough(bridge, recorded, PEREGRINE, options),
    );
    return { ...outcome, recording: JSON.parse(file) as Recording };
  }

  function replayDownload(
    recording: Recording,
    options?: LimitedDownloadOptions,
  ) {
    const { model, maxDives } = recording;
    return run(
      downloadThrough(bridge, replay(recording), model, {
        maxDives,
        ...options,
      }),
    );
  }

  /** Records the replay too, because a cancel hides how the replay differs. */
  async function expectSameReplay(
    original: Awaited<ReturnType<typeof recordFrom>>,
    options: LimitedDownloadOptions,
  ) {
    const replayed = await recordFrom(replay(original.recording), options);
    expect(replayed.dives).toEqual(original.dives);
    expect(replayed.error).toMatchObject({ name: "AbortError" });
    expect(withoutTimes(replayed.recording)).toEqual(
      withoutTimes(original.recording),
    );
  }

  test("a replay delivers the dives of the recorded download, without the dive computer", async () => {
    const newest = createDive("6a000002", 1000);
    const oldest = createDive("69000001", 300);
    const peregrine = new FakePeregrine([newest, oldest]);
    const { recording } = await recordDownload(peregrine);
    peregrine.beforeReply = () => {
      throw new Error("The replay used the dive computer");
    };

    expect(await replayDownload(recording)).toEqual({
      dives: [
        { id: "6a000002", rawData: newest },
        { id: "69000001", rawData: oldest },
      ],
      error: undefined,
    });
    expect(peregrine.bluetooth.pickers).toHaveLength(1);
  });

  test("a recording can be limited to the newest dives, and replays the same way", async () => {
    const newest = createDive("6a000003", 1000);
    const second = createDive("69000002", 300);
    const peregrine = new FakePeregrine([
      newest,
      second,
      createDive("68000001", 300),
    ]);
    const { recording, ...recorded } = await recordDownload(peregrine, {
      maxDives: 2,
    });

    expect(recorded).toEqual({
      dives: [
        { id: "6a000003", rawData: newest },
        { id: "69000002", rawData: second },
      ],
      error: undefined,
    });
    expect(recording.maxDives).toBe(2);
    // The third dive, at 0x80000002, was never asked for.
    expect(JSON.stringify(recording)).not.toContain("35103480000002");
    expect(peregrine.leftBluetoothMode).toBe(true);
    expect(await replayDownload(recording)).toEqual(recorded);
  });

  test("a replay reports the progress of the download, from 0 to 1", async () => {
    const { recording } = await recordDownload(
      new FakePeregrine([
        createDive("6a000002", 1000),
        createDive("69000001", 300),
      ]),
    );

    const progress: number[] = [];
    const { error } = await replayDownload(recording, {
      onProgress: (fraction) => progress.push(fraction),
    });

    expect(error).toBeUndefined();
    expect(progress.at(0)).toBe(0);
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual(progress.toSorted((a, b) => a - b));
    // The list of dives counts as much as a dive, so this is after one of two.
    expect(progress).toContain(2 / 3);
  });

  test("a replay tells the serial number, firmware and model of the dive computer", async () => {
    const peregrine = new FakePeregrine([]);
    peregrine.serialNumber = "FA2B3C4D";
    const { recording } = await recordDownload(peregrine);

    const details: DiveComputerDetails[] = [];
    await replayDownload(recording, {
      onDiveComputer: (diveComputer) => details.push(diveComputer),
    });

    expect(details).toEqual([
      { serialNumber: 0xfa2b3c4d, firmware: 93, model: PEREGRINE },
    ]);
  });

  test("a recording says what it was made with", async () => {
    const start = Date.now();
    const { recording } = await recordDownload(new FakePeregrine([]));

    expect(recording).toMatchObject({
      version: 1,
      model: { vendor: "Shearwater", product: "Peregrine" },
      transport: "ble",
      browser: navigator.userAgent,
      libdivecomputerCommit: expect.stringMatching(/^[0-9a-f]{40}$/) as string,
    });
    expect(recording.date).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(Date.parse(recording.date)).toBeGreaterThanOrEqual(start);
    expect(Date.parse(recording.date)).toBeLessThanOrEqual(Date.now());
  });

  test("a recording contains everything that was sent and received", async () => {
    const peregrine = new FakePeregrine([createDive("6a000002", 300)]);
    const { recording } = await recordDownload(peregrine);
    const { operations } = recording;

    // The first message and its reply are from the real Peregrine in issue #7.
    expect(operations.slice(0, 2)).toMatchObject([
      { type: "write", data: "0100ff010400228010c0" },
      { type: "read", data: "010001ff0c006280103030303030303030c0" },
    ]);
    expect(
      operations
        .filter(({ type }) => type === "write")
        .map(({ data }) => `write ${data}`),
    ).toEqual(
      peregrine.bluetooth.history.filter((entry) => entry.startsWith("write")),
    );
    expect(operations.at(-1)).toMatchObject({ type: "close" });
  });

  test("a recording contains when each operation started and ended", async () => {
    const peregrine = new FakePeregrine([]);
    peregrine.replyDelay = 50;
    const { recording } = await recordDownload(peregrine);

    const times = recording.operations.flatMap(({ start, end }) => [
      start,
      end,
    ]);
    expect(times).toEqual(times.toSorted((a, b) => a - b));
    // libdivecomputer sleeps for 300 ms before its first message.
    expect(times[0]).toBeGreaterThan(290);
    const [, reply] = recording.operations;
    expect(reply!.end - reply!.start).toBeGreaterThan(40);
  });

  test("a replay runs at the original timing or at full speed", async () => {
    // Many replies of several packets, so that small delays would add up.
    const peregrine = new FakePeregrine([createDive("6a000002", 10_000)]);
    peregrine.replyDelay = 5;
    const { recording } = await recordDownload(peregrine);
    const duration = durationOf(recording);

    const original = await recordFrom(replay(recording, "original"));
    const full = await recordFrom(replay(recording, "full"));

    expect(original.error).toBeUndefined();
    expect(durationOf(original.recording)).toBeGreaterThan(0.95 * duration);
    expect(durationOf(original.recording)).toBeLessThan(1.1 * duration);
    expect(full.error).toBeUndefined();
    expect(durationOf(full.recording)).toBeLessThan(0.5 * duration);
  });

  test("a cancel between reads ends the session and keeps the dives that arrived", async () => {
    const newest = createDive("6a000002", 1000);
    const peregrine = new FakePeregrine([newest, createDive("69000001", 9000)]);
    // When the first part of the second dive has arrived.
    const cancelling = () =>
      cancelOnProgress((fraction, cancel) => {
        if (fraction > 2 / 3) cancel();
      });
    const original = await recordDownload(peregrine, cancelling());

    expect(original.dives).toEqual([{ id: "6a000002", rawData: newest }]);
    expect(original.error).toMatchObject({ name: "AbortError" });
    expect(original.recording.operations.slice(-3)).toMatchObject([
      { type: "read" },
      { type: "write", data: CLOSING_MESSAGE },
      { type: "close" },
    ]);
    expect(peregrine.leftBluetoothMode).toBe(true);
    await expectSameReplay(original, cancelling());
  });

  test("a cancel interrupts a waiting read, and is recorded and replayed", async () => {
    const newest = createDive("6a000002", 1000);
    const peregrine = new FakePeregrine([newest, createDive("69000001", 300)]);
    peregrine.fallSilentInSecondDive();
    // A while after the request for the second dive.
    const cancelling = () =>
      cancelOnProgress((fraction, cancel) => {
        if (fraction === 2 / 3) setTimeout(cancel, 100);
      });
    const original = await recordDownload(peregrine, cancelling());

    expect(original.dives).toEqual([{ id: "6a000002", rawData: newest }]);
    expect(original.error).toMatchObject({ name: "AbortError" });
    const [read, ...rest] = original.recording.operations.slice(-3);
    expect(read).toMatchObject({ type: "read", failure: "cancelled" });
    // Without the cancel, it would time out after 3 seconds.
    expect(read!.end - read!.start).toBeLessThan(500);
    expect(rest).toMatchObject([
      { type: "write", data: CLOSING_MESSAGE },
      { type: "close" },
    ]);
    expect(peregrine.leftBluetoothMode).toBe(true);
    await expectSameReplay(original, cancelling());
  });

  test("a cancel during a write does not wait for the reply", async () => {
    const peregrine = new FakePeregrine([]);
    const controller = new AbortController();
    peregrine.beforeReply = () => {
      controller.abort();
      return false;
    };
    const { recording, error } = await recordDownload(peregrine, {
      signal: controller.signal,
    });

    expect(error).toMatchObject({ name: "AbortError" });
    expect(recording.operations).toMatchObject([
      { type: "write", data: "0100ff010400228010c0" },
      { type: "write", data: CLOSING_MESSAGE },
      { type: "close" },
    ]);
  });

  test("a cancel right before a read interrupts it", async () => {
    const peregrine = new FakePeregrine([]);
    peregrine.beforeReply = () => false;
    const controller = new AbortController();
    const { signal } = controller;
    // Cancels as soon as the code that finds the download not cancelled yet has
    // ended, once the first message has been sent.
    Object.defineProperty(signal, "aborted", {
      get() {
        const aborted = Reflect.get(AbortSignal.prototype, "aborted", signal);
        if (peregrine.bluetooth.history.length > 1) {
          queueMicrotask(() => controller.abort());
        }
        return aborted;
      },
    });
    const { recording, error } = await recordDownload(peregrine, { signal });

    expect(error).toMatchObject({ name: "AbortError" });
    // Without the cancel, the read would time out after 3 seconds.
    expect(durationOf(recording)).toBeLessThan(1500);
    expect(recording.operations.slice(-2)).toMatchObject([
      { type: "write", data: CLOSING_MESSAGE },
      { type: "close" },
    ]);
  });

  test("a new download works after a cancel", async () => {
    const peregrine = new FakePeregrine([
      createDive("6a000002", 300),
      createDive("69000001", 300),
    ]);
    peregrine.fallSilentInSecondDive();
    const cancelled = await recordDownload(peregrine, {
      signal: AbortSignal.timeout(1000),
    });
    expect(cancelled.error).toMatchObject({ name: "TimeoutError" });
    expect(cancelled.dives).toHaveLength(1);

    const { dives, error } = await recordDownload(peregrine);

    expect(error).toBeUndefined();
    expect(dives.map(({ id }) => id)).toEqual(["6a000002", "69000001"]);
    expect(peregrine.leftBluetoothMode).toBe(true);
  });

  test("a replay at the original timing can be cancelled while it waits", async () => {
    const { recording } = await recordDownload(new FakePeregrine([]));
    recording.operations[1]!.end += 60_000;

    const signal = AbortSignal.timeout(500);
    const replayed = await recordFrom(replay(recording, "original"), {
      signal,
    });

    expect(replayed.error).toBe(signal.reason);
    expect(replayed.recording.operations[1]).toMatchObject({
      type: "read",
      failure: "cancelled",
    });
    expect(durationOf(replayed.recording)).toBeLessThan(1500);
  });

  test("a replay fails when it is not cancelled like the recorded download", async () => {
    const peregrine = new FakePeregrine([]);
    peregrine.beforeReply = () => false;
    const { recording } = await recordDownload(peregrine, {
      signal: AbortSignal.timeout(500),
    });

    const { error } = await replayDownload(recording);

    expect(error).toMatchObject(
      mismatch("a cancel during the read", "no cancel"),
    );
  });

  test.each(FAILURES)(
    "a failure with $code replays the same way, and a new download works after it",
    async ({ code, cause, arrivedDives }) => {
      const newest = createDive("6a000002", 1000);
      const oldest = createDive("69000001", 300);
      const all = [
        { id: "6a000002", rawData: newest },
        { id: "69000001", rawData: oldest },
      ];
      const complete = await recordDownload(
        new FakePeregrine([newest, oldest]),
      );
      const peregrine = new FakePeregrine([newest, oldest]);
      cause(peregrine);
      const failed = await recordDownload(peregrine);
      const replayed = await replayDownload(failed.recording);

      expect(replayed).toMatchObject({
        dives: all.slice(0, arrivedDives),
        error: { name: "DiveComputerError", code },
      });
      expect(await replayDownload(complete.recording)).toEqual({
        dives: all,
        error: undefined,
      });
    },
  );

  test.each(FAILURES)(
    "a failure with $code releases the memory, even if the application keeps the error",
    async ({ code, cause }) => {
      const peregrine = new FakePeregrine([
        createDive("6a000002", 1000),
        createDive("69000001", 300),
      ]);
      cause(peregrine);
      peregrine.bluetooth.install();
      const checkMemoryIsReleased = watchWebAssemblyMemory();

      const { error } = await run(
        downloadThrough(bridge, () => chooseBluetooth(PEREGRINE), PEREGRINE),
      );

      // The browser may need more than one attempt.
      await vi.waitFor(checkMemoryIsReleased);
      expect(error).toMatchObject({ code });
    },
  );

  test("a disconnect in the middle of a dive is recorded", async () => {
    const peregrine = new FakePeregrine([
      createDive("6a000002", 1000),
      createDive("69000001", 300),
    ]);
    peregrine.disconnectInSecondDive();
    const { recording, error } = await recordDownload(peregrine);

    // libdivecomputer still tries to send its closing message.
    expect(recording.operations.slice(-3)).toMatchObject([
      { type: "read", failure: "disconnected" },
      { type: "write", data: CLOSING_MESSAGE, failure: "disconnected" },
      { type: "close" },
    ]);
    expect(error).toMatchObject({ cause: { reason: "disconnected" } });
  });

  test("a timeout is recorded and replayed", async () => {
    const peregrine = new FakePeregrine([]);
    peregrine.beforeReply = () => false;
    const { recording } = await recordDownload(peregrine);

    expect(recording.operations[1]).toMatchObject({
      type: "read",
      failure: "timeout",
    });
    const { start, end } = recording.operations[1]!;
    // The timeout that libdivecomputer sets for Shearwater is 3 seconds.
    expect(end - start).toBeGreaterThan(2990);
    expect(end - start).toBeLessThan(3500);
    const { error } = await replayDownload(recording);
    expect(error).toMatchObject({
      code: "timeout",
      cause: { reason: "timeout" },
    });
  });

  test("any other failure of the transport is recorded and replayed", async () => {
    const peregrine = new FakePeregrine([]);
    peregrine.beforeReply = () => {
      throw new DOMException("GATT operation failed.", "NotSupportedError");
    };
    const { recording } = await recordDownload(peregrine);

    expect(recording.operations[0]).toMatchObject({
      type: "write",
      data: "0100ff010400228010c0",
      failure: "other",
    });
    const { error } = await replayDownload(recording);
    expect(error).toMatchObject({
      code: "connectionLost",
      cause: {
        message: "The transport failed for another reason in the recording",
      },
    });
  });

  test("a replay fails at the first write that differs from the recording", async () => {
    const newest = createDive("6a000002", 1000);
    const { recording } = await recordDownload(
      new FakePeregrine([newest, createDive("69000001", 300)]),
    );
    // The request for the dive at 0x80000001 becomes one for 0x80000002.
    const request = recording.operations.find(({ data }) =>
      data?.includes("35103480000001"),
    )!;
    const sent = request.data!;
    request.data = sent.replace("80000001", "80000002");

    const { dives, error } = await replayDownload(recording);

    expect(dives).toEqual([{ id: "6a000002", rawData: newest }]);
    expect(error).toMatchObject(
      mismatch(`write ${request.data}`, `write ${sent}`),
    );
  });

  test("a replay also fails when only the closing message differs", async () => {
    const { recording } = await recordDownload(new FakePeregrine([]));
    const { operations } = recording;
    operations.findLast(({ type }) => type === "write")!.data = "0100ff";

    const { error } = await replayDownload(recording);

    expect(error).toMatchObject(
      mismatch("write 0100ff", `write ${CLOSING_MESSAGE}`),
    );
  });

  test("a replay fails when the recording continues after the download has ended", async () => {
    const { recording } = await recordDownload(new FakePeregrine([]));
    const { start } = recording.operations.at(-1)!;
    const extra = { type: "write", start, end: start, data: "0100ff" } as const;
    recording.operations.splice(-1, 0, extra);

    const { error } = await replayDownload(recording);

    expect(error).toMatchObject(mismatch("write 0100ff", "close"));
  });

  test("a replay fails when the download continues after the recording has ended", async () => {
    const { recording } = await recordDownload(new FakePeregrine([]));
    recording.operations.length = 3;

    const { error } = await replayDownload(recording);

    expect(error).toMatchObject(mismatch("nothing", "read"));
  });
});

test("a recording does not contain whether its model was verified by then", async () => {
  const listed = (await listModels()).find(({ verified }) => verified)!;
  new FakePeregrine([]).bluetooth.install();
  let recording: Recording | undefined;

  const choose = record(
    listed,
    () => chooseBluetooth(listed),
    (finished) => (recording = finished),
  );
  await run(downloadThrough(BRIDGES[0]!.bridge, choose, listed));

  expect(recording!.model).toStrictEqual(PEREGRINE);
});

test("a recording in an unknown version of the format is refused", () => {
  const recording = { version: 2, model: PEREGRINE } as Recording;

  expect(() => replay(recording)).toThrow(
    "Unsupported version of the recording format: 2",
  );
});

/** Runs a download to its end, whether or not it succeeds. */
async function run(download: AsyncIterable<Dive>) {
  const dives: Dive[] = [];
  let error: unknown;
  try {
    for await (const dive of download) dives.push(dive);
  } catch (reason) {
    error = reason;
  }
  return { dives, error };
}

/** Matches the error of a replay that stopped at a difference. */
function mismatch(recorded: string, got: string) {
  return {
    name: "ReplayMismatchError",
    message: expect.stringMatching(
      `recorded ${recorded}, but got ${got}$`,
    ) as string,
  };
}

/** Returns the options of a download that is cancelled at some progress. */
function cancelOnProgress(
  onProgress: (fraction: number, cancel: () => void) => void,
): LimitedDownloadOptions {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    onProgress: (fraction) => onProgress(fraction, () => controller.abort()),
  };
}

/** Returns everything that was done, whenever that was. */
function withoutTimes({ operations }: Recording) {
  return operations.map(({ type, data, failure }) => ({ type, data, failure }));
}

/** Returns the time from opening the connection to closing it. */
function durationOf(recording: Recording): number {
  return recording.operations.at(-1)!.end;
}
