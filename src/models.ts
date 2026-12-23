import createLibdivecomputer, {
  type LibdivecomputerModule,
  type Pointer,
} from "./wasm/libdivecomputer.js";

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

const POINTER_SIZE = 4;
const NULL_POINTER = 0;

/** The values of dc_status_t that are not errors. */
const DC_STATUS_SUCCESS = 0;
const DC_STATUS_DONE = 1;

/** The bits of dc_transport_t for the transports this library offers. */
const TRANSPORT_BITS: readonly (readonly [Transport, number])[] = [
  ["ble", 1 << 5],
  ["serial", 1 << 0],
  ["usbhid", 1 << 2],
  ["usb", 1 << 1],
];

/** Lists every model known to libdivecomputer, in libdivecomputer's order. */
export async function listModels(): Promise<Model[]> {
  // Nothing is freed, because this instance and its memory are only used here.
  const lib = await createLibdivecomputer();
  const out = lib.stackAlloc(POINTER_SIZE);
  checkStatus(lib._dc_descriptor_iterator_new(out, NULL_POINTER));
  const iterator = lib.getValue(out, "*");

  const models: Model[] = [];
  for (;;) {
    const status = lib._dc_iterator_next(iterator, out);
    if (status === DC_STATUS_DONE) return models;
    checkStatus(status);
    models.push(readModel(lib, lib.getValue(out, "*")));
  }
}

function readModel(lib: LibdivecomputerModule, descriptor: Pointer): Model {
  const transportBits = lib._dc_descriptor_get_transports(descriptor);
  return {
    vendor: lib.UTF8ToString(lib._dc_descriptor_get_vendor(descriptor)),
    product: lib.UTF8ToString(lib._dc_descriptor_get_product(descriptor)),
    transports: TRANSPORT_BITS.filter(([, bit]) => transportBits & bit).map(
      ([transport]) => transport,
    ),
  };
}

function checkStatus(status: number): void {
  if (status !== DC_STATUS_SUCCESS) {
    throw new Error(`libdivecomputer failed with status ${status}`);
  }
}
