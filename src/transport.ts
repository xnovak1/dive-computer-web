import type { Transport } from "./models.js";

/**
 * A transport to one dive computer, which is open, except that a serial line only opens
 * with its first settings. Everything above this interface is independent of the
 * browser API in use.
 */
export interface OpenTransport {
  readonly type: Transport;
  /** Sets how long a read waits. A negative value means forever. */
  setTimeout(milliseconds: number): void;
  /**
   * Waits for bytes from the dive computer. Over Bluetooth and USB HID, one read
   * returns exactly one received packet or report, whatever its size. A USB HID
   * report starts with its number, if it has one. Over USB, a read collects packets
   * up to the size, but ends early after one that is not full. Over serial, it
   * returns exactly as many bytes as asked for. Rejects with a `TransportError` after
   * a timeout, when the connection is lost or when it is cancelled.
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
  sleep(milliseconds: number): Promise<void>;
  /** Discards everything received but not yet read. */
  purgeInput(): void | Promise<void>;
  /** Ends the connection. Does nothing if it is already lost. */
  close(): Promise<void>;
  /** Only there if the transport is a serial line. */
  readonly serial?: SerialLine | undefined;
  /** Only there if the transport is USB. */
  readonly usb?: UsbControl | undefined;
}

/** What libdivecomputer can do with a serial line only. */
export interface SerialLine {
  /**
   * Has to come before everything else, because it opens the port. If that fails, it
   * rejects with the reason "notOpened".
   */
  configure(settings: SerialSettings): Promise<void>;
  /** Changes the given signals, and leaves the others as they are. */
  setSignals(signals: SerialSignals): Promise<void>;
  /**
   * Waits until there is something to read, and leaves it there. Rejects like a
   * read, but has its own timeout.
   */
  poll(milliseconds: number): Promise<void>;
}

export interface SerialSettings {
  baudRate: number;
  dataBits: 7 | 8;
  parity: "none" | "odd" | "even";
  stopBits: 1 | 2;
  flowControl: "none" | "hardware";
}

/** What the page puts on the line, besides bytes. */
export interface SerialSignals {
  /** DTR. Many cables take their power from it. */
  dataTerminalReady?: boolean;
  /** RTS. Some cables use it to switch between sending and receiving. */
  requestToSend?: boolean;
  break?: boolean;
}

/** What libdivecomputer can do with a USB device only. */
export interface UsbControl {
  /**
   * Sends a control request, which has the same timeout as a read. It starts with the 8
   * bytes of its setup packet, and any data comes after them.
   */
  controlWrite(request: Uint8Array<ArrayBuffer>): Promise<void>;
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
  notOpened: "The connection to the dive computer could not be opened",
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
