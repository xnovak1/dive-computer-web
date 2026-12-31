import { DiveComputerError } from "../errors.js";
import type { Model } from "../models.js";
import {
  TransportError,
  type ChosenDiveComputer,
  type OpenTransport,
} from "../transport.js";
import { PacketQueue } from "./packet-queue.js";
import { findUsbIds } from "./usb-ids.js";

/**
 * Where the Atomic Aquatics Cobalt and Cobalt 2 exchange bulk data, as in
 * g_usb_config in libdivecomputer. There, the number of an endpoint also holds its
 * direction, so the first one is 0x82. No other models use USB.
 */
const INTERFACE = 0;
const ENDPOINT_IN = 2;
const ENDPOINT_OUT = 2;

/**
 * How many packets are requested in advance, because one at a time would be slow. At
 * full speed, USB carries at most 19 packets of 64 bytes per millisecond.
 */
const READ_AHEAD = 32;

const SETUP_PACKET_SIZE = 8;
/** The meaning of the bits in the first byte of a setup packet. */
const REQUEST_TYPES = ["standard", "class", "vendor"] as const;
const RECIPIENTS = ["device", "interface", "endpoint", "other"] as const;

/**
 * How long connecting may take. Browsers may never give up themselves, and no
 * other download can start until this one has ended.
 */
const CONNECT_TIMEOUT_MS = 30_000;

/** How long the dive computer has to be silent before a download starts. */
const SILENCE_MS = 100;

/**
 * Lets the diver choose a dive computer in the browser's device picker. The model
 * must have known USB IDs, and the browser WebUSB.
 */
export async function chooseUsb(model: Model): Promise<ChosenDiveComputer> {
  const device = await requestDevice({ filters: [...findUsbIds(model)!] });
  return { connect: () => connect(device) };
}

async function requestDevice(
  options: USBDeviceRequestOptions,
): Promise<USBDevice> {
  try {
    return await navigator.usb.requestDevice(options);
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") {
      throw new DiveComputerError(
        "noDiveComputerChosen",
        "No dive computer was chosen",
        { cause: error },
      );
    }
    throw error;
  }
}

async function connect(device: USBDevice): Promise<OpenTransport> {
  const opening = open(device);
  try {
    return await withTimeout(opening, CONNECT_TIMEOUT_MS);
  } catch (error) {
    // After a timeout, this ends what is still going on. The browser refuses it
    // while it opens the device, which can succeed later, when nobody is waiting.
    device.close().catch(() => {});
    opening.then(
      (transport) => transport.close(),
      () => {},
    );
    throw error;
  }
}

async function open(device: USBDevice): Promise<OpenTransport> {
  await device.open();
  try {
    if (!device.configuration) await device.selectConfiguration(1);
    await device.claimInterface(INTERFACE);
    const transport = new UsbTransport(device, findPacketSize(device));
    await transport.discardOldData();
    return transport;
  } catch (error) {
    await device.close().catch(() => {});
    throw error;
  }
}

/** Returns the size of a full packet from the dive computer. */
function findPacketSize({ configuration }: USBDevice): number {
  const endpoint = configuration!.interfaces
    .find(({ interfaceNumber }) => interfaceNumber === INTERFACE)
    ?.alternate.endpoints.find(
      ({ direction, endpointNumber }) =>
        direction === "in" && endpointNumber === ENDPOINT_IN,
    );
  if (!endpoint) {
    throw new Error("The dive computer lacks the expected USB endpoint");
  }
  return endpoint.packetSize;
}

class UsbTransport implements OpenTransport {
  readonly type = "usb";

  readonly #device: USBDevice;
  readonly #packetSize: number;
  readonly #packets = new PacketQueue();
  /**
   * How many packets are requested but have not arrived. WebUSB cannot cancel a
   * request, so those that a read gave up on go on for the next read.
   */
  #requested = 0;
  /** Why the first request failed. */
  #failure: unknown;
  #timeout = -1;

  constructor(device: USBDevice, packetSize: number) {
    this.#device = device;
    this.#packetSize = packetSize;
  }

  /**
   * Waits until the dive computer sends nothing any more. A download that was cut
   * short, such as by a cancel, can leave it with the rest of a dive to send, which
   * would be taken for the first answer.
   */
  async discardOldData(): Promise<void> {
    this.#timeout = SILENCE_MS;
    try {
      for (;;) await this.read(this.#packetSize);
    } catch (error) {
      if (!(error instanceof TransportError && error.reason === "timeout")) {
        throw error;
      }
    }
    this.#timeout = -1;
  }

  setTimeout(milliseconds: number): void {
    this.#timeout = milliseconds;
  }

  /**
   * Ends early after a packet that is not full, which marks the end of the data. As
   * in libdivecomputer's own USB code, the timeout is for the whole read, and a
   * failed read also hands over what it received.
   */
  async read(size: number): Promise<Uint8Array> {
    const packets: Uint8Array[] = [];
    const end = performance.now() + this.#timeout;
    try {
      let length = 0;
      while (length < size) {
        this.#requestPackets();
        this.#packets.setTimeout(
          this.#timeout < 0 ? -1 : Math.max(0, end - performance.now()),
        );
        const packet = await this.#packets.read();
        packets.push(packet);
        length += packet.length;
        if (packet.length < this.#packetSize) break;
      }
    } catch (error) {
      const { reason } = error as TransportError;
      const received = concatenate(packets);
      throw reason === "disconnected"
        ? toTransportError(this.#failure, received)
        : new TransportError(reason, { received });
    }
    return concatenate(packets);
  }

  cancelRead(): void {
    this.#packets.cancelRead();
  }

  async write(data: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.#send(this.#device.transferOut(ENDPOINT_OUT, data));
  }

  async controlWrite(request: Uint8Array<ArrayBuffer>): Promise<void> {
    const setup = parseSetupPacket(request);
    const data = request.subarray(SETUP_PACKET_SIZE);
    await withTimeout(
      this.#send(this.#device.controlTransferOut(setup, data)),
      this.#timeout,
    );
  }

  sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  purgeInput(): void {
    this.#packets.clear();
  }

  /** Also ends the requests for packets that are still waiting. */
  async close(): Promise<void> {
    // Fails if the dive computer was unplugged. libdivecomputer's own USB code
    // ignores every failure here, too.
    await this.#device.close().catch(() => {});
  }

  async #send(transfer: Promise<USBOutTransferResult>): Promise<void> {
    try {
      checkStatus((await transfer).status);
    } catch (error) {
      throw toTransportError(error);
    }
  }

  /**
   * Requests single packets, although WebUSB could collect a whole read. Nobody
   * could see what has arrived of that until it ends, not even after a timeout.
   */
  #requestPackets(): void {
    while (this.#requested < READ_AHEAD) {
      this.#requested++;
      void this.#requestPacket();
    }
  }

  async #requestPacket(): Promise<void> {
    try {
      const { status, data } = await this.#device.transferIn(
        ENDPOINT_IN,
        this.#packetSize,
      );
      checkStatus(status);
      const { buffer, byteOffset, byteLength } = data!;
      this.#packets.add(new Uint8Array(buffer, byteOffset, byteLength));
    } catch (error) {
      this.#failure ??= error;
      this.#packets.disconnect();
    } finally {
      this.#requested--;
    }
  }
}

/** Reads the setup packet that a control request starts with, as USB defines it. */
function parseSetupPacket(request: Uint8Array): USBControlTransferParameters {
  const view = new DataView(request.buffer, request.byteOffset);
  const type = view.getUint8(0);
  return {
    requestType: REQUEST_TYPES[(type >> 5) & 0b11]!,
    recipient: RECIPIENTS[type & 0b11111]!,
    request: view.getUint8(1),
    value: view.getUint16(2, true),
    index: view.getUint16(4, true),
  };
}

/** Fails like libdivecomputer's own USB code, which accepts no other status. */
function checkStatus(status: USBTransferStatus): void {
  if (status !== "ok") {
    throw new Error(`The dive computer ended a USB transfer with "${status}"`);
  }
}

/** Recognises a lost connection. Any other error stays as it is. */
function toTransportError(error: unknown, received?: Uint8Array): unknown {
  // Browsers use this name for every operation on a device that was unplugged.
  return error instanceof DOMException && error.name === "NotFoundError"
    ? new TransportError("disconnected", { cause: error, received })
    : error;
}

/** Waits for the action at most this long, or forever if the time is negative. */
async function withTimeout<T>(
  action: Promise<T>,
  milliseconds: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    if (milliseconds < 0) return;
    timer = setTimeout(
      () => reject(new TransportError("timeout")),
      milliseconds,
    );
  });
  try {
    return await Promise.race([action, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function concatenate(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const whole = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    whole.set(part, offset);
    offset += part.length;
  }
  return whole;
}
