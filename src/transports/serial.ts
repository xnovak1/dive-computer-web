import {
  TransportError,
  type ChosenDiveComputer,
  type OpenTransport,
  type SerialLine,
  type SerialSettings,
  type SerialSignals,
} from "../transport.js";
import { limitConnecting } from "./timeout.js";
import { openPicker } from "./picker.js";

/**
 * How many bytes the browser keeps until the page takes them. The default of 255
 * bytes is soon full when the page is busy, and more bytes could then be lost.
 */
const BUFFER_SIZE = 64 * 1024;

/**
 * How long to wait after opening the port again. Many cables take their power from
 * DTR, and libdivecomputer gives them this long after it has switched DTR on.
 */
const POWER_UP_MS = 100;

/**
 * The errors after which the port still works. Some bytes are lost then, which
 * libdivecomputer notices by its checksums and timeouts.
 */
const LINE_ERRORS = [
  "BreakError",
  "BufferOverrunError",
  "FramingError",
  "ParityError",
];

/**
 * Lets the diver choose a serial port in the browser's device picker, which shows
 * all of them, because libdivecomputer does not know what cable a model comes with.
 */
export async function chooseSerial(): Promise<ChosenDiveComputer> {
  const port = await openPicker(() => navigator.serial.requestPort());
  // Web Serial can only open a port with its settings, which libdivecomputer sets
  // first. Opening it here with others would switch its signals off and on again.
  return { connect: () => Promise.resolve(new SerialTransport(port)) };
}

class SerialTransport implements OpenTransport, SerialLine {
  readonly type = "serial";
  readonly serial = this;

  readonly #port: SerialPort;
  /** Undefined until the port has been opened. */
  #settings: SerialSettings | undefined;
  /** Every signal that was set, to restore them when the port is opened again. */
  #signals: SerialSignals = {};
  #reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  /** Whether the page takes the bytes as they arrive, and when it has stopped. */
  #isReading = false;
  #readingEnded = Promise.resolve();
  /** What arrived but has not been read yet. */
  #received: Uint8Array = new Uint8Array();
  #isLost = false;
  #timeout = -1;
  /** Lets a waiting read look again for bytes or a lost connection. */
  #wake = () => {};
  /** Fails a waiting read. */
  #cancel = () => {};

  constructor(port: SerialPort) {
    this.#port = port;
    port.addEventListener("disconnect", this.#lose);
  }

  async configure(settings: SerialSettings): Promise<void> {
    if (this.#settings) return this.#reconfigure(this.#settings, settings);
    try {
      await this.#open(settings);
    } catch (error) {
      throw new TransportError("notOpened", { cause: error });
    }
  }

  /**
   * Web Serial can only change the settings by opening the port again. That switches
   * DTR and RTS off and on, and loses what arrives in between, so it is only done if
   * the settings differ.
   */
  async #reconfigure(
    current: SerialSettings,
    settings: SerialSettings,
  ): Promise<void> {
    if (isSame(current, settings)) return;
    await this.#stopReading();
    const received = this.#received;
    try {
      await this.#port.close();
      await this.#open(settings);
    } catch (error) {
      this.#lose();
      throw new TransportError("disconnected", { cause: error });
    }
    if (Object.keys(this.#signals).length > 0) {
      await this.setSignals(this.#signals);
    }
    await this.sleep(POWER_UP_MS);
    // A cable can send anything while it starts. libdivecomputer does not expect that
    // here, and one extra byte would shift every later reply.
    await this.#restartReading(received);
  }

  async #open(settings: SerialSettings): Promise<void> {
    await limitConnecting(
      this.#port.open({ ...settings, bufferSize: BUFFER_SIZE }),
      () => this.#port.close(),
    );
    this.#settings = settings;
    this.#startReading();
  }

  setTimeout(milliseconds: number): void {
    this.#timeout = milliseconds;
  }

  async read(size: number): Promise<Uint8Array> {
    const failure = await this.#waitForBytes(size, this.#timeout);
    const received = this.#received.slice(0, size);
    this.#received = this.#received.slice(size);
    if (failure) throw new TransportError(failure, { received });
    return received;
  }

  async poll(milliseconds: number): Promise<void> {
    const failure = await this.#waitForBytes(1, milliseconds);
    if (failure) throw new TransportError(failure);
  }

  cancelRead(): void {
    this.#cancel();
  }

  async write(data: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.#whileConnected(async () => {
      const writer = this.#port.writable!.getWriter();
      try {
        await writer.write(data);
        // Only this waits until the bytes have been sent, which drivers rely on.
        // The port offers a new stream for the next write.
        await writer.close();
      } finally {
        writer.releaseLock();
      }
    });
  }

  async setSignals(signals: SerialSignals): Promise<void> {
    this.#signals = { ...this.#signals, ...signals };
    await this.#whileConnected(() => this.#port.setSignals(signals));
  }

  sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  async purgeInput(): Promise<void> {
    await this.#restartReading(new Uint8Array());
  }

  async close(): Promise<void> {
    this.#port.removeEventListener("disconnect", this.#lose);
    if (!this.#settings) return;
    await this.#stopReading();
    try {
      await this.#port.close();
    } catch (error) {
      // The browser may have closed a lost port already.
      if (!this.#isLost) throw error;
    }
  }

  async #whileConnected(action: () => Promise<void>): Promise<void> {
    // The browser offers no streams any more once the port is lost.
    if (!this.#port.writable) throw new TransportError("disconnected");
    try {
      await action();
    } catch (error) {
      if (this.#port.writable) throw error;
      throw new TransportError("disconnected", { cause: error });
    }
  }

  /** Waits until so many bytes are there. Returns why they are not, if so. */
  #waitForBytes(
    count: number,
    timeout: number,
  ): Promise<TransportError["reason"] | undefined> {
    return new Promise((resolve) => {
      const timer =
        timeout < 0 ? undefined : setTimeout(() => end("timeout"), timeout);
      const end = (failure?: TransportError["reason"]) => {
        clearTimeout(timer);
        this.#wake = () => {};
        this.#cancel = () => {};
        resolve(failure);
      };
      this.#cancel = () => end("cancelled");
      this.#wake = () => {
        if (this.#received.length >= count) end();
        else if (this.#isLost) end("disconnected");
      };
      this.#wake();
    });
  }

  #lose = (): void => {
    this.#isLost = true;
    this.#wake();
  };

  /** Takes the bytes from the browser as they arrive, whether or not one waits for them. */
  #startReading(): void {
    this.#isReading = true;
    this.#readingEnded = this.#keepReading();
  }

  /** Discards what arrived but has not been read yet, except for the given bytes. */
  async #restartReading(received: Uint8Array): Promise<void> {
    await this.#stopReading();
    this.#received = received;
    this.#startReading();
  }

  async #keepReading(): Promise<void> {
    while (this.#isReading) {
      // The browser offers a new stream after an error on the line.
      const reader = this.#port.readable?.getReader();
      if (!reader) return this.#lose();
      this.#reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          this.#received = concat(this.#received, value);
          this.#wake();
        }
      } catch (error) {
        if (!(
          error instanceof DOMException && LINE_ERRORS.includes(error.name)
        ))
          return this.#lose();
      } finally {
        reader.releaseLock();
      }
    }
  }

  /** Also makes the browser discard everything that the page has not taken yet. */
  async #stopReading(): Promise<void> {
    this.#isReading = false;
    // Fails if there was an error on the line, which has ended the stream as well.
    await this.#reader?.cancel().catch(() => {});
    await this.#readingEnded;
  }
}

function concat(first: Uint8Array, second: Uint8Array) {
  const bytes = new Uint8Array(first.length + second.length);
  bytes.set(first);
  bytes.set(second, first.length);
  return bytes;
}

function isSame(first: SerialSettings, second: SerialSettings): boolean {
  return (Object.keys(first) as (keyof SerialSettings)[]).every(
    (name) => first[name] === second[name],
  );
}
