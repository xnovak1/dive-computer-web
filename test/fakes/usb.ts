import { onTestFinished } from "vitest";

import { toHex } from "./bluetooth.js";

/** What a USB dive computer looks like to the browser. */
export interface FakePeripheral {
  vendorId: number;
  productId: number;
  interfaceNumber: number;
  /** Bulk endpoints, by their number without the direction. */
  endpointIn: number;
  endpointOut: number;
  /** The most bytes that fit into one packet, in both directions. */
  packetSize: number;
  /** Called for every control request without data that the page sends. */
  onControlRequest?(setup: USBControlTransferParameters): void;
}

interface Transfer {
  length: number;
  received: number[];
  resolve: (result: USBInTransferResult) => void;
  reject: (error: DOMException) => void;
}

/**
 * Stands in for the browser's USB objects, following the WebUSB specification and
 * Chrome. A transfer from the device ends when it is full or after a packet that is
 * not. Until then nothing tells what has arrived, and only closing the device ends
 * it.
 */
export class FakeUsb {
  /** The options of every device picker the page has opened. */
  readonly pickers: USBDeviceRequestOptions[] = [];
  /** Everything that happened on the bus except for received data, in order. */
  readonly history: string[] = [];
  /** Called when the diver chooses. Throws if the diver chooses nothing. */
  onChoose = () => {};
  /** Called when the page opens the device. Throws if that fails. */
  beforeOpen = () => {};
  /** How the next transfer to the device ends. */
  nextOutStatus: USBTransferStatus = "ok";
  /**
   * Whether transfers from the device that end together are reported last first. The
   * specification runs them in parallel, and promises no order.
   */
  reportsInReverse = false;
  opened = false;

  readonly #peripheral: FakePeripheral;
  readonly #device: object;
  /** Null if the operating system has not configured the device. */
  #configuration: object | null;
  #pluggedIn = true;
  #claimed = false;
  /** Packets that the device holds back until the page asks for them. */
  #packets: number[][] = [];
  #transfers: Transfer[] = [];
  #stalled: Promise<void> | undefined;
  #isInStalled = false;

  constructor(peripheral: FakePeripheral) {
    this.#peripheral = peripheral;
    this.#configuration = createConfiguration(peripheral);
    this.#device = Object.defineProperties(this.#createMethods(), {
      opened: { get: () => this.opened },
      configuration: { get: () => this.#configuration },
    });
  }

  /** Replaces the browser's USB object until the test ends. */
  install(): this {
    const usb = {
      requestDevice: async (options: USBDeviceRequestOptions) => {
        this.pickers.push(options);
        // The diver takes a moment, even in a test.
        await Promise.resolve();
        this.onChoose();
        return this.#device;
      },
    };
    Object.defineProperty(navigator, "usb", { configurable: true, value: usb });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, "usb");
    });
    return this;
  }

  /** Makes the diver close the next device picker without choosing. */
  closeNextPicker(): void {
    this.onChoose = () => {
      this.onChoose = () => {};
      throw new DOMException("No device selected.", "NotFoundError");
    };
  }

  /** Makes the next attempt to open the device fail, as when a program uses it. */
  failNextConnection(): void {
    this.beforeOpen = () => {
      this.beforeOpen = () => {};
      throw new DOMException("Access denied.", "SecurityError");
    };
  }

  /** Makes the next operation wait until the returned function is called. */
  stallNextOperation(): () => void {
    let goOn = () => {};
    this.#stalled = new Promise((resolve) => (goOn = resolve));
    return goOn;
  }

  /** Makes the device look like one that is not configured yet. */
  removeConfiguration(): void {
    this.#configuration = null;
  }

  /** Replaces the endpoints of the device by other ones. */
  changeEndpoints(changes: Partial<FakePeripheral>): void {
    this.#configuration = createConfiguration({
      ...this.#peripheral,
      ...changes,
    });
  }

  /**
   * Sends data in as few packets as possible. If the last one is full, only an
   * empty packet tells that the data has ended, but not every device sends that.
   */
  send(data: Iterable<number>, { endWithEmptyPacket = false } = {}): void {
    const bytes = [...data];
    const { packetSize } = this.#peripheral;
    for (let i = 0; i < bytes.length; i += packetSize) {
      this.#packets.push(bytes.slice(i, i + packetSize));
    }
    if (endWithEmptyPacket) this.#packets.push([]);
    this.#deliver();
  }

  /** Makes every transfer from the device fail, as when its endpoint is halted. */
  stallInput(): void {
    this.#isInStalled = true;
    this.#deliver();
  }

  unplug(): void {
    this.#pluggedIn = false;
    this.opened = false;
    this.#claimed = false;
    this.#packets = [];
    this.#endTransfers(disconnected());
  }

  /** Plugs the same device in again, for which the page keeps its permission. */
  plugIn(): void {
    this.#pluggedIn = true;
  }

  #createMethods() {
    return {
      open: () =>
        this.#operation(() => {
          this.beforeOpen();
          this.opened = true;
          this.history.push("open");
        }),
      close: () =>
        this.#operation(() => {
          if (!this.opened) return;
          this.opened = false;
          this.#claimed = false;
          this.history.push("close");
          this.#endTransfers(
            new DOMException("The transfer was cancelled.", "AbortError"),
          );
        }),
      selectConfiguration: (value: number) =>
        this.#operation(() => {
          this.#assert(this.opened, "The device must be opened first.");
          this.#configuration = createConfiguration(this.#peripheral);
          this.history.push(`configuration ${value}`);
        }),
      claimInterface: (number: number) =>
        this.#operation(() => {
          this.#assert(this.opened, "The device must be opened first.");
          this.#assert(
            this.#configuration !== null,
            "The device must have a configuration selected.",
          );
          if (number !== this.#peripheral.interfaceNumber) {
            throw new DOMException(
              "The interface number provided is not supported by the device in its current configuration.",
              "NotFoundError",
            );
          }
          this.#claimed = true;
          this.history.push(`claim ${number}`);
        }),
      transferIn: (endpoint: number, length: number) =>
        new Promise<USBInTransferResult>((resolve, reject) => {
          this.#checkEndpoint(endpoint, this.#peripheral.endpointIn);
          this.#transfers.push({ length, received: [], resolve, reject });
          this.#deliver();
        }),
      transferOut: (endpoint: number, data: Uint8Array) => {
        const sent = data.slice();
        return this.#operation(() => {
          this.#checkEndpoint(endpoint, this.#peripheral.endpointOut);
          return this.#endOut(`write ${toHex(sent)}`, sent.length);
        });
      },
      controlTransferOut: (
        setup: USBControlTransferParameters,
        data: Uint8Array = new Uint8Array(),
      ) => {
        const sent = data.slice();
        return this.#operation(() => {
          this.#assert(this.opened, "The device must be opened first.");
          const { requestType, recipient, request, value, index } = setup;
          const result = this.#endOut(
            `control ${requestType} ${recipient} ${request} ${value} ${index} ${toHex(sent)}`.trimEnd(),
            sent.length,
          );
          if (result.status === "ok") {
            this.#peripheral.onControlRequest?.(setup);
          }
          return result;
        });
      },
    };
  }

  #endOut(entry: string, length: number): USBOutTransferResult {
    const status = this.nextOutStatus;
    this.nextOutStatus = "ok";
    this.history.push(entry);
    return { status, bytesWritten: status === "ok" ? length : 0 };
  }

  #checkEndpoint(endpoint: number, expected: number): void {
    if (!this.#pluggedIn) throw disconnected();
    this.#assert(this.opened, "The device must be opened first.");
    if (!this.#claimed || endpoint !== expected) {
      throw new DOMException(
        "The specified endpoint is not part of a claimed and selected alternate interface.",
        "NotFoundError",
      );
    }
  }

  #assert(condition: boolean, message: string): void {
    if (!condition) throw new DOMException(message, "InvalidStateError");
  }

  /** Fills the waiting transfers with the waiting packets, both in order. */
  #deliver(): void {
    const reports: (() => void)[] = [];
    this.#fillTransfers(reports);
    if (this.reportsInReverse) reports.reverse();
    for (const report of reports) report();
  }

  #fillTransfers(reports: (() => void)[]): void {
    while (this.#transfers.length > 0) {
      const transfer = this.#transfers[0]!;
      if (this.#isInStalled) {
        this.#transfers.shift();
        reports.push(() => transfer.resolve({ status: "stall" }));
        continue;
      }
      const packet = this.#packets.shift();
      if (!packet) return;
      transfer.received.push(...packet);
      const { length, received } = transfer;
      if (
        received.length < length &&
        packet.length === this.#peripheral.packetSize
      ) {
        continue;
      }
      this.#transfers.shift();
      // A view into a larger buffer, as the specification allows.
      const buffer = new Uint8Array(received.length + 2);
      buffer.set(received, 1);
      const data = new DataView(
        buffer.buffer,
        1,
        Math.min(received.length, length),
      );
      const status = received.length > length ? "babble" : "ok";
      reports.push(() => transfer.resolve({ status, data }));
    }
  }

  #endTransfers(error: DOMException): void {
    for (const { reject } of this.#transfers.splice(0)) reject(error);
  }

  async #operation<T>(action: () => T): Promise<T> {
    const stalled = this.#stalled;
    this.#stalled = undefined;
    await stalled;
    await new Promise((resolve) => setTimeout(resolve));
    if (!this.#pluggedIn) throw disconnected();
    return action();
  }
}

function createConfiguration(peripheral: FakePeripheral): object {
  const { interfaceNumber, endpointIn, endpointOut, packetSize } = peripheral;
  const endpoint = (endpointNumber: number, direction: USBDirection) => ({
    endpointNumber,
    direction,
    type: "bulk",
    packetSize,
  });
  return {
    configurationValue: 1,
    interfaces: [
      {
        interfaceNumber,
        alternate: {
          endpoints: [endpoint(endpointIn, "in"), endpoint(endpointOut, "out")],
        },
      },
    ],
  };
}

function disconnected(): DOMException {
  return new DOMException("The device was disconnected.", "NotFoundError");
}
