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
   * Waits for bytes from the dive computer. Over Bluetooth, one read returns
   * exactly one received packet, whatever its size. Rejects with a
   * `TransportError` after a timeout or when the connection is lost.
   */
  read(size: number): Promise<Uint8Array>;
  /** Sends bytes. The caller may reuse them once the promise settles. */
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  sleep(milliseconds: number): Promise<void>;
  /** Discards everything received but not yet read. */
  purgeInput(): void;
  /** Ends the connection. Does nothing if it is already lost. */
  close(): Promise<void>;
}

/** A dive computer that the diver chose, but that is not connected yet. */
export interface ChosenDiveComputer {
  connect(): Promise<OpenTransport>;
}

/** Lets the diver choose a dive computer. */
export type ChooseDiveComputer = () => Promise<ChosenDiveComputer>;

/** An expected failure of a transport. */
export class TransportError extends Error {
  override readonly name = "TransportError";
  readonly reason: "timeout" | "disconnected";

  constructor(reason: "timeout" | "disconnected", options?: ErrorOptions) {
    super(
      reason === "timeout"
        ? "The dive computer did not answer in time"
        : "The connection to the dive computer was lost",
      options,
    );
    this.reason = reason;
  }
}
