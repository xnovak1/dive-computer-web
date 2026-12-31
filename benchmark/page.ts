// The part of the benchmarks that runs in the browser. The command in
// scripts/benchmark.mjs opens this page anew for every download.
import { downloadThrough } from "../src/download.js";
import { readLibdivecomputerCommit } from "../src/libdivecomputer.js";
import type { Recording } from "../src/recording.js";
import { replay, type ReplaySpeed } from "../src/replay.js";
import type { ChooseDiveComputer } from "../src/transport.js";
import { BRIDGES } from "../test/bridges.js";

/** What the command calls. */
interface BenchmarkPage {
  describe(): Promise<{ bridges: string[]; libdivecomputerCommit: string }>;
  /**
   * Downloads every dive of a recording. The replay fails if the bridge does anything
   * else than what was recorded. If there is a `beforeEnd`, the download waits for it
   * once every dive has arrived, but before the bridge has released anything.
   */
  download(
    bridge: string,
    recording: Recording,
    speed: ReplaySpeed,
    beforeEnd?: () => Promise<void>,
  ): Promise<void>;
}

declare global {
  var benchmark: BenchmarkPage;
}

globalThis.benchmark = {
  describe: async () => ({
    bridges: BRIDGES.map(({ name }) => name),
    libdivecomputerCommit: await readLibdivecomputerCommit(),
  }),
  async download(bridgeName, recording, speed, beforeEnd) {
    const { bridge } = BRIDGES.find(({ name }) => name === bridgeName)!;
    const { model, maxDives } = recording;
    const choose = replay(recording, speed);
    // Kept until the end, like in an application that shows them.
    const dives = [];
    for await (const dive of downloadThrough(
      bridge,
      beforeEnd ? pauseBeforeEnd(choose, recording, beforeEnd) : choose,
      model,
      { maxDives },
    )) {
      dives.push(dive);
    }
    if (dives.length === 0) throw new Error("The recording has no dives");
  },
};

/** Waits for the action right before the last read or write of the recording. */
function pauseBeforeEnd(
  choose: ChooseDiveComputer,
  { operations }: Recording,
  action: () => Promise<void>,
): ChooseDiveComputer {
  let remaining = operations.filter(
    ({ type }) => type === "read" || type === "write",
  ).length;
  return async () => {
    const chosen = await choose();
    return {
      async connect() {
        const transport = await chosen.connect();
        const read = transport.read.bind(transport);
        const write = transport.write.bind(transport);
        return Object.assign(transport, {
          async read(size: number) {
            if (--remaining === 0) await action();
            return read(size);
          },
          async write(data: Uint8Array<ArrayBuffer>) {
            if (--remaining === 0) await action();
            return write(data);
          },
        });
      },
    };
  };
}
