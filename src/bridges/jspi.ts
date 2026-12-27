import {
  assertBrowserSupport,
  checkStatus,
  DC_STATUS,
  listDescriptors,
  loadLibdivecomputer,
  readName,
  TRANSPORT_BITS,
} from "../libdivecomputer.js";
import type { Model } from "../models.js";
import { TransportError } from "../transport.js";
import type {
  LibdivecomputerModule,
  Pointer,
} from "../wasm/libdivecomputer.js";
import type { Bridge, DownloadRequest, RunDownload } from "./bridge.js";

/** The bit of dc_direction_t for received bytes. */
const DC_DIRECTION_INPUT = 1;

/**
 * Suspends the WebAssembly code while a transport works, using JavaScript
 * Promise Integration.
 */
export const jspiBridge: Bridge = {
  assertSupported: assertBrowserSupport,
  prepare,
};

async function prepare(model: Model): Promise<RunDownload> {
  // Set before libdivecomputer runs, and so before any import is called.
  let request!: DownloadRequest;
  /** The last failure behind each status, to explain the final one. */
  const failures = new Map<number, unknown>();

  /** Turns a transport's failure into a dc_status_t for libdivecomputer. */
  async function toStatus(action: () => Promise<number | void>) {
    try {
      return (await action()) ?? DC_STATUS.SUCCESS;
    } catch (error) {
      const status =
        error instanceof TransportError && error.reason === "timeout"
          ? DC_STATUS.TIMEOUT
          : DC_STATUS.IO;
      failures.set(status, error);
      return status;
    }
  }

  const lib = await loadLibdivecomputer({
    setTimeout(milliseconds) {
      request.transport.setTimeout(milliseconds);
      return DC_STATUS.SUCCESS;
    },
    read: (data, size, actualOut) =>
      toStatus(async () => {
        const bytes = await request.transport.read(size);
        // Cutting a packet short would lose data without anyone noticing.
        if (bytes.length > size) return DC_STATUS.PROTOCOL;
        lib.HEAPU8.set(bytes, data);
        lib.setValue(actualOut, bytes.length, "i32");
        return DC_STATUS.SUCCESS;
      }),
    write: (data, size) =>
      toStatus(() => request.transport.write(copyBytes(lib, data, size))),
    sleep: (milliseconds) =>
      toStatus(() => request.transport.sleep(milliseconds)),
    purge(direction) {
      if (direction & DC_DIRECTION_INPUT) request.transport.purgeInput();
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
  return async (downloadRequest) => {
    request = downloadRequest;
    const status = await lib._dcw_download(
      descriptor,
      TRANSPORT_BITS[request.transport.type],
    );
    checkStatus(status, failures.get(status));
  };
}

function copyBytes(lib: LibdivecomputerModule, data: Pointer, size: number) {
  return lib.HEAPU8.slice(data, data + size);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
