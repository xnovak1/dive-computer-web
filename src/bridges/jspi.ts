import {
  assertBrowserSupport,
  checkStatus,
  DC_STATUS,
  listDescriptors,
  loadLibdivecomputer,
  readName,
} from "../libdivecomputer.js";
import { TRANSPORT_BITS } from "../models.js";
import { TransportError } from "../transport.js";
import type {
  LibdivecomputerModule,
  Pointer,
} from "../wasm/libdivecomputer.js";
import type { Bridge, DownloadRequest } from "./bridge.js";

/** The bit of dc_direction_t for received bytes. */
const DC_DIRECTION_INPUT = 1;

/**
 * Suspends the WebAssembly code while a transport works, using JavaScript
 * Promise Integration.
 */
export const jspiBridge: Bridge = {
  assertSupported: assertBrowserSupport,
  download,
};

async function download(request: DownloadRequest): Promise<void> {
  const { model, transport } = request;
  let failure: unknown;

  /** Turns a transport's failure into a dc_status_t for libdivecomputer. */
  async function toStatus(action: () => Promise<number | void>) {
    try {
      return (await action()) ?? DC_STATUS.SUCCESS;
    } catch (error) {
      failure = error;
      return error instanceof TransportError && error.reason === "timeout"
        ? DC_STATUS.TIMEOUT
        : DC_STATUS.IO;
    }
  }

  const lib = await loadLibdivecomputer({
    setTimeout(milliseconds) {
      transport.setTimeout(milliseconds);
      return DC_STATUS.SUCCESS;
    },
    read: (data, size, actualOut) =>
      toStatus(async () => {
        const bytes = await transport.read(size);
        // Cutting a packet short would lose data without anyone noticing.
        if (bytes.length > size) return DC_STATUS.PROTOCOL;
        lib.HEAPU8.set(bytes, data);
        lib.setValue(actualOut, bytes.length, "i32");
        return DC_STATUS.SUCCESS;
      }),
    write: (data, size) =>
      toStatus(() => transport.write(copyBytes(lib, data, size))),
    sleep: (milliseconds) => toStatus(() => transport.sleep(milliseconds)),
    purge(direction) {
      if (direction & DC_DIRECTION_INPUT) transport.purgeInput();
      return DC_STATUS.SUCCESS;
    },
    onDive: (data, size, id, idSize) =>
      request.onDive({
        id: toHex(copyBytes(lib, id, idSize)),
        rawData: copyBytes(lib, data, size),
      }),
    isCancelled: () => request.isCancelled(),
  });

  const descriptor = listDescriptors(lib).find((candidate) => {
    const { vendor, product } = readName(lib, candidate);
    return vendor === model.vendor && product === model.product;
  });
  if (descriptor === undefined) {
    throw new Error(`Unknown model: ${model.vendor} ${model.product}`);
  }
  const status = await lib._dcw_download(
    descriptor,
    TRANSPORT_BITS[transport.type],
  );
  checkStatus(status, failure);
}

function copyBytes(lib: LibdivecomputerModule, data: Pointer, size: number) {
  return lib.HEAPU8.slice(data, data + size);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
