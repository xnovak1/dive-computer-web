import type { Model } from "../models.js";
import {
  TransportError,
  type ChosenDiveComputer,
  type OpenTransport,
} from "../transport.js";
import {
  findBluetoothService,
  type BluetoothService,
} from "./bluetooth-services.js";
import { limitConnecting } from "./connect-timeout.js";
import { PacketQueue } from "./packet-queue.js";
import { openPicker } from "./picker.js";

/**
 * How long the dive computer gets to end the connection itself. Web Bluetooth
 * does not say when a message has been sent, so disconnecting at once could cut
 * off libdivecomputer's closing message.
 */
const CLOSE_GRACE_MS = 500;

/**
 * Lets the diver choose a dive computer in the browser's device picker. The model
 * must have a known Bluetooth service, and the browser Web Bluetooth.
 */
export async function chooseBluetooth(
  model: Model,
): Promise<ChosenDiveComputer> {
  const known = findBluetoothService(model)!;
  const device = await openPicker(() =>
    navigator.bluetooth.requestDevice({
      // A device matches one of these. The names are needed as well, because a
      // dive computer may not advertise its service.
      filters: [
        { services: [known.service] },
        ...known.namePrefixes.map((namePrefix) => ({ namePrefix })),
      ],
      // Without this, the page may not use the service of a device found by name.
      optionalServices: [known.service],
    }),
  );
  return { connect: () => connect(device, known) };
}

async function connect(
  device: BluetoothDevice,
  known: BluetoothService,
): Promise<OpenTransport> {
  try {
    return await limitConnecting(open(device, known), (transport) =>
      transport.close(),
    );
  } catch (error) {
    // Also ends an attempt that took too long.
    device.gatt!.disconnect();
    throw error;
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
  readonly #packets = new PacketQueue();
  readonly #disconnected: Promise<void>;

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
          this.#packets.disconnect();
        },
        { once: true },
      );
    });
    notify.addEventListener("characteristicvaluechanged", () => {
      const { buffer, byteOffset, byteLength } = notify.value!;
      this.#packets.add(new Uint8Array(buffer, byteOffset, byteLength).slice());
    });
  }

  setTimeout(milliseconds: number): void {
    this.#packets.setTimeout(milliseconds);
  }

  read(): Promise<Uint8Array> {
    return this.#packets.read();
  }

  cancelRead(): void {
    this.#packets.cancelRead();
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
    this.#packets.clear();
  }

  async close(): Promise<void> {
    if (!this.#server.connected) return;
    await Promise.race([this.#disconnected, this.sleep(CLOSE_GRACE_MS)]);
    this.#server.disconnect();
  }
}
