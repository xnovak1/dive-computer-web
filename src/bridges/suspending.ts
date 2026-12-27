import { prepareDetails } from "../dive-computer-details.js";
import { fromHex, toHex } from "../hex.js";
import {
  createDownloadError,
  DC_STATUS,
  findDescriptor,
  TRANSPORT_BITS,
  type LoadLibdivecomputer,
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

const FAILURE_STATUS: Readonly<Record<TransportError["reason"], number>> = {
  timeout: DC_STATUS.TIMEOUT,
  disconnected: DC_STATUS.IO,
  cancelled: DC_STATUS.CANCELLED,
};

/**
 * Creates a bridge from a build that suspends the WebAssembly code while a
 * transport works.
 */
export function createSuspendingBridge(build: Omit<Bridge, "prepare">): Bridge {
  return {
    ...build,
    prepare: (model) => prepare(build.loadLibdivecomputer, model),
  };
}

async function prepare(
  load: LoadLibdivecomputer,
  model: Model,
): Promise<RunDownload> {
  // Set before libdivecomputer runs, and so before any import is called.
  let request!: DownloadRequest;
  /**
   * The first failure behind each status, to explain the final one. After a lost
   * connection, the closing message fails too.
   */
  const failures = new Map<number, unknown>();

  /** Turns a transport's failure into a dc_status_t for libdivecomputer. */
  async function toStatus(action: () => Promise<number | void>) {
    try {
      return (await action()) ?? DC_STATUS.SUCCESS;
    } catch (error) {
      const status =
        error instanceof TransportError
          ? FAILURE_STATUS[error.reason]
          : DC_STATUS.IO;
      if (!failures.has(status)) failures.set(status, error);
      return status;
    }
  }

  const lib = await load({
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
    onProgress: (fraction) => request.onProgress(fraction),
    findDiveToStopAt(modelNumber, firmware, serialNumber, idOut, maxIdSize) {
      const details = readDetails(modelNumber, firmware, serialNumber);
      const id = fromHex(request.findDiveToStopAt(details) ?? "");
      if (id.length > maxIdSize) return 0;
      lib.HEAPU8.set(id, idOut);
      return id.length;
    },
    isCancelled: () => request.isCancelled(),
  });

  const descriptor = findDescriptor(lib, model);
  const readDetails = prepareDetails(lib, descriptor);
  return async (downloadRequest) => {
    request = downloadRequest;
    const status = await lib.ccall(
      "dcw_download",
      "number",
      ["number", "number"],
      [descriptor, TRANSPORT_BITS[request.transport.type]],
      { async: true },
    );
    if (status !== DC_STATUS.SUCCESS) {
      throw createDownloadError(status, failures.get(status));
    }
  };
}

function copyBytes(lib: LibdivecomputerModule, data: Pointer, size: number) {
  return lib.HEAPU8.slice(data, data + size);
}
