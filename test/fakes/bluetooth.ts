import { onTestFinished } from "vitest";

/** A Bluetooth Low Energy dive computer, seen from the radio. */
export interface FakePeripheral {
  name: string;
  service: string;
  characteristic: string;
  /** Called for every packet the page writes. */
  onWrite?(packet: Uint8Array): void;
}

/**
 * Stands in for the browser's Bluetooth objects, following the Web Bluetooth
 * specification: a disconnect fires an event, and using a disconnected device
 * or a second operation at the same time rejects with a NetworkError.
 */
export class FakeBluetooth {
  /** The options of every device picker the page has opened. */
  readonly pickers: RequestDeviceOptions[] = [];
  /** Everything that happened on the radio, in order. */
  readonly history: string[] = [];
  connected = false;
  /** Called when the page has connected, before it knows. */
  onConnect = () => {};

  readonly #device = new EventTarget();
  readonly #characteristic = new EventTarget();
  #notifying = false;
  #busy = false;

  constructor(peripheral: FakePeripheral) {
    const gatt = {
      connect: () =>
        this.#operation(() => {
          this.connected = true;
          this.history.push("connect");
          this.onConnect();
          return server;
        }),
      disconnect: () => this.disconnect(),
    };
    Object.defineProperty(gatt, "connected", { get: () => this.connected });
    const server = Object.assign(gatt, {
      getPrimaryService: (uuid: string) =>
        this.#connectedOperation(() => {
          if (uuid !== peripheral.service) throw notFound("service");
          return service;
        }),
    });
    const service = {
      getCharacteristic: (uuid: string) =>
        this.#connectedOperation(() => {
          if (uuid !== peripheral.characteristic) {
            throw notFound("characteristic");
          }
          return this.#characteristic;
        }),
    };
    Object.assign(this.#device, { name: peripheral.name, gatt });
    Object.assign(this.#characteristic, {
      value: undefined,
      startNotifications: () =>
        this.#connectedOperation(() => {
          this.#notifying = true;
          return this.#characteristic;
        }),
      writeValueWithoutResponse: (value: Uint8Array) => {
        const packet = value.slice();
        return this.#connectedOperation(() => {
          this.history.push(`write ${toHex(packet)}`);
          peripheral.onWrite?.(packet);
        });
      },
    });
  }

  /** Replaces the browser's Bluetooth object until the test ends. */
  install(): this {
    const bluetooth = {
      requestDevice: (options: RequestDeviceOptions) => {
        this.pickers.push(options);
        return Promise.resolve(this.#device);
      },
    };
    Object.defineProperty(navigator, "bluetooth", {
      configurable: true,
      value: bluetooth,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, "bluetooth");
    });
    return this;
  }

  /** Delivers one packet to the page. */
  notify(packet: Uint8Array): void {
    if (!this.connected || !this.#notifying) return;
    // A view into a larger buffer, as the specification allows.
    const buffer = new Uint8Array(packet.length + 2);
    buffer.set(packet, 1);
    Object.assign(this.#characteristic, {
      value: new DataView(buffer.buffer, 1, packet.length),
    });
    this.#characteristic.dispatchEvent(new Event("characteristicvaluechanged"));
  }

  /** Ends the connection, from either side. */
  disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    this.#notifying = false;
    this.history.push("disconnect");
    this.#device.dispatchEvent(new Event("gattserverdisconnected"));
  }

  #connectedOperation<T>(action: () => T): Promise<T> {
    return this.#operation(() => {
      if (!this.connected) throw networkError("GATT Server is disconnected.");
      return action();
    });
  }

  async #operation<T>(action: () => T): Promise<T> {
    if (this.#busy) throw networkError("GATT operation already in progress.");
    this.#busy = true;
    await new Promise((resolve) => setTimeout(resolve));
    this.#busy = false;
    return action();
  }
}

function networkError(message: string): DOMException {
  return new DOMException(message, "NetworkError");
}

function notFound(what: string): DOMException {
  return new DOMException(`No such ${what}.`, "NotFoundError");
}

export function toHex(bytes: Iterable<number>): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));
}
