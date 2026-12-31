import { onTestFinished } from "vitest";

/** A USB HID dive computer, seen from the cable. */
export interface FakeHidPeripheral {
  vendorId: number;
  productId: number;
  /** Called for every report the page sends. The number is 0 if it has none. */
  onReport?(reportId: number, data: Uint8Array): void;
}

/**
 * Stands in for the browser's HID objects, following the WebHID specification and
 * Chromium: the number of a report is kept apart from its data, a closed picker
 * returns no devices, and only `navigator.hid` tells that a device was unplugged.
 */
export class FakeHid {
  /** The options of every device picker the page has opened. */
  readonly pickers: HIDDeviceRequestOptions[] = [];
  /** Everything that happened on the cable, in order. */
  readonly history: string[] = [];
  opened = false;
  /** Called when the device is open, before the page knows. */
  onOpen = () => {};

  readonly #hid = new EventTarget();
  readonly #device = new EventTarget();
  readonly #peripheral: FakeHidPeripheral;
  #pluggedIn = true;
  #closeNextPicker = false;
  #failNextOpen = false;
  #stalled: Promise<void> | undefined;

  constructor(peripheral: FakeHidPeripheral) {
    this.#peripheral = peripheral;
    Object.assign(this.#hid, {
      requestDevice: async (options: HIDDeviceRequestOptions) => {
        this.pickers.push(options);
        // The diver takes a moment, even in a test.
        await Promise.resolve();
        const isClosed = this.#closeNextPicker;
        this.#closeNextPicker = false;
        return !isClosed && this.#matches(options) ? [this.#device] : [];
      },
    });
    Object.defineProperty(this.#device, "opened", { get: () => this.opened });
    Object.assign(this.#device, {
      vendorId: peripheral.vendorId,
      productId: peripheral.productId,
      open: async () => {
        await nextTask();
        await this.#stalled;
        const isFailing = this.#failNextOpen || !this.#pluggedIn;
        this.#failNextOpen = false;
        if (isFailing) throw notAllowedError("Failed to open the device.");
        if (this.opened) throw invalidStateError("The device is already open.");
        this.opened = true;
        this.history.push("open");
        this.onOpen();
      },
      close: async () => {
        await nextTask();
        if (this.opened) this.history.push("close");
        this.opened = false;
      },
      sendReport: async (reportId: number, data: Uint8Array) => {
        if (!this.opened) {
          throw invalidStateError("The device must be opened first.");
        }
        const copy = data.slice();
        await nextTask();
        if (!this.#pluggedIn)
          throw notAllowedError("Failed to write the report.");
        this.history.push(`report ${reportId}: ${toHex(copy)}`);
        peripheral.onReport?.(reportId, copy);
      },
    });
  }

  /** Replaces the browser's HID object until the test ends. */
  install(): this {
    Object.defineProperty(navigator, "hid", {
      configurable: true,
      value: this.#hid,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, "hid");
    });
    return this;
  }

  /** Makes the diver close the next device picker without choosing. */
  closeNextPicker(): void {
    this.#closeNextPicker = true;
  }

  /** Makes the next attempt to open the device fail, as without permission to use it. */
  failNextOpen(): void {
    this.#failNextOpen = true;
  }

  /** Makes opening the device hang until the returned function is called. */
  stallOpen(): () => void {
    let goOn = () => {};
    this.#stalled = new Promise((resolve) => (goOn = resolve));
    return goOn;
  }

  /** Delivers one report to the page. The number is 0 if it has none. */
  send(reportId: number, data: Uint8Array): void {
    if (!this.opened) return;
    // A view into a larger buffer, as the specification allows.
    const buffer = new Uint8Array(data.length + 2);
    buffer.set(data, 1);
    const view = new DataView(buffer.buffer, 1, data.length);
    this.#device.dispatchEvent(
      Object.assign(new Event("inputreport"), {
        device: this.#device,
        reportId,
        data: view,
      }),
    );
  }

  /** Pulls out the cable. */
  unplug(): void {
    this.#pluggedIn = false;
    this.opened = false;
    this.history.push("unplug");
    this.#hid.dispatchEvent(disconnectEvent(this.#device));
  }

  plugIn(): void {
    this.#pluggedIn = true;
  }

  /** Pulls out another HID device that the page may use. */
  unplugOther(): void {
    this.#hid.dispatchEvent(disconnectEvent(new EventTarget()));
  }

  #matches({ filters }: HIDDeviceRequestOptions): boolean {
    const { vendorId, productId } = this.#peripheral;
    return filters.some(
      (filter) =>
        filter.vendorId === vendorId && filter.productId === productId,
    );
  }
}

function disconnectEvent(device: EventTarget): Event {
  return Object.assign(new Event("disconnect"), { device });
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

function notAllowedError(message: string): DOMException {
  return new DOMException(message, "NotAllowedError");
}

function invalidStateError(message: string): DOMException {
  return new DOMException(message, "InvalidStateError");
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
