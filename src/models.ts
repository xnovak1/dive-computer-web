import {
  listDescriptors,
  loadLibdivecomputer,
  readName,
  TRANSPORT_BITS,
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

const TRANSPORTS = Object.keys(TRANSPORT_BITS) as Transport[];

/** Lists every model known to libdivecomputer, in libdivecomputer's order. */
export async function listModels(): Promise<Model[]> {
  const lib = await loadLibdivecomputer();
  return listDescriptors(lib).map((descriptor) => readModel(lib, descriptor));
}

export function readModel(
  lib: LibdivecomputerModule,
  descriptor: Pointer,
): Model {
  const bits = lib._dc_descriptor_get_transports(descriptor);
  return {
    ...readName(lib, descriptor),
    transports: TRANSPORTS.filter((name) => bits & TRANSPORT_BITS[name]),
  };
}
