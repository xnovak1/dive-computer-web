import type { Model } from "../../src/index.js";
import { FakeSerial } from "./serial.js";

export const VYPER: Model = {
  vendor: "Suunto",
  product: "Vyper",
  transports: ["serial"],
};

/**
 * Three samples of 20 seconds at 10, 30 and 0 feet, on 26 August 2026 at 10:30 with 32%
 * oxygen, written from libdivecomputer's parser for the Vyper.
 */
export const VYPER_DIVE = Uint8Array.from([
  ...[0, 0, 0, 20, 0, 0, 32, 0, 22, 26, 8, 26, 10, 30],
  ...[10, 20, 0xe2, 0x80, 12, 0, 0, 0],
]);

const MAX_PACKAGE = 32;

/**
 * A Suunto Vyper with a cable that echoes everything, written from libdivecomputer's
 * driver. The cable takes its power from DTR. It passes on commands while RTS is set, and
 * replies while it is cleared.
 */
export class FakeVyper {
  readonly serial: FakeSerial;
  /** Changes a reply. Without any bytes, the Vyper stays silent. */
  changeReply = (reply: number[]): number[] => reply;

  readonly #memory = new Uint8Array(0x100);
  readonly #dives: Uint8Array[];
  #nextDive = 0;
  #reply: number[] = [];

  /** Takes the raw dive data of the logbook, newest first. */
  constructor(dives: Uint8Array[]) {
    this.#dives = dives;
    // The model, the firmware and the serial number 1234567, two digits per byte.
    this.#memory.set([0x0a, 3, 1, 23, 45, 67], 0x24);
    this.serial = new FakeSerial();
    this.serial.onWrite = (command) => this.#receive([...command]);
    this.serial.onSignals = () => {
      if (this.serial.lines.requestToSend || this.#reply.length === 0) return;
      this.serial.send(Uint8Array.from(this.changeReply(this.#reply)));
      this.#reply = [];
    };
  }

  #receive(command: number[]): void {
    const { settings, lines } = this.serial;
    const isUnderstood =
      settings?.baudRate === 2400 &&
      settings.dataBits === 8 &&
      settings.parity === "odd" &&
      settings.stopBits === 1 &&
      lines.dataTerminalReady &&
      lines.requestToSend;
    if (!isUnderstood) return;
    this.serial.send(Uint8Array.from(command));
    this.#reply = this.#answer(command);
  }

  #answer([type, ...rest]: number[]): number[] {
    if (type === 0x05) {
      const [high, low, count] = rest as [number, number, number];
      const address = (high << 8) | low;
      const data = this.#memory.slice(address, address + count);
      return withChecksum([type, high, low, count, ...data]);
    }
    if (type === 0x08) this.#nextDive = 0;
    // The Vyper sends each dive backwards, and a package without data after the last.
    const data = this.#dives[this.#nextDive++]?.toReversed() ?? [];
    const packages = [];
    for (let i = 0; i === 0 || i < data.length; i += MAX_PACKAGE) {
      const part = data.slice(i, i + MAX_PACKAGE);
      packages.push(...withChecksum([type!, part.length, ...part]));
    }
    return packages;
  }
}

function withChecksum(bytes: number[]): number[] {
  return [...bytes, bytes.reduce((checksum, byte) => checksum ^ byte, 0)];
}
