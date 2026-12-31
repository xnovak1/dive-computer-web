import { fromHex, toHex } from "./hex.js";
import type { Transport } from "./models.js";
import {
  RECORDING_VERSION,
  type RecordedOperation,
  type Recording,
} from "./recording.js";
import {
  TransportError,
  type ChooseDiveComputer,
  type OpenTransport,
  type SerialLine,
  type UsbControl,
} from "./transport.js";

/** Whether a replay waits as long as the real dive computer did, or not at all. */
export type ReplaySpeed = "original" | "full";

/** The library did something else than when the recording was made. */
export class ReplayMismatchError extends Error {
  override readonly name = "ReplayMismatchError";
}

/**
 * Lets a recording stand in for the dive computer. The download fails with a
 * `ReplayMismatchError` as soon as it differs from the recording. As with every
 * failure, an application that cancels or leaves the loop early does not see it.
 */
export function replay(
  recording: Recording,
  speed: ReplaySpeed = "full",
): ChooseDiveComputer {
  if (recording.version !== RECORDING_VERSION) {
    throw new Error(
      `Unsupported version of the recording format: ${recording.version}`,
    );
  }
  return () =>
    Promise.resolve({
      connect: () => Promise.resolve(new ReplayTransport(recording, speed)),
    });
}

class ReplayTransport implements OpenTransport {
  readonly type: Transport;
  readonly serial: SerialLine | undefined;
  readonly usb: UsbControl | undefined;
  readonly #operations: readonly RecordedOperation[];
  readonly #speed: ReplaySpeed;
  #next = 0;
  #mismatch: ReplayMismatchError | undefined;
  #timeout = -1;
  /** Fails a waiting read. */
  #cancelRead = () => {};
  /** What to add to a recorded time to get the time in this replay. */
  #offset = performance.now();

  constructor(recording: Recording, speed: ReplaySpeed) {
    this.type = recording.transport;
    this.#operations = recording.operations;
    this.#speed = speed;
    this.serial =
      recording.transport === "serial"
        ? {
            configure: (settings) =>
              this.#perform("configure", JSON.stringify(settings)),
            setSignals: (signals) =>
              this.#perform("setSignals", JSON.stringify(signals)),
            poll: async (milliseconds) => {
              await this.#receive("poll", milliseconds);
            },
          }
        : undefined;
    this.usb =
      recording.transport === "usb"
        ? {
            controlWrite: (request) =>
              this.#perform("controlWrite", toHex(request)),
          }
        : undefined;
  }

  /** Rarely matters, because the recording says which reads time out. */
  setTimeout(milliseconds: number): void {
    this.#timeout = milliseconds;
  }

  async read(size: number): Promise<Uint8Array> {
    const bytes = await this.#receive("read", this.#timeout);
    // Only a serial read always gets as many bytes as it asks for.
    if (this.serial && bytes.length !== size) {
      throw this.#differ(
        `a read of ${bytes.length} bytes`,
        `one of ${size} bytes`,
      );
    }
    return bytes;
  }

  /** Waits for what a recorded operation received, if anything. */
  async #receive(type: "read" | "poll", timeout: number): Promise<Uint8Array> {
    const recorded = this.#take(type);
    const received = fromHex(recorded.data ?? "");
    const cancelled = new Promise<never>((_resolve, reject) => {
      this.#cancelRead = () =>
        reject(new TransportError("cancelled", { received }));
    });
    if (recorded.failure === "cancelled") {
      // It has to be cancelled again, before a real read would time out.
      await Promise.race([cancelled, waitForTimeout(timeout)]);
      throw this.#differ(`a cancel during the ${type}`, "no cancel");
    }
    await Promise.race([cancelled, this.#end(recorded)]);
    return received;
  }

  cancelRead(): void {
    this.#cancelRead();
  }

  async write(data: Uint8Array): Promise<void> {
    await this.#perform("write", toHex(data));
  }

  async sleep(milliseconds: number): Promise<void> {
    // Browsers can stretch even the shortest timer to 4 ms, which would add up.
    if (this.#speed === "full" || milliseconds < 1) return;
    await new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  /** Does nothing, because the recording leaves out what was discarded. */
  purgeInput(): void {}

  /**
   * Also rejects if there was a mismatch before, because libdivecomputer
   * ignores some failures, such as that of its closing message.
   */
  async close(): Promise<void> {
    await this.#perform("close");
  }

  async #perform(
    type: Exclude<RecordedOperation["type"], "read" | "poll">,
    sent?: string,
  ): Promise<void> {
    await this.#end(this.#take(type, sent));
  }

  /** Ends an operation when and how it did in the recording. */
  async #end(recorded: RecordedOperation): Promise<void> {
    await this.#waitForEnd(recorded);
    if (recorded.failure === "other") {
      throw new Error(
        "The transport failed for another reason in the recording",
      );
    }
    if (recorded.failure) {
      const received =
        recorded.type === "read" ? fromHex(recorded.data ?? "") : undefined;
      throw new TransportError(recorded.failure, { received });
    }
  }

  /** Moves on to the next recorded operation, which has to be the given one. */
  #take(type: RecordedOperation["type"], sent?: string): RecordedOperation {
    if (this.#mismatch) throw this.#mismatch;
    const recorded = this.#operations[this.#next++];
    const { data, settings, signals } = recorded ?? {};
    const state = settings ?? signals;
    const recordedSent = data ?? (state && JSON.stringify(state));
    if (
      recorded?.type !== type ||
      (sent !== undefined && recordedSent !== sent)
    ) {
      throw this.#differ(
        describe(recorded?.type, recordedSent),
        describe(type, sent),
      );
    }
    return recorded;
  }

  /** Returns the error for a difference, which every later operation throws too. */
  #differ(recorded: string, got: string): ReplayMismatchError {
    this.#mismatch = new ReplayMismatchError(
      `The replay differs at operation ${this.#next}: ` +
        `recorded ${recorded}, but got ${got}`,
    );
    return this.#mismatch;
  }

  async #waitForEnd({ type, start, end }: RecordedOperation): Promise<void> {
    // A reply arrives some time after the last write, no matter when the library
    // starts to read. So a slow bridge does not slow down the dive computer.
    if (type !== "read" && type !== "poll") {
      this.#offset = performance.now() - start;
    }
    await this.sleep(this.#offset + end - performance.now());
  }
}

/** Waits as long as a real read without a reply, so forever if there is no limit. */
function waitForTimeout(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    if (milliseconds >= 0) setTimeout(resolve, milliseconds);
  });
}

function describe(type = "nothing", data = ""): string {
  return `${type} ${data}`.trimEnd();
}
