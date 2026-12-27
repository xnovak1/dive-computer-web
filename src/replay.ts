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
 * failure, an application that leaves the loop early does not see it.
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
  readonly #operations: readonly RecordedOperation[];
  readonly #speed: ReplaySpeed;
  #next = 0;
  #mismatch: ReplayMismatchError | undefined;
  /** What to add to a recorded time to get the time in this replay. */
  #offset = performance.now();

  constructor(recording: Recording, speed: ReplaySpeed) {
    this.type = recording.transport;
    this.#operations = recording.operations;
    this.#speed = speed;
  }

  /** Does nothing, because the recording says which reads time out. */
  setTimeout(): void {}

  async read(): Promise<Uint8Array> {
    const { data } = await this.#perform("read");
    return fromHex(data!);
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

  /** Ends when and how the next recorded operation did. */
  async #perform(
    type: RecordedOperation["type"],
    written?: string,
  ): Promise<RecordedOperation> {
    const recorded = this.#take(type, written);
    await this.#waitForEnd(recorded);
    if (recorded.failure === "other") {
      throw new Error(
        "The transport failed for another reason in the recording",
      );
    }
    if (recorded.failure) throw new TransportError(recorded.failure);
    return recorded;
  }

  /** Moves on to the next recorded operation, which has to be the given one. */
  #take(type: RecordedOperation["type"], written?: string): RecordedOperation {
    if (this.#mismatch) throw this.#mismatch;
    const recorded = this.#operations[this.#next++];
    if (
      recorded?.type !== type ||
      (written !== undefined && recorded.data !== written)
    ) {
      this.#mismatch = new ReplayMismatchError(
        `The replay differs at operation ${this.#next}: ` +
          `recorded ${describe(recorded?.type, recorded?.data)}, ` +
          `but got ${describe(type, written)}`,
      );
      throw this.#mismatch;
    }
    return recorded;
  }

  async #waitForEnd({ type, start, end }: RecordedOperation): Promise<void> {
    // A reply arrives some time after the last write, no matter when the library
    // starts to read. So a slow bridge does not slow down the dive computer.
    if (type !== "read") this.#offset = performance.now() - start;
    await this.sleep(this.#offset + end - performance.now());
  }
}

function describe(type = "nothing", data = ""): string {
  return `${type} ${data}`.trimEnd();
}
