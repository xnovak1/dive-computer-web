import {
  listDescriptors,
  loadLibdivecomputer,
  readName,
} from "./libdivecomputer.js";
import type { LibdivecomputerModule, Pointer } from "./wasm/libdivecomputer.js";

/**
 * A way of exchanging bytes with a dive computer: Bluetooth Low Energy, serial,
 * USB HID or USB.
 */
export type Transport = "ble" | "serial" | "usbhid" | "usb";

/** A specific vendor and product of dive computer. */
export interface Model {
  vendor: string;
  product: string;
  /**
   * The transports this model can use. Empty when the model only communicates
   * in a way that this library does not offer, such as infrared.
   */
  transports: Transport[];
}

/** The values of dc_transport_t for the transports this library offers. */
export const TRANSPORT_BITS: Readonly<Record<Transport, number>> = {
  ble: 1 << 5,
  serial: 1 << 0,
  usbhid: 1 << 2,
  usb: 1 << 1,
};

const TRANSPORTS = Object.keys(TRANSPORT_BITS) as Transport[];

/** Lists every model known to libdivecomputer, in libdivecomputer's order. */
export async function listModels(): Promise<Model[]> {
  const lib = await loadLibdivecomputer();
  return listDescriptors(lib).map((descriptor) => readModel(lib, descriptor));
}

function readModel(lib: LibdivecomputerModule, descriptor: Pointer): Model {
  const bits = lib._dc_descriptor_get_transports(descriptor);
  return {
    ...readName(lib, descriptor),
    transports: TRANSPORTS.filter((name) => bits & TRANSPORT_BITS[name]),
  };
}
