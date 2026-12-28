import { DiveComputerError } from "../errors.js";
import type { Model } from "../models.js";
import { hasDeviceApi } from "../support.js";
import {
  TransportError,
  type ChosenDiveComputer,
  type OpenTransport,
} from "../transport.js";
import {
  findBluetoothService,
  type BluetoothService,
} from "./bluetooth-services.js";

/**
 * How long the dive computer gets to end the connection itself. Web Bluetooth
 * does not say when a message has been sent, so disconnecting at once could cut
 * off libdivecomputer's closing message.
 */
const CLOSE_GRACE_MS = 500;

/**
 * How long connecting may take. Browsers may never give up themselves, and no
 * other download can start until this one has ended.
 */
const CONNECT_TIMEOUT_MS = 30_000;

/**
 * Lets the diver choose a dive computer in the browser's device picker.
 * Must be called during a user action.
 */
export async function chooseBluetooth(
  model: Model,
): Promise<ChosenDiveComputer> {
  const known = findBluetoothService(model);
  if (!known) {
    throw new DiveComputerError(
      "unsupportedTransport",
      `Bluetooth is not available for the ${model.vendor} ${model.product}`,
    );
  }
  if (!hasDeviceApi("ble")) {
    throw new DiveComputerError(
      "unsupportedBrowser",
      "This browser does not support Web Bluetooth, or the page was not loaded over HTTPS",
    );
  }

  const device = await requestDevice({
    // A device matches one of these. The names are needed as well, because a
    // dive computer may not advertise its service.
    filters: [
      { services: [known.service] },
      ...known.namePrefixes.map((namePrefix) => ({ namePrefix })),
    ],
    // Without this, the page may not use the service of a device found by name.
    optionalServices: [known.service],
  });
  return { connect: () => connect(device, known) };
}

async function requestDevice(
  options: RequestDeviceOptions,
): Promise<BluetoothDevice> {
  try {
    return await navigator.bluetooth.requestDevice(options);
  } catch (error) {
    // Browsers also use this name when Bluetooth is not available. Only the
    // message of the cause tells which it was.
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

async function connect(
  device: BluetoothDevice,
  known: BluetoothService,
): Promise<OpenTransport> {
  const opening = open(device, known);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new TransportError("timeout"));
      device.gatt!.disconnect();
      // The browser may still connect later, when nobody is waiting any more.
      opening.then(
        (transport) => transport.close(),
        () => {},
      );
    }, CONNECT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([opening, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function open(
  device: BluetoothDevice,
  known: BluetoothService,
): Promise<OpenTransport> {
  const server = await device.gatt!.connect();
  try {
    const service = await server.getPrimaryService(known.service);
    const write = await service.getCharacteristic(known.write);
    const notify = await service.getCharacteristic(known.notify);
    const transport = new BluetoothTransport(device, server, write, notify);
    await notify.startNotifications();
    return transport;
  } catch (error) {
    server.disconnect();
    throw error;
  }
}

class BluetoothTransport implements OpenTransport {
  readonly type = "ble";

  readonly #server: BluetoothRemoteGATTServer;
  readonly #write: BluetoothRemoteGATTCharacteristic;
  readonly #packets: Uint8Array[] = [];
  readonly #disconnected: Promise<void>;
  #timeout = -1;
  /** Lets a waiting read look again for a packet or a lost connection, or fail. */
  #wake: (failure?: TransportError) => void = () => {};

  constructor(
    device: BluetoothDevice,
    server: BluetoothRemoteGATTServer,
    write: BluetoothRemoteGATTCharacteristic,
    notify: BluetoothRemoteGATTCharacteristic,
  ) {
    this.#server = server;
    this.#write = write;
    this.#disconnected = new Promise((resolve) => {
      device.addEventListener(
        "gattserverdisconnected",
        () => {
          resolve();
          this.#wake();
        },
        { once: true },
      );
    });
    notify.addEventListener("characteristicvaluechanged", () => {
      const { buffer, byteOffset, byteLength } = notify.value!;
      this.#packets.push(
        new Uint8Array(buffer, byteOffset, byteLength).slice(),
      );
      this.#wake();
    });
  }

  setTimeout(milliseconds: number): void {
    this.#timeout = milliseconds;
  }

  async read(): Promise<Uint8Array> {
    if (this.#packets.length === 0 && this.#server.connected) {
      await this.#waitForChange();
    }
    const packet = this.#packets.shift();
    if (packet) return packet;
    throw new TransportError(
      this.#server.connected ? "timeout" : "disconnected",
    );
  }

  cancelRead(): void {
    this.#wake(new TransportError("cancelled"));
  }

  async write(data: Uint8Array<ArrayBuffer>): Promise<void> {
    try {
      await this.#write.writeValueWithoutResponse(data);
    } catch (error) {
      if (this.#server.connected) throw error;
      throw new TransportError("disconnected", { cause: error });
    }
  }

  sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  purgeInput(): void {
    this.#packets.length = 0;
  }

  async close(): Promise<void> {
    if (!this.#server.connected) return;
    await Promise.race([this.#disconnected, this.sleep(CLOSE_GRACE_MS)]);
    this.#server.disconnect();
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
