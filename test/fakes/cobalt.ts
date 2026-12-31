import type { Model } from "../../src/index.js";
import { FakeUsb, type FakeUsbPeripheral } from "./usb.js";

export const COBALT: Model = {
  vendor: "Atomic Aquatics",
  product: "Cobalt",
  transports: ["usb"],
};

export const COBALT_2: Model = { ...COBALT, product: "Cobalt 2" };

/** From g_usb_config in libdivecomputer. The packet size is that of full speed. */
export const COBALT_USB: FakeUsbPeripheral = {
  vendorId: 0x0471,
  productId: 0x0888,
  interfaceNumber: 0,
  endpointIn: 2,
  endpointOut: 2,
  packetSize: 64,
};

const SIMULATION_REQUESTS = [0x02, 0x03];

/**
 * A Cobalt that serves a logbook, written from libdivecomputer's Cobalt driver. No
 * real one has confirmed it.
 */
export class FakeCobalt {
  readonly usb: FakeUsb;
  /** Called before each reply. Returns false to stay silent. */
  beforeReply: (request: number) => boolean = () => true;
  /**
   * Whether an empty packet follows data that fills its last packet. Without it,
   * only a timeout tells that the dive has ended.
   */
  sendsEmptyPackets = true;

  readonly #dives: Uint8Array[];
  readonly #modelNumber: number;
  #next = 0;

  /** Takes the raw dive data of the logbook, newest first. */
  constructor(dives: Uint8Array[], model = COBALT) {
    this.#dives = dives;
    this.#modelNumber = model === COBALT_2 ? 2 : 0;
    this.usb = new FakeUsb({
      ...COBALT_USB,
      onControlRequest: ({ request }) => this.#answer(request),
    });
  }

  /**
   * Sends only the first part of the second dive, once, and then calls the action
   * instead of sending the rest.
   */
  interruptSecondDive(action: (sendRest: () => void) => void): void {
    this.beforeReply = (request) => {
      if (request !== 0x0a) return true;
      this.beforeReply = () => true;
      const data = addChecksum(this.#dives[this.#next++]!);
      const { packetSize } = COBALT_USB;
      this.usb.send(data.slice(0, packetSize));
      setTimeout(() => action(() => this.usb.send(data.slice(packetSize))), 20);
      return false;
    };
  }

  #answer(request: number): void {
    if (SIMULATION_REQUESTS.includes(request)) {
      throw new Error("Real dives were expected to be requested");
    }
    if (!this.beforeReply(request)) return;
    if (request === 0x01) {
      this.usb.send(addChecksum(this.#version()));
      return;
    }
    if (request === 0x09) this.#next = 0;
    const dive = this.#dives[this.#next++];
    this.usb.send(dive ? addChecksum(dive) : [0xff, 0xff], {
      endWithEmptyPacket:
        this.sendsEmptyPackets &&
        dive !== undefined &&
        (dive.length + 2) % COBALT_USB.packetSize === 0,
    });
  }

  #version(): Uint8Array {
    const version = new Uint8Array(14);
    version.set(new TextEncoder().encode("00012345"));
    const view = new DataView(version.buffer);
    view.setUint16(8, 1, true);
    view.setUint16(10, 7, true);
    view.setUint16(12, this.#modelNumber, true);
    return version;
  }
}

/** Raw dive data that cannot be parsed, from 2026-08-26 at 10:00 plus the minutes. */
export function createDive(minute: number, size: number): Uint8Array {
  const dive = Uint8Array.from({ length: size }, (_, i) => (i * 7) % 256);
  dive.set([0xea, 0x07, 8, 26, 10, minute], 20);
  // More samples than fit into any dive.
  dive.set([0xff, 0xff], 0x50);
  return dive;
}

/** One dive of 30 minutes, with a single gas and a single sample. */
export const COBALT_DIVE: Uint8Array = createReadableDive();

function createReadableDive(): Uint8Array {
  const dive = new Uint8Array(228 + 18 + 16);
  const view = new DataView(dive.buffer);
  dive.set([0xea, 0x07, 8, 26, 10, 15], 0x14);
  dive[0x1a] = 10; // Seconds between two samples
  dive[0x1b] = 68; // Surface temperature in degrees Fahrenheit
  view.setUint16(0x26, 1000, true); // Air pressure in millibars
  dive[0x2a] = 1; // Number of gases
  view.setUint16(0x50, 1, true); // Number of samples
  view.setUint16(0x56, 3000, true); // Highest pressure in millibars
  view.setUint16(0x58, 30, true); // Duration in minutes
  dive.set([1, 0, 3, 0, 32], 228); // Gas 1, with 32% oxygen
  view.setUint16(228 + 8, 120, true); // Volume of the tank in decilitres
  view.setUint16(228 + 12, 1, true); // Pressure sensor
  view.setUint16(246, 3000, true); // Pressure in millibars
  dive[246 + 4] = 1; // Gas
  dive[246 + 8] = 50; // Temperature in degrees Fahrenheit
  return dive;
}

function addChecksum(data: Uint8Array): number[] {
  const sum = data.reduce((total, byte) => total + byte, 0);
  return [...data, sum & 0xff, (sum >> 8) & 0xff];
}
