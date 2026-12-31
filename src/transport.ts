import type { Transport } from "./models.js";

/**
 * A transport that is open to one dive computer. Everything above this interface
 * is independent of the browser API in use.
 */
export interface OpenTransport {
  readonly type: Transport;
  /** Sets how long a read waits. A negative value means forever. */
  setTimeout(milliseconds: number): void;
  /**
   * Waits for bytes from the dive computer. Over Bluetooth and USB HID, one read
   * returns exactly one received packet or report, whatever its size. A USB HID
   * report starts with its number, if it has one. Over USB, a read collects packets
   * up to the size, but ends early after one that is not full. Rejects with a
   * `TransportError` after a timeout, when the connection is lost or when it is
   * cancelled.
   */
  read(size: number): Promise<Uint8Array>;
  /**
   * Cancels the read that is waiting now, if there is one. Later reads work as
   * usual, because ending the session can take some.
   */
  cancelRead(): void;
  /**
   * Sends bytes. Over USB HID, they are one report, which starts with its number, or
   * with zero if it has none. The caller may reuse them once the promise settles.
   */
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  /**
   * Sends a USB control request, which has the same timeout as a read. It starts
   * with the 8 bytes of its setup packet, and any data comes after them. Only USB
   * has this.
   */
  controlWrite?(request: Uint8Array<ArrayBuffer>): Promise<void>;
  sleep(milliseconds: number): Promise<void>;
  /** Discards everything received but not yet read. */
  purgeInput(): void;
  /** Ends the connection. Does nothing if it is already lost. */
  close(): Promise<void>;
}

/** A dive computer that the diver chose, but that is not connected yet. */
export interface ChosenDiveComputer {
  /** Settles within a limited time, because no other download can start before. */
  connect(): Promise<OpenTransport>;
}

/**
 * Lets the diver choose a dive computer. Rejects with a `DiveComputerError` if
 * the browser or model does not support the transport, or if the diver chooses
 * none.
 */
export type ChooseDiveComputer = () => Promise<ChosenDiveComputer>;

const FAILURE_MESSAGES = {
  timeout: "The dive computer did not answer in time",
  disconnected: "The connection to the dive computer was lost",
  cancelled: "Waiting for the dive computer was cancelled",
};

/** An expected failure of a transport. */
export class TransportError extends Error {
  override readonly name = "TransportError";
  readonly reason: keyof typeof FAILURE_MESSAGES;
  /** What a failed read had received by then. The next read does not return it. */
  readonly received: Uint8Array;

  constructor(
    reason: keyof typeof FAILURE_MESSAGES,
    options?: ErrorOptions & { received?: Uint8Array | undefined },
  ) {
    super(FAILURE_MESSAGES[reason], options);
    this.reason = reason;
    this.received = options?.received ?? new Uint8Array();
  }
}
