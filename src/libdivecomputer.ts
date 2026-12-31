import { DiveComputerError } from "./errors.js";
import type { Model, Transport } from "./models.js";
import createLibdivecomputer, {
  type DownloadImports,
  type LibdivecomputerModule,
  type ParserImports,
  type Pointer,
} from "./wasm/libdivecomputer.js";

const POINTER_SIZE = 4;
const NULL_POINTER = 0;

/** The values of dc_status_t that this library uses. */
export const DC_STATUS = {
  SUCCESS: 0,
  DONE: 1,
  UNSUPPORTED: -1,
  NODEVICE: -4,
  IO: -6,
  TIMEOUT: -7,
  PROTOCOL: -8,
  DATAFORMAT: -9,
  CANCELLED: -10,
} as const;

/** The values of dc_transport_t for the transports this library offers. */
export const TRANSPORT_BITS: Readonly<Record<Transport, number>> = {
  ble: 1 << 5,
  serial: 1 << 0,
  usbhid: 1 << 2,
  usb: 1 << 1,
};

const STATUS_NAMES: Readonly<Record<number, string>> = {
  [DC_STATUS.UNSUPPORTED]: "unsupported operation",
  [-2]: "invalid arguments",
  [-3]: "out of memory",
  [DC_STATUS.NODEVICE]: "no device found",
  [-5]: "access denied",
  [DC_STATUS.IO]: "input/output error",
  [DC_STATUS.TIMEOUT]: "timeout",
  [DC_STATUS.PROTOCOL]: "protocol error",
  [DC_STATUS.DATAFORMAT]: "unreadable data",
  [DC_STATUS.CANCELLED]: "cancelled",
};

/** Throws a clear error if this browser cannot run the build in the package. */
export function assertBrowserSupport(): void {
  // Everything in it needs JSPI, not only downloads.
  if (!("Suspending" in WebAssembly)) {
    throw new DiveComputerError(
      "unsupportedBrowser",
      "This browser does not support WebAssembly JavaScript Promise Integration (JSPI)",
    );
  }
}

/** Loads a new instance of a WebAssembly build of libdivecomputer. */
export type LoadLibdivecomputer = (
  imports?: DownloadImports | ParserImports,
) => Promise<LibdivecomputerModule>;

let wasmUrl: string | undefined;

/**
 * Sets where to load `libdivecomputer.wasm` from, if it is not next to the
 * JavaScript of the application. Call it once, before any other function of this
 * library. A relative URL is relative to the page, or to its `<base href>`.
 *
 * The file has to come from the same version of this package.
 */
export function setWasmUrl(url: string | URL): void {
  wasmUrl = String(url);
}

/** Loads the build that is part of the package. */
export const loadLibdivecomputer: LoadLibdivecomputer = async (imports) => {
  assertBrowserSupport();
  const url = wasmUrl;
  return createLibdivecomputer({
    ...(imports && { imports }),
    ...(url !== undefined && { locateFile: () => url }),
  });
};

/** Returns the libdivecomputer commit that the WebAssembly file was built from. */
export async function readLibdivecomputerCommit(): Promise<string> {
  const lib = await loadLibdivecomputer();
  return lib.UTF8ToString(lib._dcw_libdivecomputer_commit());
}

/** Lists the dc_descriptor_t of every model. They are never freed. */
export function listDescriptors(lib: LibdivecomputerModule): Pointer[] {
  // The iterator is not freed either, because every instance is short-lived.
  const out = lib.stackAlloc(POINTER_SIZE);
  checkStatus(lib._dc_descriptor_iterator_new(out, NULL_POINTER));
  const iterator = lib.getValue(out, "*");

  const descriptors: Pointer[] = [];
  for (;;) {
    const status = lib._dc_iterator_next(iterator, out);
    if (status === DC_STATUS.DONE) return descriptors;
    checkStatus(status);
    descriptors.push(lib.getValue(out, "*"));
  }
}

/** Returns the dc_descriptor_t of a model, or throws if there is none. */
export function findDescriptor(
  lib: LibdivecomputerModule,
  model: Model,
): Pointer {
  const descriptor = listDescriptors(lib).find((candidate) => {
    const { vendor, product } = readName(lib, candidate);
    return vendor === model.vendor && product === model.product;
  });
  if (descriptor === undefined) {
    throw new Error(`Unknown model: ${model.vendor} ${model.product}`);
  }
  return descriptor;
}

export function readName(lib: LibdivecomputerModule, descriptor: Pointer) {
  return {
    vendor: lib.UTF8ToString(lib._dc_descriptor_get_vendor(descriptor)),
    product: lib.UTF8ToString(lib._dc_descriptor_get_product(descriptor)),
  };
}

/** Throws if the status is an error. */
function checkStatus(status: number): void {
  if (status !== DC_STATUS.SUCCESS) {
    throw new Error(`libdivecomputer failed (${describeStatus(status)})`);
  }
}

/**
 * Returns the error for the status that a download failed with. The cause is what
 * led to it, if known.
 */
export function createDownloadError(status: number, cause?: unknown): Error {
  const detail = describeStatus(status);
  const options = cause === undefined ? undefined : { cause };
  switch (status) {
    // Only libdivecomputer's own transports use this status, which are left out. Here it
    // tells that the serial port could not be opened.
    case DC_STATUS.NODEVICE:
      return new DiveComputerError(
        "connectionFailed",
        "Could not open the serial port. Another program may be using it",
        options,
      );
    case DC_STATUS.IO:
      return new DiveComputerError(
        "connectionLost",
        `The connection to the dive computer was lost. If it uses Bluetooth, that may have to be restarted on it (${detail})`,
        options,
      );
    case DC_STATUS.TIMEOUT:
      return new DiveComputerError(
        "timeout",
        `The dive computer did not answer in time (${detail})`,
        options,
      );
    case DC_STATUS.DATAFORMAT:
      return new DiveComputerError(
        "unreadableData",
        `The dive computer sent unreadable data (${detail})`,
        options,
      );
    // The application gets the reason of its signal instead.
    case DC_STATUS.CANCELLED:
      return new DOMException("The download was cancelled", "AbortError");
    // Drivers use every other status, too, when the dive computer refuses a
    // request or answers something else than they expect.
    default:
      return new DiveComputerError(
        "protocolError",
        `The dive computer did not answer as expected (${detail})`,
        options,
      );
  }
}

export function describeStatus(status: number): string {
  const name = STATUS_NAMES[status] ?? "unknown error";
  return `libdivecomputer status ${status}, ${name}`;
}
