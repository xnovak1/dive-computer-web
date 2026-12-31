import { describe, expect, test } from "vitest";

import type { Bridge } from "../src/bridges/bridge.js";
import { downloadThrough } from "../src/download.js";
import {
  downloadDives,
  type Dive,
  type DiveComputerDetails,
  type DownloadMarker,
} from "../src/index.js";
import { record, type Recording } from "../src/recording.js";
import { replay } from "../src/replay.js";
import { chooseUsb } from "../src/transports/usb.js";
import { BRIDGES } from "./bridges.js";
import {
  COBALT,
  COBALT_2,
  COBALT_DIVE,
  createDive,
  FakeCobalt,
} from "./fakes/cobalt.js";

const choose = () => chooseUsb(COBALT);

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

/** Records a download, and returns the recording as read back from a file. */
async function recordDownload(bridge: Bridge) {
  let file = "";
  const recorded = record(
    COBALT,
    choose,
    (recording) => (file = JSON.stringify(recording)),
  );
  const outcome = await run(downloadThrough(bridge, recorded, COBALT));
  return { ...outcome, recording: JSON.parse(file) as Recording };
}

test.each([COBALT, COBALT_2])(
  "downloads from the $vendor $product through the public API",
  async (model) => {
    const cobalt = new FakeCobalt([COBALT_DIVE], model);
    cobalt.usb.install();
    let details: DiveComputerDetails | undefined;

    const { dives, error } = await run(
      downloadDives(model, {
        onDiveComputer: (diveComputer) => (details = diveComputer),
      }),
    );

    expect(error).toBeUndefined();
    expect(dives).toMatchObject([
      {
        id: "ea07081a0a0f",
        rawData: COBALT_DIVE,
        parsed: {
          startTime: { year: 2026, month: 8, day: 26, hour: 10, minute: 15 },
          duration: 1800,
          gases: [{ oxygen: 0.32, helium: 0 }],
        },
      },
    ]);
    // 2 bar of sea water.
    expect(dives[0]!.parsed!.maxDepth).toBeCloseTo(19.9, 1);
    expect(details).toEqual({ model, serialNumber: 12345, firmware: 65543 });
    expect(cobalt.usb.opened).toBe(false);
  },
);

test("stops at the download marker", async () => {
  const older = createDive(1, 300);
  new FakeCobalt([older]).usb.install();
  let marker: DownloadMarker | undefined;
  const onComplete = (next: DownloadMarker) => (marker = next);
  await run(downloadDives(COBALT, { onComplete }));

  const newer = createDive(2, 300);
  new FakeCobalt([newer, older]).usb.install();
  const { dives } = await run(downloadDives(COBALT, { marker }));

  expect(dives.map(({ rawData }) => rawData)).toEqual([newer]);
});

describe.each(BRIDGES)("with the $name bridge", ({ bridge }) => {
  test("only asks for data, and records and replays every request", async () => {
    const dives = [createDive(2, 20_000), createDive(1, 300)];
    const cobalt = new FakeCobalt(dives);
    cobalt.usb.install();

    const original = await recordDownload(bridge);

    expect(original.error).toBeUndefined();
    expect(original.dives.map(({ rawData }) => rawData)).toEqual(dives);
    // The version, the newest dive, and then the next dive until there is none.
    expect(cobalt.usb.history).toEqual([
      "open",
      "claim 0",
      "control vendor device 1 0 0",
      "control vendor device 9 0 0",
      "control vendor device 10 0 0",
      "control vendor device 10 0 0",
      "close",
    ]);
    const { operations, transport } = original.recording;
    expect(transport).toBe("usb");
    expect(operations.filter(({ type }) => type !== "read")).toMatchObject([
      { type: "controlWrite", data: "4001000000000000" },
      { type: "controlWrite", data: "4009000000000000" },
      { type: "controlWrite", data: "400a000000000000" },
      { type: "controlWrite", data: "400a000000000000" },
      { type: "close" },
    ]);
    const replayed = await run(
      downloadThrough(bridge, replay(original.recording), COBALT),
    );
    expect(replayed).toEqual({ dives: original.dives, error: undefined });
  });

  test("a replay fails at the first control request that differs", async () => {
    new FakeCobalt([]).usb.install();
    const { recording } = await recordDownload(bridge);
    recording.operations.find(({ type }) => type === "controlWrite")!.data =
      "4002000000000000";

    const { error } = await run(
      downloadThrough(bridge, replay(recording), COBALT),
    );

    expect(error).toMatchObject({
      name: "ReplayMismatchError",
      message: expect.stringMatching(
        "recorded controlWrite 4002000000000000, but got controlWrite 4001000000000000$",
      ) as string,
    });
  });

  test("accepts a timeout as the end of a dive, and records and replays it", async () => {
    // With the checksum, the first ends after a full packet, and the second also
    // after a full read.
    const dives = [createDive(2, 1022), createDive(1, 8190)];
    const cobalt = new FakeCobalt(dives);
    cobalt.sendsEmptyPackets = false;
    cobalt.usb.install();

    const { recording, ...original } = await recordDownload(bridge);

    expect(original.error).toBeUndefined();
    expect(original.dives.map(({ rawData }) => rawData)).toEqual(dives);
    const timeouts = recording.operations.filter(
      ({ failure }) => failure === "timeout",
    );
    expect(timeouts).toHaveLength(2);
    expect(timeouts[0]!.data).toHaveLength(2 * 1024);
    expect(timeouts[1]).not.toHaveProperty("data");
    expect(
      await run(downloadThrough(bridge, replay(recording), COBALT)),
    ).toEqual(original);
  });

  test("a new download works after a cancel in the middle of a dive", async () => {
    const dives = [createDive(2, 300), createDive(1, 9000)];
    const cobalt = new FakeCobalt(dives);
    cobalt.usb.install();
    const controller = new AbortController();
    cobalt.interruptSecondDive((sendRest) => {
      controller.abort();
      sendRest();
    });

    const cancelled = await run(
      downloadThrough(bridge, choose, COBALT, {
        signal: controller.signal,
      }),
    );
    const next = await run(downloadThrough(bridge, choose, COBALT));

    expect(cancelled.error).toMatchObject({ name: "AbortError" });
    expect(cancelled.dives.map(({ rawData }) => rawData)).toEqual([dives[0]]);
    expect(next.error).toBeUndefined();
    expect(next.dives.map(({ rawData }) => rawData)).toEqual(dives);
  });

  test("a new download works after the dive computer was unplugged", async () => {
    const dives = [createDive(2, 300), createDive(1, 300)];
    const cobalt = new FakeCobalt(dives);
    cobalt.usb.install();
    cobalt.interruptSecondDive(() => cobalt.usb.unplug());

    const failed = await run(downloadThrough(bridge, choose, COBALT));
    cobalt.usb.plugIn();
    const next = await run(downloadThrough(bridge, choose, COBALT));

    expect(failed).toMatchObject({
      dives: [{ rawData: dives[0] }],
      error: { code: "connectionLost", cause: { reason: "disconnected" } },
    });
    expect(next.error).toBeUndefined();
    expect(next.dives).toHaveLength(2);
  });

  test("fails with a timeout when the dive computer never answers", async () => {
    const cobalt = new FakeCobalt([]);
    cobalt.beforeReply = () => false;
    cobalt.usb.install();

    const { error } = await run(downloadThrough(bridge, choose, COBALT));

    expect(error).toMatchObject({
      code: "timeout",
      cause: { reason: "timeout" },
    });
  });
});
