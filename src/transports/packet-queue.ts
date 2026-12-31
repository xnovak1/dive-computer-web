import { TransportError } from "../transport.js";

/**
 * Keeps the packets that a dive computer sends until they are read, one at a time.
 * For transports that receive packets whether or not a read is waiting for one.
 */
export class PacketQueue {
  readonly #packets: Uint8Array[] = [];
  #isConnected = true;
  #timeout = -1;
  /** Lets a waiting read look again for a packet or a lost connection, or fail. */
  #wake: (failure?: TransportError) => void = () => {};

  /** Whether `disconnect` has not been called yet. */
  get isConnected(): boolean {
    return this.#isConnected;
  }

  add(packet: Uint8Array): void {
    this.#packets.push(packet);
    this.#wake();
  }

  /** Makes reads fail once every packet that arrived before has been read. */
  disconnect(): void {
    this.#isConnected = false;
    this.#wake();
  }

  /** Sets how long a read waits. A negative value means forever. */
  setTimeout(milliseconds: number): void {
    this.#timeout = milliseconds;
  }

  async read(): Promise<Uint8Array> {
    if (this.#packets.length === 0 && this.#isConnected) {
      await this.#waitForChange();
    }
    const packet = this.#packets.shift();
    if (packet) return packet;
    throw new TransportError(this.#isConnected ? "timeout" : "disconnected");
  }

  /** Cancels the read that is waiting now, if there is one. */
  cancelRead(): void {
    this.#wake(new TransportError("cancelled"));
  }

  clear(): void {
    this.#packets.length = 0;
  }

  /**
   * Waits until a packet arrives, the connection is lost or time runs out.
   * Rejects if the read is cancelled.
   */
  #waitForChange(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer =
        this.#timeout < 0 ? undefined : setTimeout(resolve, this.#timeout);
      this.#wake = (failure) => {
        clearTimeout(timer);
        if (failure) reject(failure);
        else resolve();
      };
    });
  }
}
