import type { DiveComputerErrorCode } from "../src/errors.js";
import type { RecordedOperation } from "../src/recording.js";

const LATE_MS = 2000;
/** How long the read has been waiting when the download is cancelled. */
const CANCEL_AFTER_MS = 100;
/** How many operations keep their timing, starting with the one of the fault. */
const TIMED_OPERATIONS = 20;

/** What a fault can do while the download runs. */
export interface FaultActions {
  cancel: () => void;
  /** Settles once the tab is hidden. */
  hideTab: () => Promise<void>;
  /** Waits as long as the bridge told the transport to, so forever without a limit. */
  waitForTimeout: () => Promise<void>;
}

/** Something that disturbs a download, caused on purpose in a replay. */
export interface Fault {
  name: string;
  description: string;
  /**
   * The only way for a download to fail that explains this fault. Absent if the
   * connection still works, so that the download has to finish.
   */
  failure?: DiveComputerErrorCode | "cancelled";
  /**
   * Returns what the recording contains from the read at this position on, if the fault
   * happens during that read. Only how long each operation takes matters.
   */
  inject: (
    operations: readonly RecordedOperation[],
    position: number,
  ) => RecordedOperation[];
  /** Called right before that read, which waits until this has settled. */
  beforeRead?: (actions: FaultActions) => void | Promise<void>;
}

export const FAULTS: readonly Fault[] = [
  {
    name: "disconnect",
    description: "The connection is lost in the middle of a dive",
    failure: "connectionLost",
    inject: (operations, position) => [
      { ...withoutData(operations[position]!), failure: "disconnected" },
      ...endSession(operations, "disconnected"),
    ],
  },
  {
    name: "lateData",
    description: `A packet arrives ${LATE_MS / 1000} seconds late, but before the read times out`,
    inject(operations, position) {
      const [read, ...rest] = operations.slice(position);
      return [{ ...read!, end: read!.end + LATE_MS }, ...rest];
    },
  },
  {
    name: "lostData",
    description: "The last packet of a reply never arrives",
    failure: "timeout",
    inject: (operations, position) => [
      { ...withoutData(operations[position]!), failure: "timeout" },
      ...endSession(operations),
    ],
    beforeRead: ({ waitForTimeout }) => waitForTimeout(),
  },
  {
    name: "hiddenTab",
    description:
      "The tab is hidden in the middle of a dive, until the download has ended",
    inject: (operations, position) => operations.slice(position),
    beforeRead: ({ hideTab }) => hideTab(),
  },
  {
    name: "cancel",
    description: "The download is cancelled while a read is waiting",
    failure: "cancelled",
    inject: (operations, position) => [
      { ...withoutData(operations[position]!), failure: "cancelled" },
      ...endSession(operations),
    ],
    beforeRead: ({ cancel }) => void setTimeout(cancel, CANCEL_AFTER_MS),
  },
];

/**
 * Injects a fault into the operations of a recording. A replay at the original timing
 * then runs at full speed, except for a while from the fault on.
 */
export function injectFault(
  fault: Fault,
  operations: readonly RecordedOperation[],
  position: number,
): RecordedOperation[] {
  let time = 0;
  return [
    ...operations.slice(0, position),
    ...fault.inject(operations, position),
  ].map((operation, index) => {
    const isTimed = index >= position && index < position + TIMED_OPERATIONS;
    const start = time;
    if (isTimed) time += operation.end - operation.start;
    return { ...operation, start, end: time };
  });
}

function withoutData({ type, start, end }: RecordedOperation) {
  return { type, start, end };
}

/** Returns how libdivecomputer ends every session, also after a failure. */
function endSession(
  operations: readonly RecordedOperation[],
  failure?: "disconnected",
): RecordedOperation[] {
  const closingMessage = operations.findLast(({ type }) => type === "write")!;
  return [
    { ...closingMessage, ...(failure && { failure }) },
    operations.at(-1)!,
  ];
}
