import type { DiveComputerErrorCode, Model } from "../../src/index.js";
import { FakeBluetooth, fromHex, toHex } from "./bluetooth.js";

export const PEREGRINE: Model = {
  vendor: "Shearwater",
  product: "Peregrine",
  transports: ["ble"],
};

/** The message libdivecomputer ends a session with, as seen in issue #7. */
export const CLOSING_MESSAGE = "0100ff0105002e902000c0";

export const PEREGRINE_BLUETOOTH = {
  name: "Peregrine",
  service: "fe25c237-0ece-443c-b0aa-e02033e7029d",
  characteristic: "27b7570b-359e-45a3-91bb-cf7e70049bd2",
};

/** A failure that happens once, so that the next download can work. */
export interface Failure {
  code: DiveComputerErrorCode;
  cause: (peregrine: FakePeregrine) => void;
}

/** What can go wrong while downloading a logbook of two dives. */
export const FAILURES: (Failure & { arrivedDives: number })[] = [
  {
    code: "connectionLost",
    cause: (peregrine) => peregrine.disconnectInSecondDive(),
    arrivedDives: 1,
  },
  {
    code: "timeout",
    cause: (peregrine) => peregrine.fallSilentInSecondDive(),
    arrivedDives: 1,
  },
  {
    code: "protocolError",
    cause: (peregrine) => peregrine.sendGarbageInSecondDive(),
    arrivedDives: 1,
  },
  {
    code: "unreadableData",
    cause: (peregrine) => peregrine.sendUnreadableSerialNumber(),
    arrivedDives: 0,
  },
];

const END = 0xc0;
const ESC = 0xdb;
const MAX_PACKET = 20;
const PACKET_HEADER = 2;

const MANIFEST_ADDRESS = 0xe0000000;
const MANIFEST_SIZE = 0x600;
const LOGBOOK_ADDRESS = 0x80000000;
const MAX_BLOCK = 144;

/**
 * A Peregrine that serves a logbook, written from libdivecomputer's Shearwater
 * driver and the one real reply in issue #7. The replies are split into packets
 * of 20 bytes.
 */
export class FakePeregrine {
  readonly bluetooth: FakeBluetooth;
  /** Called before each reply. Returns false to stay silent. */
  beforeReply: (request: number[]) => boolean = () => true;

  /** How long each reply takes, in milliseconds. */
  replyDelay = 0;

  /** As sent: eight hexadecimal digits. */
  serialNumber = "00000000";

  /** The number that stands for the model, which is 9 for the Peregrine. */
  modelNumber = 9;

  /** Whether it ended the session itself, instead of being cut off. */
  leftBluetoothMode = false;

  readonly #dives: Uint8Array[];
  #message: number[] = [];
  #upload: number[][] = [];

  /** Takes the raw dive data of the logbook, newest first. */
  constructor(dives: Uint8Array[]) {
    this.#dives = dives;
    this.bluetooth = new FakeBluetooth({
      ...PEREGRINE_BLUETOOTH,
      onWrite: (packet) => this.#receive(packet),
    });
  }

  /** Loses the connection once, in the middle of the second dive. */
  disconnectInSecondDive(): void {
    this.#insteadOfReplyInSecondDive(() => this.bluetooth.disconnect());
  }

  /** Does not answer once, in the middle of the second dive. */
  fallSilentInSecondDive(): void {
    this.#insteadOfReplyInSecondDive(() => {});
  }

  /** Sends garbage once, in the middle of the second dive. */
  sendGarbageInSecondDive(): void {
    this.#insteadOfReplyInSecondDive(() =>
      this.bluetooth.notify(fromHex("0100aaaaaaaac0")),
    );
  }

  /** Sends letters once that are not hexadecimal digits: "nonsense". */
  sendUnreadableSerialNumber(): void {
    // Every download starts with the request for the serial number.
    this.beforeReply = () => {
      this.beforeReply = () => true;
      this.bluetooth.notify(fromHex("010001ff0c006280106e6f6e73656e7365c0"));
      return false;
    };
  }

  #insteadOfReplyInSecondDive(action: () => void): void {
    let uploads = 0;
    this.beforeReply = ([command, block]) => {
      if (command === 0x35) uploads++;
      // The manifest is the first upload and the newest dive the second.
      if (uploads !== 3 || command !== 0x36 || block !== 2) return true;
      action();
      return false;
    };
  }

  #receive(packet: Uint8Array): void {
    this.#message.push(...packet.subarray(PACKET_HEADER));
    if (this.#message.at(-1) !== END) return;
    const [, , , , ...request] = unescape(this.#message.slice(0, -1));
    this.#message = [];
    if (request[0] === 0x2e) {
      // The closing message has no reply. The Peregrine leaves Bluetooth mode.
      setTimeout(() => {
        this.leftBluetoothMode = this.bluetooth.connected;
        this.bluetooth.disconnect();
      }, 20);
      return;
    }
    if (!this.beforeReply(request)) return;
    const reply = () => this.#reply(this.#answer(request));
    if (this.replyDelay > 0) setTimeout(reply, this.replyDelay);
    else reply();
  }

  #answer(request: number[]): number[] {
    switch (request[0]) {
      case 0x22: // Read a value.
        return [0x62, ...request.slice(1), ...this.#readValue(request)];
      case 0x35: {
        // Start an upload.
        const address = Number.parseInt(toHex(request.slice(3, 7)), 16);
        const data =
          address === MANIFEST_ADDRESS
            ? this.#manifest()
            : compress(this.#dives[address - LOGBOOK_ADDRESS]!);
        this.#upload = [];
        for (let i = 0; i < data.length; i += MAX_BLOCK) {
          this.#upload.push(data.slice(i, i + MAX_BLOCK));
        }
        return [0x75, 0x10, MAX_BLOCK + 2];
      }
      case 0x36: // Send one block.
        return [0x76, request[1]!, ...this.#upload[request[1]! - 1]!];
      case 0x37: // End the upload.
        return [0x77, 0x00];
      default:
        throw new Error(`Unexpected request ${toHex(request)}`);
    }
  }

  #readValue([, high, low]: number[]): number[] {
    switch ((high! << 8) | low!) {
      case 0x8010: // Serial number
        return ascii(this.serialNumber);
      case 0x8011: // Firmware version
        return ascii("V93");
      case 0x8021: // Logbook type
        return [0x01, 0x80, 0, 0, 0, 0, 0, 0, 0];
      case 0x8060: // Model number
        return [this.modelNumber];
      default:
        throw new Error("Unexpected value");
    }
  }

  #manifest(): number[] {
    const manifest = new Uint8Array(MANIFEST_SIZE);
    this.#dives.forEach((dive, index) => {
      const record = manifest.subarray(index * 0x20);
      record.set([0xa5, 0xc4]);
      record.set(dive.subarray(12, 16), 4);
      record[23] = index;
    });
    return [...manifest];
  }

  #reply(payload: number[]): void {
    const frame = [
      ...escape([0x01, 0xff, payload.length + 1, 0x00, ...payload]),
      END,
    ];
    const size = MAX_PACKET - PACKET_HEADER;
    const count = Math.ceil(frame.length / size);
    // All packets arrive at once, faster than anyone can read them.
    for (let i = 0; i < count; i++) {
      this.bluetooth.notify(
        Uint8Array.from([count, i, ...frame.slice(i * size, (i + 1) * size)]),
      );
    }
  }
}

/** Raw dive data with the given four bytes where Shearwater keeps the start time. */
export function createDive(startTime: string, size: number): Uint8Array {
  const dive = Uint8Array.from({ length: size }, (_, i) => (i * 7) % 256);
  dive.set(fromHex(startTime), 12);
  return dive;
}

/** Shearwater's compression, without shortening the runs of zeros. */
function compress(data: Uint8Array): number[] {
  const bits = Array.from(data, (byte, i) => {
    const previous = i < 32 ? 0 : data[i - 32]!;
    return "1" + (byte ^ previous).toString(2).padStart(8, "0");
  }).join("");
  // Nine zeros mark the end. Each block must hold a multiple of nine bytes.
  const length = Math.ceil((bits.length + 9) / 72) * 72;
  return bits
    .padEnd(length, "0")
    .match(/.{8}/g)!
    .map((byte) => parseInt(byte, 2));
}

function escape(bytes: number[]): number[] {
  return bytes.flatMap((byte) =>
    byte === END ? [ESC, 0xdc] : byte === ESC ? [ESC, 0xdd] : [byte],
  );
}

function unescape(bytes: number[]): number[] {
  const result: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== ESC) result.push(bytes[i]!);
    else result.push(bytes[++i] === 0xdc ? END : ESC);
  }
  return result;
}

function ascii(text: string): number[] {
  return Array.from(text, (character) => character.charCodeAt(0));
}
