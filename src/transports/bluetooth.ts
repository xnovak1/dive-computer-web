import type { Model } from "../models.js";
import type { ChosenDiveComputer, OpenTransport } from "../transport.js";
import {
  findBluetoothService,
  type BluetoothService,
} from "./bluetooth-services.js";
import { PacketQueue } from "./packet-queue.js";
import { openPicker } from "./picker.js";
import { limitConnecting, sleep } from "./timeout.js";
import { whileConnected } from "./while-connected.js";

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
  return {
    connect: () =>
      limitConnecting(
        open(device, known),
        (transport) => transport.close(),
        () => device.gatt!.disconnect(),
      ),
  };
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
  readonly sleep = sleep;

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
    await whileConnected(
      () => this.#server.connected,
      () => this.#write.writeValueWithoutResponse(data),
    );
  }

  purgeInput(): void {
    this.#packets.clear();
  }

  async close(): Promise<void> {
    if (!this.#server.connected) return;
    await Promise.race([this.#disconnected, sleep(CLOSE_GRACE_MS)]);
    this.#server.disconnect();
  }
}
