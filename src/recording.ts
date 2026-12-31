import { toHex } from "./hex.js";
import { readLibdivecomputerCommit } from "./libdivecomputer.js";
import type { Model, Transport } from "./models.js";
import {
  TransportError,
  type ChooseDiveComputer,
  type OpenTransport,
  type SerialSettings,
  type SerialSignals,
} from "./transport.js";

/** The version of the format below. Raise it with every incompatible change. */
export const RECORDING_VERSION = 1;

/**
 * The complete, timed history of one real exchange over a transport (ADR 0002).
 * It can be stored as JSON.
 */
export interface Recording {
  version: number;
  model: Model;
  transport: Transport;
  /** When the connection was opened, in ISO 8601 format and UTC. */
  date: string;
  /** The user agent string of the browser. */
  browser: string;
  /** The commit of libdivecomputer that was talking to the dive computer. */
  libdivecomputerCommit: string;
  /**
   * How many of the newest dives the download was limited to. A replay needs the
   * same limit. Absent if there was none.
   */
  maxDives?: number;
  /**
   * Every read, write and control request in order, what else was done with a serial
   * line, and the end of the connection.
   */
  operations: RecordedOperation[];
}

/**
 * One call to the transport and how it ended. A lost connection shows up as the
 * failure of the next read or write, because the transport reports it there.
 */
export interface RecordedOperation {
  type:
    | "read"
    | "write"
    | "controlWrite"
    | "configure"
    | "setSignals"
    | "poll"
    | "close";
  /** When the call was made, in milliseconds since the connection was opened. */
  start: number;
  /** When the call ended, in milliseconds since the connection was opened. */
  end: number;
  /**
   * The received or sent bytes in hexadecimal. Absent if nothing was received,
   * but present for a write that failed, and for a read that failed after some
   * bytes had arrived. A control request starts with its USB setup packet.
   */
  data?: string;
  /** What a serial line was set to by "configure". */
  settings?: SerialSettings;
  /** What a serial line was set to by "setSignals", without the other signals. */
  signals?: SerialSignals;
  /**
   * Why the operation failed. Absent if it succeeded. A download that was
   * cancelled between two reads only shows up as an early end of the session.
   */
  failure?: TransportError["reason"] | "other";
}

/**
 * Records the exchange with the dive computer that the diver chooses, whatever
 * its transport. The recording is handed over when the connection has ended,
 * also after a failure. It contains the serial number and real dives. If the
 * download is limited to the newest dives, pass the same limit here.
 */
export function record(
  { vendor, product, transports }: Model,
  choose: ChooseDiveComputer,
  onRecording: (recording: Recording) => void,
  maxDives?: number,
): ChooseDiveComputer {
  return async () => {
    const chosen = await choose();
    // Comes before connecting, so that a failure cannot strand the dive computer.
    const libdivecomputerCommit = await readLibdivecomputerCommit();
    return {
      async connect() {
        const transport = await chosen.connect();
        const recording: Recording = {
          version: RECORDING_VERSION,
          // Only these, because a model from listModels has properties that depend
          // on the browser and the version of this library.
          model: { vendor, product, transports },
          transport: transport.type,
          date: new Date().toISOString(),
          browser: navigator.userAgent,
          libdivecomputerCommit,
          ...(maxDives !== undefined && { maxDives }),
          operations: [],
        };
        return recordTransport(transport, recording, onRecording);
      },
    };
  };
}

function recordTransport(
  transport: OpenTransport,
  recording: Recording,
  onRecording: (recording: Recording) => void,
): OpenTransport {
  const { serial, usb } = transport;
  const opened = performance.now();
  /** Browsers measure time in steps of 0.1 ms at best. */
  const elapsed = () => Math.round((performance.now() - opened) * 10) / 10;

  /** Performs an operation and records when and how it ended. */
  async function perform<T>(
    details: Pick<RecordedOperation, "type" | "data" | "settings" | "signals">,
    action: (operation: RecordedOperation) => Promise<T>,
  ): Promise<T> {
    const start = elapsed();
    const operation: RecordedOperation = { ...details, start, end: start };
    recording.operations.push(operation);
    try {
      return await action(operation);
    } catch (error) {
      operation.failure =
        error instanceof TransportError ? error.reason : "other";
      throw error;
    } finally {
      operation.end = elapsed();
    }
  }

  return {
    type: transport.type,
    setTimeout: (milliseconds) => transport.setTimeout(milliseconds),
    read: (size) =>
      perform({ type: "read" }, async (operation) => {
        try {
          const bytes = await transport.read(size);
          operation.data = toHex(bytes);
          return bytes;
        } catch (error) {
          if (error instanceof TransportError && error.received.length > 0) {
            operation.data = toHex(error.received);
          }
          throw error;
        }
      }),
    cancelRead: () => transport.cancelRead(),
    write: (data) =>
      perform({ type: "write", data: toHex(data) }, () =>
        transport.write(data),
      ),
    sleep: (milliseconds) => transport.sleep(milliseconds),
    purgeInput: () => transport.purgeInput(),
    close: () =>
      perform({ type: "close" }, () => transport.close()).finally(() =>
        onRecording(recording),
      ),
    serial: serial && {
      configure: (settings) =>
        perform({ type: "configure", settings }, () =>
          serial.configure(settings),
        ),
      setSignals: (signals) =>
        perform({ type: "setSignals", signals }, () =>
          serial.setSignals(signals),
        ),
      poll: (milliseconds) =>
        perform({ type: "poll" }, () => serial.poll(milliseconds)),
    },
    usb: usb && {
      controlWrite: (request) =>
        perform({ type: "controlWrite", data: toHex(request) }, () =>
          usb.controlWrite(request),
        ),
    },
  };
}
