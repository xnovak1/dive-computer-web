import type { Bridge } from "../src/bridges/bridge.js";
import {
  downloadThrough,
  type LimitedDownloadOptions,
} from "../src/download.js";
import { DiveComputerError } from "../src/errors.js";
import { toHex } from "../src/hex.js";
import { replay } from "../src/replay.js";
import type { ChooseDiveComputer } from "../src/transport.js";
import { injectFault, type Fault } from "./faults.js";
import { DIVES, FAULT_POSITION, RECORDING } from "./recording.js";

/** The browser tab that the downloads run in. */
export interface Tab {
  /** Settles once the browser has hidden the tab or shown it again. */
  setHidden(hidden: boolean): Promise<void>;
}

/** How a bridge copes with a fault. */
export interface FaultResult {
  passed: boolean;
  /**
   * How the download with the fault ended: "finished", "cancelled", the code of a
   * `DiveComputerError`, or "unclearError" for any other error. The command adds
   * "hung" for one that did not end in time.
   */
  outcome: string;
  /** Why the bridge did not pass. */
  problem?: string;
}

/**
 * Downloads through a bridge while a fault happens, and then once more without one. Never
 * settles if the bridge hangs. Rejects if the fault could not be caused.
 */
export async function checkFault(
  bridge: Bridge,
  fault: Fault,
  tab: Tab,
): Promise<FaultResult> {
  const controller = new AbortController();
  let causing: Promise<void> | undefined;
  const recording = {
    ...RECORDING,
    operations: injectFault(fault, RECORDING.operations, FAULT_POSITION),
  };
  const faulty = await download(
    bridge,
    beforeOperation(replay(recording, "original"), FAULT_POSITION, () => {
      causing = Promise.resolve(
        fault.beforeRead?.({
          cancel: () => controller.abort(),
          hideTab: () => tab.setHidden(true),
        }),
      );
      return causing;
    }),
    { signal: controller.signal },
  );
  // The bridge is not to blame if this failed.
  await causing;
  await tab.setHidden(false);

  const retry = await download(bridge, replay(RECORDING));
  const problem =
    faulty.problem ??
    (retry.outcome === "finished" && !retry.problem
      ? undefined
      : `The next download did not work: ${retry.problem ?? retry.outcome}`);
  return {
    passed: !problem,
    outcome: faulty.outcome,
    ...(problem && { problem }),
  };
}

/** Runs a download to its end, and tells what the bridge did wrong, if anything. */
async function download(
  bridge: Bridge,
  choose: ChooseDiveComputer,
  options?: LimitedDownloadOptions,
): Promise<{ outcome: string; problem?: string }> {
  const { model, maxDives } = RECORDING;
  let arrived = 0;
  let hasWrongDive = false;
  let outcome = "finished";
  let problem: string | undefined;
  try {
    for await (const { id, rawData } of downloadThrough(bridge, choose, model, {
      maxDives,
      ...options,
    })) {
      const expected = DIVES[arrived++];
      hasWrongDive ||=
        id !== expected?.id || toHex(rawData) !== expected.rawData;
    }
    if (arrived < DIVES.length) {
      problem = `It finished with ${arrived} of ${DIVES.length} dives`;
    }
  } catch (error) {
    if (options?.signal?.aborted && error === options.signal.reason) {
      outcome = "cancelled";
    } else if (error instanceof DiveComputerError) {
      outcome = error.code;
    } else {
      outcome = "unclearError";
      problem = String(error);
    }
  }
  if (hasWrongDive) problem = "It delivered a wrong dive";
  return { outcome, ...(problem && { problem }) };
}

/** Calls the action right before an operation of a replay, which waits for it. */
function beforeOperation(
  choose: ChooseDiveComputer,
  position: number,
  action: () => Promise<void>,
): ChooseDiveComputer {
  return async () => {
    const chosen = await choose();
    return {
      async connect() {
        const transport = await chosen.connect();
        const read = transport.read.bind(transport);
        const write = transport.write.bind(transport);
        let next = 0;
        return Object.assign(transport, {
          async read(size: number) {
            if (next++ === position) await action();
            return read(size);
          },
          write(data: Uint8Array<ArrayBuffer>) {
            next++;
            return write(data);
          },
        });
      },
    };
  };
}
