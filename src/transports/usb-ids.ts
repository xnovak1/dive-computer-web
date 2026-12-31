import type { Model } from "../models.js";
import type { UsbId } from "./usbhid-ids.js";

/**
 * The USB devices by vendor, as in libdivecomputer's descriptor.c, for the same
 * reason as the USB HID devices, and with the same test.
 */
const USB_IDS: Readonly<Record<string, readonly UsbId[]>> = {
  "Atomic Aquatics": [{ vendorId: 0x0471, productId: 0x0888 }], // Cobalt, Cobalt 2
};

/** Returns the USB devices that the model can be, or undefined if it cannot be reached over USB. */
export function findUsbIds(model: Model): readonly UsbId[] | undefined {
  return model.transports.includes("usb") ? USB_IDS[model.vendor] : undefined;
}
