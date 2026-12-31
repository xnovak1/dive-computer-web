import { describe, expect, test } from "vitest";

import { downloadThrough } from "../src/download.js";
import { downloadDives, type Dive } from "../src/index.js";
import { record, type Recording } from "../src/recording.js";
import { replay } from "../src/replay.js";
import { chooseDiveComputer } from "../src/support.js";
import { BRIDGES } from "./bridges.js";
import {
  createEonSteelDive,
  createG2Dive,
  EON_STEEL,
  FakeEonSteel,
  FakeG2,
  G2,
  type FakeUsbHidDiveComputer,
} from "./fakes/usbhid-dive-computers.js";

/** One whose reports have no number, and one whose reports have one. */
const DIVE_COMPUTERS = [
  {
    model: G2,
    create: (dives: Uint8Array[]) => new FakeG2(dives),
    createDive: createG2Dive,
    firstWrite: `00011b${"00".repeat(30)}`,
    firstRead: "0101",
    serialNumber: 123456,
  },
  {
    model: EON_STEEL,
    create: (dives: Uint8Array[]) => new FakeEonSteel(dives),
    createDive: createEonSteelDive,
    // Header, command, magic value, sequence number, size and data. The checksum
    // that follows is left out.
    firstWrite: "3f10000001000000000004000000" + "02002a00",
    firstRead: "3f3c",
    serialNumber: 123456,
  },
];

async function run(download: AsyncIterable<Dive>) {
  const dives: Pick<Dive, "id" | "rawData">[] = [];
  let error: unknown;
  try {
    for await (const { id, rawData } of download) dives.push({ id, rawData });
  } catch (caught) {
    error = caught;
  }
  return { dives, error };
}

describe.each(DIVE_COMPUTERS)(
  "a $model.vendor $model.product",
  ({ model, create, createDive, firstWrite, firstRead, serialNumber }) => {
    const newest = createDive(0x6a000002, 1500);
    const oldest = createDive(0x69000001, 300);
    const DIVES = [
      { id: "0200006a", rawData: newest },
      { id: "01000069", rawData: oldest },
    ];

    function plugIn(): FakeUsbHidDiveComputer {
      const diveComputer = create([newest, oldest]);
      diveComputer.hid.install();
      return diveComputer;
    }

    test("can be downloaded from through the public API", async () => {
      const { hid } = plugIn();

      const details: unknown[] = [];
      const outcome = await run(
        downloadDives(model, {
          onDiveComputer: (diveComputer) => details.push(diveComputer),
        }),
      );

      expect(outcome).toEqual({ dives: DIVES, error: undefined });
      expect(details).toMatchObject([
        { serialNumber, model: { product: model.product } },
      ]);
      expect(hid.history.at(-1)).toBe("close");
    });

    test("can be downloaded from after an attempt to open it failed", async () => {
      plugIn().hid.failNextOpen();

      const { error } = await run(downloadDives(model));
      expect(error).toMatchObject({ code: "connectionFailed" });

      expect(await run(downloadDives(model))).toEqual({
        dives: DIVES,
        error: undefined,
      });
    });

    test("can be downloaded from again after it was unplugged during a download", async () => {
      const diveComputer = plugIn();
      unplugAfterReplies(diveComputer, 3);

      const { error } = await run(downloadDives(model));
      expect(error).toMatchObject({ code: "connectionLost" });

      diveComputer.hid.plugIn();
      expect(await run(downloadDives(model))).toEqual({
        dives: DIVES,
        error: undefined,
      });
    });

    describe.each(BRIDGES)("with the $name bridge", ({ bridge }) => {
      async function recordDownload() {
        let file = "";
        const choose = record(
          model,
          () => chooseDiveComputer(model),
          (recording) => (file = JSON.stringify(recording)),
        );
        const outcome = await run(downloadThrough(bridge, choose, model));
        return { ...outcome, recording: JSON.parse(file) as Recording };
      }

      test("can be recorded, and replayed without it", async () => {
        const { hid } = plugIn();

        const { recording, ...recorded } = await recordDownload();
        expect(recorded).toEqual({ dives: DIVES, error: undefined });
        expect(recording.transport).toBe("usbhid");
        const [write, read] = recording.operations;
        expect(write!.type).toBe("write");
        expect(write!.data!.slice(0, firstWrite.length)).toBe(firstWrite);
        expect(read!.type).toBe("read");
        expect(read!.data!.slice(0, firstRead.length)).toBe(firstRead);

        const replayed = downloadThrough(bridge, replay(recording), model);
        expect(await run(replayed)).toEqual(recorded);
        expect(hid.pickers).toHaveLength(1);
      });

      test("fails with connectionLost when it is unplugged, also in a replay", async () => {
        unplugAfterReplies(plugIn(), 3);

        const { recording, error } = await recordDownload();
        expect(error).toMatchObject({ code: "connectionLost" });
        expect(recording.operations.at(-2)).toMatchObject({
          type: "read",
          failure: "disconnected",
        });

        const replayed = downloadThrough(bridge, replay(recording), model);
        expect((await run(replayed)).error).toMatchObject({
          code: "connectionLost",
        });
      });
    });
  },
);

/** Unplugs the dive computer once, instead of its next reply. */
function unplugAfterReplies(
  diveComputer: FakeUsbHidDiveComputer,
  count: number,
): void {
  let replies = 0;
  diveComputer.beforeReply = () => {
    if (++replies !== count + 1) return true;
    diveComputer.hid.unplug();
    return false;
  };
}
