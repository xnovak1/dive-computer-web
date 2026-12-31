import { DiveComputerError } from "../errors.js";
import type { Model } from "../models.js";
import {
  TransportError,
  type ChosenDiveComputer,
  type OpenTransport,
} from "../transport.js";
import { PacketQueue } from "./packet-queue.js";
import { findUsbHidIds } from "./usbhid-ids.js";

/**
 * Lets the diver choose a dive computer in the browser's device picker. The model
 * must have known USB IDs, and the browser WebHID.
 */
export async function chooseUsbHid(model: Model): Promise<ChosenDiveComputer> {
  const [device] = await navigator.hid.requestDevice({
    filters: [...findUsbHidIds(model)!],
  });
  // Unlike the other device APIs, WebHID does not fail when the picker is closed.
  if (!device) {
    throw new DiveComputerError(
      "noDiveComputerChosen",
      "No dive computer was chosen",
    );
  }
  return {
    async connect() {
      const transport = new UsbHidTransport(device);
      await transport.open();
      return transport;
    },
  };
}

/**
 * libdivecomputer expects reports the way HIDAPI passes them: a report starts with
 * its number. If the device does not number its reports, a sent one starts with a
 * zero instead, and a received one with its data. WebHID always keeps the number
 * apart, and uses zero for none.
 */
class UsbHidTransport implements OpenTransport {
  readonly type = "usbhid";

  readonly #device: HIDDevice;
  readonly #reports = new PacketQueue();

  constructor(device: HIDDevice) {
    this.#device = device;
  }

  async open(): Promise<void> {
    // First, so that no report is missed.
    this.#device.addEventListener("inputreport", this.#onReport);
    navigator.hid.addEventListener("disconnect", this.#onDisconnect);
    try {
      await this.#device.open();
    } catch (error) {
      this.#removeListeners();
      throw error;
    }
  }

  setTimeout(milliseconds: number): void {
    this.#reports.setTimeout(milliseconds);
  }

  read(): Promise<Uint8Array> {
    return this.#reports.read();
  }

  cancelRead(): void {
    this.#reports.cancelRead();
  }

  async write(data: Uint8Array<ArrayBuffer>): Promise<void> {
    try {
      await this.#device.sendReport(data[0]!, data.subarray(1));
    } catch (error) {
      if (this.#reports.isConnected) throw error;
      throw new TransportError("disconnected", { cause: error });
    }
  }

  sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  purgeInput(): void {
    this.#reports.clear();
  }

  async close(): Promise<void> {
    this.#removeListeners();
    // Also possible after the device was unplugged.
    await this.#device.close();
  }

  readonly #onReport = ({ reportId, data }: HIDInputReportEvent): void => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.#reports.add(
      reportId === 0 ? bytes.slice() : Uint8Array.of(reportId, ...bytes),
    );
  };

  /** The device itself does not tell when it is unplugged. */
  readonly #onDisconnect = ({ device }: HIDConnectionEvent): void => {
    if (device === this.#device) this.#reports.disconnect();
  };

  #removeListeners(): void {
    this.#device.removeEventListener("inputreport", this.#onReport);
    navigator.hid.removeEventListener("disconnect", this.#onDisconnect);
  }
}
