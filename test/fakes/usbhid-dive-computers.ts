import type { Model } from "../../src/index.js";
import { FakeHid } from "./hid.js";

export const G2: Model = {
  vendor: "Scubapro",
  product: "G2",
  transports: ["ble", "usbhid"],
};

export const EON_STEEL: Model = {
  vendor: "Suunto",
  product: "EON Steel",
  transports: ["ble", "usbhid"],
};

export const G2_USB = { vendorId: 0x2e6c, productId: 0x3201 };
export const EON_STEEL_USB = { vendorId: 0x1493, productId: 0x0030 };

/** A dive computer with a logbook of raw dive data, newest first. */
export interface FakeUsbHidDiveComputer {
  readonly hid: FakeHid;
  /** Called before each reply. Returns false to stay silent. */
  beforeReply: () => boolean;
}

/**
 * A Scubapro G2, written from libdivecomputer's uwatec_smart.c. Its reports have no
 * number. They start with the size of their content, and are always 32 bytes long
 * when sent to it, and 64 bytes when it replies.
 */
export class FakeG2 implements FakeUsbHidDiveComputer {
  readonly hid: FakeHid;
  beforeReply = () => true;

  constructor(dives: Uint8Array[]) {
    // The oldest dive comes first.
    const logbook = dives.toReversed().flatMap((dive) => [...dive]);
    const replies: Record<number, number[]> = {
      0x1b: [0x01], // Handshake
      0x1c: [0x01],
      0x10: [0x32], // Model number
      0x11: [0x01], // Hardware version
      0x13: [0x14], // Firmware version
      0x14: uint32(123456), // Serial number
      0x1a: uint32(1000), // Clock
      0xc6: uint32(logbook.length),
      0xc4: uint32(logbook.length + 4),
    };
    this.hid = new FakeHid({
      ...G2_USB,
      onReport: (reportId, data) => {
        const command = data[1]!;
        const reply = replies[command];
        if (reportId !== 0 || data.length !== 32 || !reply) {
          throw new Error(`Unexpected report ${reportId}: ${data.join()}`);
        }
        if (!this.beforeReply()) return;
        this.#send(reply);
        if (command === 0xc4) this.#send(logbook);
      },
    });
  }

  /** All reports arrive at once, faster than anyone can read them. */
  #send(content: number[]): void {
    for (const part of split(content, 63)) {
      this.hid.send(0, pad([part.length, ...part], 64));
    }
  }
}

/** Raw dive data of a G2, whose id is the given start time. */
export function createG2Dive(startTime: number, size: number): Uint8Array {
  const start = [0xa5, 0xa5, 0x5a, 0x5a, ...uint32(size), ...uint32(startTime)];
  return pad(start, size);
}

const EON_REPORT = 0x3f;

/**
 * A Suunto EON Steel, written from libdivecomputer's suunto_eonsteel.c. Its reports
 * have the number 0x3f, which comes on top of their 63 bytes. It keeps each dive in
 * a file, whose name is the start time.
 */
export class FakeEonSteel implements FakeUsbHidDiveComputer {
  readonly hid: FakeHid;
  beforeReply = () => true;

  readonly #files: Map<string, Uint8Array>;
  /** What is left of the open file. */
  #file = new Uint8Array();

  constructor(dives: Uint8Array[]) {
    // The first four bytes of the raw dive data are the start time, which
    // libdivecomputer takes from the name.
    this.#files = new Map(
      dives.map((dive) => {
        const startTime = new DataView(dive.buffer).getUint32(0, true);
        return [`${startTime.toString(16)}.LOG`, dive.slice(4)];
      }),
    );
    this.hid = new FakeHid({
      ...EON_STEEL_USB,
      onReport: (reportId, data) => {
        if (reportId !== EON_REPORT || data.length !== 63) {
          throw new Error(`Unexpected report ${reportId}: ${data.join()}`);
        }
        if (this.beforeReply()) this.#reply(data);
      },
    });
  }

  #reply(request: Uint8Array): void {
    const view = new DataView(request.buffer, request.byteOffset);
    const command = view.getUint16(1, true);
    const magic = view.getUint32(3, true);
    const sequenceNumber = request.subarray(7, 9);
    const size = view.getUint32(9, true);
    const content = this.#answer(command, request.slice(13, 13 + size));
    const message = [
      ...uint32(command).slice(0, 2),
      ...uint32(magic + 5),
      ...sequenceNumber,
      ...uint32(content.length),
      ...content,
    ];
    for (const part of split(message, 62)) {
      this.hid.send(EON_REPORT, pad([part.length, ...part], 63));
    }
  }

  #answer(command: number, data: Uint8Array): number[] {
    const text = new TextDecoder().decode(data.subarray(4, -1));
    switch (command) {
      case 0x0000: {
        // Start the session. Tells the serial number and the firmware version.
        const version = new Uint8Array(0x30);
        version.set(new TextEncoder().encode("0000000000123456"), 0x10);
        version.set([1, 2, 3, 4], 0x20);
        return [...version];
      }
      case 0x0810: // Open the folder of the dives.
        if (text !== "0:/dives") throw new Error(`Unexpected folder ${text}`);
        return uint32(0);
      case 0x0910: // Read all of it.
        return [
          ...uint32(this.#files.size),
          ...uint32(1),
          ...Array.from(this.#files.keys()).flatMap((name) => [
            ...uint32(1),
            ...uint32(name.length),
            ...new TextEncoder().encode(`${name}\0`),
          ]),
        ];
      case 0x0010: // Open a file.
        this.#file = this.#files.get(text.replace("0:/dives/", ""))!.slice();
        return uint32(0);
      case 0x0710: // Tell its size.
        return [...uint32(0), ...uint32(this.#file.length)];
      case 0x0110: {
        // Read the next part of it.
        const view = new DataView(data.buffer);
        const part = this.#file.slice(0, view.getUint32(4, true));
        this.#file = this.#file.slice(part.length);
        return [...data.subarray(0, 4), ...uint32(part.length), ...part];
      }
      case 0x0510: // Close the file.
      case 0x0a10: // Close the folder.
        return uint32(0);
      default:
        throw new Error(`Unexpected command ${command}`);
    }
  }
}

/** Raw dive data of an EON Steel, whose id is the given start time. */
export function createEonSteelDive(
  startTime: number,
  size: number,
): Uint8Array {
  return pad(uint32(startTime), size);
}

/** Fills the rest with bytes that show when some are lost or swapped. */
function pad(start: number[], size: number): Uint8Array {
  return Uint8Array.from({ length: size }, (_, i) => start[i] ?? (i * 7) % 251);
}

function split(bytes: number[], size: number): number[][] {
  const parts: number[][] = [];
  for (let i = 0; i < bytes.length; i += size) {
    parts.push(bytes.slice(i, i + size));
  }
  return parts;
}

/** Little endian. */
function uint32(value: number): number[] {
  return [...new Uint8Array(Uint32Array.of(value).buffer)];
}
