import type { DiveComputerDetails } from "../dive-computer-details.js";
import type { Model, Transport } from "../models.js";
import type { SerialSettings, SerialSignals } from "../transport.js";
import type { RawDive } from "./bridge.js";

/** Sent to the worker. Each command ends with "done" or "failed". */
export type WorkerCommand =
  | { type: "prepare"; model: Model }
  | { type: "download"; transport: Transport };

/** Sent by the worker, which only waits after a question. */
export type WorkerMessage =
  /** The status is a dc_status_t, and only matters for a download. */
  | { type: "done"; status: number }
  | { type: "failed"; error: Error }
  | { type: "setTimeout"; milliseconds: number }
  | { type: "onDive"; dive: RawDive }
  | { type: "onProgress"; fraction: number }
  | { type: "question"; question: WorkerQuestion; slot: AnswerSlot };

/** The worker is blocked until the question is answered. */
export type WorkerQuestion =
  /** Answered with a dc_status_t. */
  | { type: "configure"; settings: SerialSettings }
  /** Answered with a dc_status_t. */
  | { type: "setSignals"; signals: SerialSignals }
  /** Answered with a dc_status_t. */
  | { type: "poll"; milliseconds: number }
  /** Answered with a dc_status_t. */
  | { type: "purge"; direction: number }
  /** Answered with a dc_status_t, and the received bytes, also after a failure. */
  | { type: "read"; size: number }
  /** Answered with a dc_status_t. */
  | { type: "write"; data: Uint8Array<ArrayBuffer> }
  /** Answered with a dc_status_t. */
  | { type: "controlWrite"; request: Uint8Array<ArrayBuffer> }
  /** Answered with a dc_status_t. */
  | { type: "sleep"; milliseconds: number }
  /** Answered with the bytes of the id. */
  | {
      type: "findDiveToStopAt";
      details: DiveComputerDetails;
      maxIdSize: number;
    }
  /** Answered with 0 or 1. */
  | { type: "isCancelled" };

/**
 * The shared memory for one answer at a time. A blocked worker cannot receive
 * messages, so this is the only way to answer it.
 */
export interface AnswerSlot {
  /** Holds the values at the indexes below. */
  header: Int32Array<SharedArrayBuffer>;
  bytes: Uint8Array<SharedArrayBuffer>;
}

const IS_ANSWERED = 0;
const VALUE = 1;
const BYTE_COUNT = 2;

export function createAnswerSlot(maxBytes: number): AnswerSlot {
  return {
    header: new Int32Array(new SharedArrayBuffer(12)),
    bytes: new Uint8Array(new SharedArrayBuffer(maxBytes)),
  };
}

/** Asks a question, and blocks the worker until the answer is there. */
export function waitForAnswer({ header, bytes }: AnswerSlot, ask: () => void) {
  Atomics.store(header, IS_ANSWERED, 0);
  ask();
  Atomics.wait(header, IS_ANSWERED, 0);
  return {
    value: header[VALUE]!,
    // A copy, because the next answer overwrites it.
    bytes: new Uint8Array(bytes.subarray(0, header[BYTE_COUNT])),
  };
}

/** Lets the worker go on. */
export function answer(
  slot: AnswerSlot,
  value: number,
  bytes: Uint8Array = new Uint8Array(),
): void {
  slot.bytes.set(bytes);
  slot.header[VALUE] = value;
  slot.header[BYTE_COUNT] = bytes.length;
  Atomics.store(slot.header, IS_ANSWERED, 1);
  Atomics.notify(slot.header, IS_ANSWERED);
}
