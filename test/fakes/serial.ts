import { onTestFinished } from "vitest";

import { toHex } from "./bluetooth.js";

/** The errors after which the port can still be read. */
const LINE_ERRORS = [
  "BreakError",
  "BufferOverrunError",
  "FramingError",
  "ParityError",
];

/**
 * Stands in for the browser's serial port, seen from the end of the cable. It follows
 * the Web Serial specification and Chromium's implementation of it:
 *
 * - A write settles once the browser has the bytes. Only closing the stream waits
 *   until they were sent.
 * - Cancelling the readable stream discards what was received, which takes a moment.
 *   Until then, the port still offers the old stream.
 * - After an error on the line, the port offers a new readable stream. After a loss,
 *   it offers none.
 * - The operating system asserts DTR and RTS when the port opens, and clears them when
 *   it closes.
 */
export class FakeSerial {
  /** The options of every device picker the page has opened. */
  readonly pickers: (SerialPortRequestOptions | undefined)[] = [];
  /** Everything that happened on the cable, in order. */
  readonly history: string[] = [];
  /** The settings of the open port, or undefined while it is closed. */
  settings: SerialOptions | undefined;
  readonly lines = {
    dataTerminalReady: false,
    requestToSend: false,
    break: false,
  };
  /** Called when the diver chooses. Throws if the diver chooses nothing. */
  onChoose = () => {};
  /** Called when the page tries to open the port. Throws if that fails. */
  beforeOpen: () => void | Promise<void> = () => {};
  /** Called with the bytes of every write, when they have been sent. */
  onWrite: (data: Uint8Array) => void = () => {};
  /** Called when the page has changed a line. */
  onSignals = () => {};

  readonly #port = new EventTarget() as SerialPort;
  /** What arrived while the page had no stream to read from. */
  #unread: number[] = [];
  #readable: ReadableStream<Uint8Array> | null = null;
  #controller: ReadableByteStreamController | undefined;
  #writable: WritableStream<Uint8Array> | null = null;
  #isLost = false;

  constructor() {
    Object.defineProperties(this.#port, {
      readable: { get: () => this.#getReadable() },
      writable: { get: () => this.#getWritable() },
    });
    Object.assign(this.#port, {
      open: async (options: SerialOptions) => {
        if (this.settings) throw invalidState("The port is already open.");
        await nextTask();
        await this.beforeOpen();
        if (this.#isLost) throw networkError("Failed to open serial port.");
        this.settings = options;
        const { baudRate, dataBits, parity, stopBits, flowControl } = options;
        this.history.push(
          `open ${baudRate} ${dataBits} ${parity} ${stopBits} ${flowControl}`,
        );
        Object.assign(this.lines, {
          dataTerminalReady: true,
          requestToSend: true,
        });
      },
      setSignals: async (signals: SerialOutputSignals) => {
        if (!this.settings) throw invalidState("The port is closed.");
        if (Object.keys(signals).length === 0) {
          throw new TypeError("Signals dictionary must contain a member.");
        }
        await nextTask();
        if (this.#isLost) throw networkError("The device has been lost.");
        Object.assign(this.lines, signals);
        this.history.push(`signals ${JSON.stringify(signals)}`);
        this.onSignals();
      },
      close: async () => {
        if (!this.settings) throw invalidState("The port is already closed.");
        if (this.#readable?.locked || this.#writable?.locked) {
          throw new TypeError("Cannot cancel a locked stream");
        }
        await nextTask();
        this.#release();
        this.history.push("close");
      },
    });
  }

  /** Replaces the browser's serial object until the test ends. */
  install(): this {
    const serial = {
      requestPort: async (options?: SerialPortRequestOptions) => {
        this.pickers.push(options);
        // The diver takes a moment, even in a test.
        await Promise.resolve();
        this.onChoose();
        return this.#port;
      },
    };
    Object.defineProperty(navigator, "serial", {
      configurable: true,
      value: serial,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, "serial");
    });
    return this;
  }

  /** Makes the diver close the next device picker without choosing. */
  closeNextPicker(): void {
    this.onChoose = () => {
      this.onChoose = () => {};
      throw new DOMException("No port selected by the user.", "NotFoundError");
    };
  }

  /** Makes the next attempt to open the port fail, as if another program used it. */
  failNextOpen(): void {
    this.beforeOpen = () => {
      this.beforeOpen = () => {};
      throw networkError("Failed to open serial port.");
    };
  }

  /** Makes the next attempt to open the port hang until the returned function is called. */
  stallNextOpen(): () => void {
    let goOn = () => {};
    const stalled = new Promise<void>((resolve) => (goOn = resolve));
    this.beforeOpen = () => {
      this.beforeOpen = () => {};
      return stalled;
    };
    return goOn;
  }

  /** Delivers bytes to the page. They are lost while the port is closed. */
  send(data: Uint8Array): void {
    if (!this.settings) return;
    if (this.#controller) this.#controller.enqueue(data.slice());
    else this.#unread.push(...data);
  }

  /** Makes the page notice an error on the line, such as "ParityError". */
  disturb(name: string): void {
    this.#endReading(new DOMException("Something went wrong", name));
  }

  /** Pulls out the cable. */
  unplug(): void {
    this.#isLost = true;
    if (this.settings) {
      this.#release();
      this.history.push("unplugged");
    }
    this.#port.dispatchEvent(new Event("disconnect", { bubbles: true }));
  }

  /** Plugs the cable in again. */
  plugIn(): void {
    this.#isLost = false;
  }

  #release(): void {
    this.settings = undefined;
    Object.assign(this.lines, {
      dataTerminalReady: false,
      requestToSend: false,
      break: false,
    });
    this.#endReading(networkError("The device has been lost."));
    this.#writable = null;
    this.#unread = [];
  }

  #endReading(error: DOMException): void {
    if (LINE_ERRORS.includes(error.name) || !this.settings) {
      this.#readable = null;
    }
    this.#controller?.error(error);
    this.#controller = undefined;
  }

  #getReadable(): ReadableStream<Uint8Array> | null {
    if (this.#readable || !this.settings) return this.#readable;
    this.#readable = new ReadableStream({
      type: "bytes",
      start: (controller) => {
        this.#controller = controller;
        const unread = this.#unread;
        this.#unread = [];
        if (unread.length > 0) controller.enqueue(Uint8Array.from(unread));
      },
      cancel: async () => {
        this.#controller = undefined;
        await nextTask();
        this.#unread = [];
        this.#readable = null;
      },
    });
    return this.#readable;
  }

  #getWritable(): WritableStream<Uint8Array> | null {
    if (this.#writable || !this.settings) return this.#writable;
    const waiting: Uint8Array[] = [];
    this.#writable = new WritableStream<Uint8Array>({
      write: (chunk) => void waiting.push(chunk.slice()),
      close: async () => {
        // At 9600 baud, it takes about 1 ms to send a byte.
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (!this.settings) throw networkError("The device has been lost.");
        this.#writable = null;
        for (const chunk of waiting) {
          this.history.push(`write ${toHex(chunk)}`);
          this.onWrite(chunk);
        }
      },
    });
    return this.#writable;
  }
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

function networkError(message: string): DOMException {
  return new DOMException(message, "NetworkError");
}

function invalidState(message: string): DOMException {
  return new DOMException(message, "InvalidStateError");
}
