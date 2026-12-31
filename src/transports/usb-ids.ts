import type { Model } from "../models.js";

/** The numbers that tell a USB device apart before connecting to it. */
export interface UsbId {
  vendorId: number;
  productId: number;
}

type UsbIdsByVendor = Readonly<Record<string, readonly UsbId[]>>;

/**
 * The USB HID devices by vendor, as in libdivecomputer's descriptor.c. The browser
 * needs them at once, before there is time to load libdivecomputer. A test fails if
 * they differ from libdivecomputer's.
 */
const USB_HID_IDS: UsbIdsByVendor = {
  Suunto: [
    { vendorId: 0x1493, productId: 0x0030 }, // EON Steel
    { vendorId: 0x1493, productId: 0x0033 }, // EON Core
    { vendorId: 0x1493, productId: 0x0035 }, // D5
    { vendorId: 0x1493, productId: 0x0036 }, // EON Steel Black
  ],
  Scubapro: [
    { vendorId: 0x2e6c, productId: 0x3201 }, // G2, G2 TEK
    { vendorId: 0x2e6c, productId: 0x3211 }, // G2 Console
    { vendorId: 0x2e6c, productId: 0x4201 }, // G2 HUD
    { vendorId: 0xc251, productId: 0x2006 }, // Aladin Square
  ],
};

/** The other USB devices, for the same reason and with the same test. */
const USB_IDS: UsbIdsByVendor = {
  "Atomic Aquatics": [{ vendorId: 0x0471, productId: 0x0888 }], // Cobalt, Cobalt 2
};

/**
 * Returns the USB HID devices that a model with this transport can be, or undefined if
 * they are not known. They include similar models of the vendor, because libdivecomputer
 * does not tell which of them is which.
 */
export function findUsbHidIds({ vendor }: Model): readonly UsbId[] | undefined {
  return USB_HID_IDS[vendor];
}

/**
 * Returns the USB devices that a model with this transport can be, or undefined if they
 * are not known.
 */
export function findUsbIds({ vendor }: Model): readonly UsbId[] | undefined {
  return USB_IDS[vendor];
}
