import type { Bridge, PreparedDownload } from "../src/bridges/bridge.js";
import { downloadThrough } from "../src/download.js";
import {
  DiveComputerError,
  type DiveComputerErrorCode,
} from "../src/errors.js";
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

/** How a download ended. An unclear error is any that applications do not expect. */
type Outcome =
  "finished" | "cancelled" | DiveComputerErrorCode | "unclearError";

/** How a bridge copes with a fault. */
export interface FaultResult {
  passed: boolean;
  /** How the download with the fault ended. */
  outcome: Outcome;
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
    beforeRead(replay(recording, "original"), FAULT_POSITION, (timeout) => {
      causing = Promise.resolve(
        fault.beforeRead?.({
          cancel: () => controller.abort(),
          hideTab: () => tab.setHidden(true),
          waitForTimeout: () => waitForTimeout(timeout),
        }),
      );
      return causing;
    }),
    controller.signal,
  );
  // The bridge is not to blame if this failed.
  await causing;
  await tab.setHidden(false);

  const retry = await download(bridge, replay(RECORDING));
  const problem =
    faulty.problem ??
    findWrongFailure(fault, faulty.outcome) ??
    findRetryProblem(retry);
  return {
    passed: !problem,
    outcome: faulty.outcome,
    ...(problem && { problem }),
  };
}

function findWrongFailure({ failure }: Fault, outcome: Outcome) {
  if (outcome === "finished" || outcome === failure) return undefined;
  return failure
    ? `Its error should have been ${failure}`
    : "It should have finished";
}

function findRetryProblem({ outcome, problem }: DownloadResult) {
  return outcome === "finished" && !problem
    ? undefined
    : `The next download did not work: ${problem ?? outcome}`;
}

interface DownloadResult {
  outcome: Outcome;
  /** What the bridge did wrong in any case, whatever the fault. */
  problem?: string | undefined;
}

/** Runs a download to its end, whether or not it succeeds. */
async function download(
  bridge: Bridge,
  choose: ChooseDiveComputer,
  signal = new AbortController().signal,
): Promise<DownloadResult> {
  const { model, maxDives } = RECORDING;
  const errors: unknown[] = [];
  const watched = watchErrors(bridge, (error) => errors.push(error));
  let arrived = 0;
  let hasWrongDive = false;
  let result: DownloadResult = { outcome: "finished" };
  try {
    for await (const { id, rawData } of downloadThrough(
      watched,
      choose,
      model,
      { maxDives, signal },
    )) {
      const expected = DIVES[arrived++];
      hasWrongDive ||=
        id !== expected?.id || toHex(rawData) !== expected.rawData;
    }
    if (arrived < DIVES.length) {
      result.problem = `It finished with ${arrived} of ${DIVES.length} dives`;
    }
  } catch (error) {
    if (signal.aborted && error === signal.reason) {
      // Applications do not see what else went wrong, but it is still a bug.
      const hidden = errors.find((other) => !isExpectedAfterCancel(other));
      result = hidden ? describeUnclear(hidden) : { outcome: "cancelled" };
    } else if (error instanceof DiveComputerError) {
      result = { outcome: error.code };
    } else {
      result = describeUnclear(error);
    }
  }
  if (hasWrongDive) result.problem = "It delivered a wrong dive";
  return result;
}

function isExpectedAfterCancel(error: unknown): boolean {
  return (
    error instanceof DiveComputerError ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}

function describeUnclear(error: unknown): DownloadResult {
  return { outcome: "unclearError", problem: String(error) };
}

/**
 * Reports every error of the bridge and of closing the replay, which fails after any
 * mismatch. A cancelled download hides them behind the reason of its signal.
 */
function watchErrors(
  bridge: Bridge,
  onError: (error: unknown) => void,
): Bridge {
  const watch = (promise: Promise<void>) =>
    promise.catch((error: unknown) => {
      onError(error);
      throw error;
    });
  return {
    ...bridge,
    async prepare(model): Promise<PreparedDownload> {
      const prepared = await bridge.prepare(model);
      return {
        discard: () => prepared.discard(),
        run(request) {
          const { transport } = request;
          const close = transport.close.bind(transport);
          transport.close = () => watch(close());
          return watch(prepared.run(request));
        },
      };
    },
  };
}

/**
 * Calls the action right before the read at a position in the recording, which waits for
 * it. The action gets the timeout of the read. Only for transports without operations
 * other than reads and writes.
 */
function beforeRead(
  choose: ChooseDiveComputer,
  position: number,
  action: (timeout: number) => Promise<void>,
): ChooseDiveComputer {
  return async () => {
    const chosen = await choose();
    return {
      async connect() {
        const transport = await chosen.connect();
        const read = transport.read.bind(transport);
        const write = transport.write.bind(transport);
        const setTimeout = transport.setTimeout.bind(transport);
        let next = 0;
        let timeout = -1;
        return Object.assign(transport, {
          async read(size: number) {
            if (next++ === position) await action(timeout);
            return read(size);
          },
          write(data: Uint8Array<ArrayBuffer>) {
            next++;
            return write(data);
          },
          setTimeout(milliseconds: number) {
            timeout = milliseconds;
            setTimeout(milliseconds);
          },
        });
      },
    };
  };
}

function waitForTimeout(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    if (milliseconds >= 0) setTimeout(resolve, milliseconds);
  });
}
