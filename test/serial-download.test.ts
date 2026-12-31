import { describe, expect, test } from "vitest";

import { downloadThrough } from "../src/download.js";
import {
  downloadDives,
  type Dive,
  type DiveComputerDetails,
  type Model,
} from "../src/index.js";
import { record, type Recording } from "../src/recording.js";
import { replay } from "../src/replay.js";
import type { ChooseDiveComputer } from "../src/transport.js";
import { chooseSerial } from "../src/transports/serial.js";
import { BRIDGES } from "./bridges.js";
import { fromHex } from "./fakes/bluetooth.js";
import { FakeSerial } from "./fakes/serial.js";
import { FakeVyper, VYPER, VYPER_DIVE } from "./fakes/vyper.js";

const COMMANDER: Model = {
  vendor: "Cochran",
  product: "Commander II",
  transports: ["serial"],
};
const NEMO: Model = {
  vendor: "Mares",
  product: "Nemo",
  transports: ["serial"],
};
const BAD = fromHex("01");
/** The start of a transfer, and then a packet with a wrong checksum. */
const NEMO_REPLY = fromHex("ee".repeat(20) + "01".repeat(66));

/** What libdivecomputer's driver for the Vyper does before its first command. */
const VYPER_START = [
  {
    type: "configure",
    settings: {
      baudRate: 2400,
      dataBits: 8,
      parity: "odd",
      stopBits: 1,
      flowControl: "none",
    },
  },
  { type: "setSignals", signals: { dataTerminalReady: true } },
];

describe.each(BRIDGES)("over serial with the $name bridge", ({ bridge }) => {
  /** Runs a download to its end, and returns the recording as read back from a file. */
  async function recordFrom(choose: ChooseDiveComputer, model = VYPER) {
    let file = "";
    const recorded = record(
      model,
      choose,
      (recording) => (file = JSON.stringify(recording)),
    );
    const dives: Dive[] = [];
    let details: DiveComputerDetails | undefined;
    let error: unknown;
    try {
      for await (const dive of downloadThrough(bridge, recorded, model, {
        onDiveComputer: (diveComputer) => (details = diveComputer),
      })) {
        dives.push(dive);
      }
    } catch (reason) {
      error = reason;
    }
    return { dives, details, error, recording: JSON.parse(file) as Recording };
  }

  test("downloads and parses dives, and replays the recording the same way", async () => {
    const { serial } = new FakeVyper([VYPER_DIVE]);
    serial.install();

    const { recording, ...downloaded } = await recordFrom(chooseSerial);

    expect(downloaded).toMatchObject({
      dives: [
        {
          id: "1a081a0a1e",
          rawData: VYPER_DIVE,
          parsed: {
            startTime: { year: 2026, month: 8, day: 26, hour: 10, minute: 30 },
            duration: 60,
            gases: [{ oxygen: 0.32 }],
          },
        },
      ],
      details: { model: VYPER, serialNumber: 1234567, firmware: 3 },
      error: undefined,
    });
    // 30 feet
    expect(downloaded.dives[0]!.parsed!.maxDepth).toBeCloseTo(9.144);
    expect(serial.history.at(-1)).toBe("close");
    expect(recording).toMatchObject({ transport: "serial" });
    expect(recording.operations.slice(0, 5)).toMatchObject([
      ...VYPER_START,
      { type: "setSignals", signals: { requestToSend: true } },
      { type: "write", data: "0500161407" },
      { type: "setSignals", signals: { requestToSend: false } },
    ]);

    const cableHistory = [...serial.history];
    const replayed = await recordFrom(replay(recording));
    expect(replayed).toMatchObject(downloaded);
    expect(withoutTimes(replayed.recording)).toEqual(withoutTimes(recording));
    expect(serial.history).toEqual(cableHistory);
  });

  test("goes on after break signals and polls that time out, and replays the recording the same way", async () => {
    const cochran = new FakeSerial().install();
    // The Cochran sends a heartbeat after a break. This one is not right.
    cochran.onSignals = () => {
      if (!cochran.lines.break) setTimeout(() => cochran.send(BAD), 50);
    };
    const afterBreak = await recordFrom(chooseSerial, COMMANDER);

    expect(afterBreak.error).toMatchObject({ code: "protocolError" });
    expect(afterBreak.recording.operations).toMatchObject([
      { type: "configure", settings: { baudRate: 9600, stopBits: 2 } },
      { type: "setSignals", signals: { break: true } },
      { type: "setSignals", signals: { break: false } },
      { type: "read", data: "01" },
      { type: "close" },
    ]);
    const replayed = await recordFrom(replay(afterBreak.recording), COMMANDER);
    expect(replayed.error).toMatchObject({ code: "protocolError" });

    const nemo = new FakeSerial().install();
    // The diver starts the transfer on the Nemo, which takes a while.
    nemo.onSignals = () => {
      if (nemo.history.length === 3) {
        setTimeout(() => nemo.send(NEMO_REPLY), 250);
      }
    };
    const afterPolls = await recordFrom(chooseSerial, NEMO);

    expect(afterPolls.error).toMatchObject({ code: "protocolError" });
    const polls = afterPolls.recording.operations.filter(
      ({ type }) => type === "poll",
    );
    expect(polls.length).toBeGreaterThan(1);
    expect(polls.at(-1)).not.toHaveProperty("failure");
    expect(polls[0]).toMatchObject({ failure: "timeout" });
    const again = await recordFrom(replay(afterPolls.recording), NEMO);
    expect(again.error).toMatchObject({ code: "protocolError" });
    expect(withoutTimes(again.recording)).toEqual(
      withoutTimes(afterPolls.recording),
    );
  });

  test("tells libdivecomputer how much of a reply arrived, also in a replay", async () => {
    const vyper = new FakeVyper([VYPER_DIVE]);
    vyper.serial.install();
    // Silence is the normal end of a dive, but not after the start of a packet.
    vyper.changeReply = (reply) =>
      reply[0] === 0x08 ? reply.slice(0, 1) : reply;

    const { error, recording } = await recordFrom(chooseSerial);

    expect(error).toMatchObject({ code: "timeout" });
    expect(recording.operations.at(-2)).toMatchObject({
      type: "read",
      data: "08",
      failure: "timeout",
    });
    const replayed = await recordFrom(replay(recording));
    expect(replayed.error).toMatchObject({ code: "timeout" });
  });

  test("a port that cannot be opened fails the same way in a replay", async () => {
    const { serial } = new FakeVyper([]);
    serial.install();
    serial.failNextOpen();

    const { error, recording } = await recordFrom(chooseSerial);

    const failure = {
      code: "connectionFailed",
      cause: { reason: "notOpened" },
    };
    expect(error).toMatchObject(failure);
    expect(recording.operations).toMatchObject([
      { type: "configure", failure: "notOpened" },
      { type: "close" },
    ]);
    const replayed = await recordFrom(replay(recording));
    expect(replayed.error).toMatchObject(failure);
  });

  test("a replay fails when the settings or signals differ from the recording", async () => {
    new FakeVyper([]).serial.install();
    const { recording } = await recordFrom(chooseSerial);

    const changes = [
      { settings: { ...recording.operations[0]!.settings!, baudRate: 1200 } },
      { signals: { dataTerminalReady: false } },
    ];
    for (const [index, change] of changes.entries()) {
      const changed = structuredClone(recording);
      Object.assign(changed.operations[index]!, change);
      const { error } = await recordFrom(replay(changed));
      expect(String(error)).toMatch(/ReplayMismatchError/);
    }
  });
});

/** Returns everything that was done, whenever that was. */
function withoutTimes({ operations }: Recording) {
  return operations.map((operation) => ({ ...operation, start: 0, end: 0 }));
}

test("a serial model can be downloaded from through the public API", async () => {
  const { serial } = new FakeVyper([VYPER_DIVE]);
  serial.install();

  expect(await collect(downloadDives(VYPER))).toMatchObject([
    { rawData: VYPER_DIVE },
  ]);
});

test.each([
  {
    code: "noDiveComputerChosen",
    cause: ({ serial }: FakeVyper) => serial.closeNextPicker(),
  },
  {
    code: "connectionFailed",
    cause: ({ serial }: FakeVyper) => serial.failNextOpen(),
  },
  {
    code: "connectionLost",
    cause: ({ serial }: FakeVyper) => {
      const { onWrite } = serial;
      serial.onWrite = () => {
        serial.onWrite = onWrite;
        serial.unplug();
      };
    },
  },
])(
  "a serial download fails with $code, and works right afterwards",
  async ({ code, cause }) => {
    const vyper = new FakeVyper([VYPER_DIVE]);
    vyper.serial.install();
    cause(vyper);

    await expect(collect(downloadDives(VYPER))).rejects.toMatchObject({ code });

    vyper.serial.plugIn();
    expect(await collect(downloadDives(VYPER))).toHaveLength(1);
  },
);

async function collect(dives: AsyncIterable<Dive>): Promise<Dive[]> {
  const collected: Dive[] = [];
  for await (const dive of dives) collected.push(dive);
  return collected;
}
