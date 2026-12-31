import type { Model } from "../models.js";

/** The numbers that tell a USB device apart before connecting to it. */
export interface UsbId {
  vendorId: number;
  productId: number;
}

/**
 * The USB HID devices by vendor, as in libdivecomputer's descriptor.c. The browser
 * needs them at once, before there is time to load libdivecomputer. A test fails if
 * they differ from libdivecomputer's.
 */
const USB_IDS: Readonly<Record<string, readonly UsbId[]>> = {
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

/**
 * Returns the USB devices that the model can be, or undefined if it cannot be
 * reached over USB HID. They include similar models of the vendor, because
 * libdivecomputer does not tell which of them is which.
 */
export function findUsbHidIds(model: Model): readonly UsbId[] | undefined {
  return model.transports.includes("usbhid")
    ? USB_IDS[model.vendor]
    : undefined;
}
