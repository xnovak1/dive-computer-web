import {
  prepareDetails,
  type DiveComputerDetails,
} from "../dive-computer-details.js";
import { fromHex, toHex } from "../hex.js";
import {
  createDownloadError,
  DC_STATUS,
  findDescriptor,
  TRANSPORT_BITS,
  type LoadLibdivecomputer,
} from "../libdivecomputer.js";
import { DiveComputerError } from "../errors.js";
import type { Model, Transport } from "../models.js";
import {
  TransportError,
  type SerialSettings,
  type SerialSignals,
} from "../transport.js";
import type {
  LibdivecomputerModule,
  Pointer,
} from "../wasm/libdivecomputer.js";
import type { DownloadRequest } from "./bridge.js";

/** The bit of dc_direction_t for received bytes. */
const DC_DIRECTION_INPUT = 1;

/** What the values of dc_parity_t stand for, as far as Web Serial has them. */
const PARITIES = ["none", "odd", "even"] as const;
/** What the values of dc_stopbits_t stand for. Web Serial has no 1.5 stop bits. */
const STOP_BITS = [1, undefined, 2] as const;
/** What the values of dc_flowcontrol_t stand for, as far as Web Serial has them. */
const FLOW_CONTROLS = ["none", "hardware"] as const;

const FAILURE_STATUS: Readonly<Record<TransportError["reason"], number>> = {
  timeout: DC_STATUS.TIMEOUT,
  disconnected: DC_STATUS.IO,
  cancelled: DC_STATUS.CANCELLED,
};

/** A dc_status_t. Only a build that can suspend waits for a promise. */
type Status = number | Promise<number>;

/**
 * What libdivecomputer calls during a download, without any addresses in the
 * WebAssembly memory. So the calls can also be answered in another thread.
 */
export interface DownloadCalls extends Pick<
  DownloadRequest,
  "onDive" | "onProgress" | "isCancelled"
> {
  /** Does nothing if the transport is not a serial line. */
  configure(settings: SerialSettings): Status;
  /** Does nothing if the transport is not a serial line. */
  setSignals(signals: SerialSignals): Status;
  poll(milliseconds: number): Status;
  setTimeout(milliseconds: number): void;
  /**
   * Hands over at most `size` bytes before it returns a success, or a failure
   * after some bytes had already arrived.
   */
  read(size: number, onBytes: (bytes: Uint8Array) => void): Status;
  write(data: Uint8Array<ArrayBuffer>): Status;
  /** Takes a USB setup packet, with any data after it. */
  controlWrite(request: Uint8Array<ArrayBuffer>): Status;
  sleep(milliseconds: number): Status;
  /** Takes a dc_direction_t. */
  purge(direction: number): Status;
  /** Returns the id of the dive, or no bytes to download every dive. */
  findDiveToStopAt(details: DiveComputerDetails, maxIdSize: number): Uint8Array;
}

/** Runs dcw_download, and returns its status. */
export type StartDownload = (
  calls: DownloadCalls,
  transport: Transport,
) => Promise<number>;

/** Loads a build of libdivecomputer for one download from the model. */
export async function loadForDownload(
  load: LoadLibdivecomputer,
  model: Model,
): Promise<StartDownload> {
  // Set before libdivecomputer runs, and so before any import is called.
  let calls!: DownloadCalls;

  const lib = await load({
    configure(baudRate, dataBits, parity, stopBits, flowControl) {
      const settings = readSettings(
        baudRate,
        dataBits,
        parity,
        stopBits,
        flowControl,
      );
      return settings ? calls.configure(settings) : DC_STATUS.UNSUPPORTED;
    },
    setBreak: (value) => calls.setSignals({ break: value !== 0 }),
    setDtr: (value) => calls.setSignals({ dataTerminalReady: value !== 0 }),
    setRts: (value) => calls.setSignals({ requestToSend: value !== 0 }),
    poll: (milliseconds) => calls.poll(milliseconds),
    setTimeout(milliseconds) {
      calls.setTimeout(milliseconds);
      return DC_STATUS.SUCCESS;
    },
    read: (data, size, actualOut) =>
      calls.read(size, (bytes) => {
        lib.HEAPU8.set(bytes, data);
        lib.setValue(actualOut, bytes.length, "i32");
      }),
    write: (data, size) => calls.write(copyBytes(lib, data, size)),
    controlWrite: (request, size) =>
      calls.controlWrite(copyBytes(lib, request, size)),
    sleep: (milliseconds) => calls.sleep(milliseconds),
    purge: (direction) => calls.purge(direction),
    onDive: (data, size, id, idSize) =>
      calls.onDive({
        id: toHex(copyBytes(lib, id, idSize)),
        rawData: copyBytes(lib, data, size),
      }),
    onProgress: (fraction) => calls.onProgress(fraction),
    findDiveToStopAt(modelNumber, firmware, serialNumber, idOut, maxIdSize) {
      const details = readDetails(modelNumber, firmware, serialNumber);
      const id = calls.findDiveToStopAt(details, maxIdSize);
      lib.HEAPU8.set(id, idOut);
      return id.length;
    },
    isCancelled: () => calls.isCancelled(),
  });

  const descriptor = findDescriptor(lib, model);
  const readDetails = prepareDetails(lib, descriptor);
  return async (downloadCalls, transport) => {
    calls = downloadCalls;
    return lib.ccall(
      "dcw_download",
      "number",
      ["number", "number"],
      [descriptor, TRANSPORT_BITS[transport]],
      { async: true },
    );
  };
}

/** Returns undefined for settings that Web Serial does not have. No driver uses any. */
function readSettings(
  baudRate: number,
  dataBits: number,
  parityValue: number,
  stopBitsValue: number,
  flowControlValue: number,
): SerialSettings | undefined {
  const parity = PARITIES[parityValue];
  const stopBits = STOP_BITS[stopBitsValue];
  const flowControl = FLOW_CONTROLS[flowControlValue];
  if (
    (dataBits !== 7 && dataBits !== 8) ||
    !parity ||
    !stopBits ||
    !flowControl
  )
    return undefined;
  return { baudRate, dataBits, parity, stopBits, flowControl };
}

function copyBytes(lib: LibdivecomputerModule, data: Pointer, size: number) {
  return lib.HEAPU8.slice(data, data + size);
}

/** Creates what answers the calls of one download, from its transport and callbacks. */
export function createCallAnswers(request: DownloadRequest) {
  const { transport } = request;
  const { serial } = transport;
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

  const calls: DownloadCalls = {
    configure: (settings) =>
      serial ? toStatus(() => serial.configure(settings)) : DC_STATUS.SUCCESS,
    setSignals: (signals) =>
      serial ? toStatus(() => serial.setSignals(signals)) : DC_STATUS.SUCCESS,
    poll: (milliseconds) =>
      serial
        ? toStatus(() => serial.poll(milliseconds))
        : DC_STATUS.UNSUPPORTED,
    setTimeout: (milliseconds) => transport.setTimeout(milliseconds),
    read: (size, onBytes) =>
      toStatus(async () => {
        const bytes = await transport.read(size).catch((error: unknown) => {
          // Some drivers accept a timeout as the end of the data.
          if (error instanceof TransportError) onBytes(error.received);
          throw error;
        });
        // Cutting a packet short would lose data without anyone noticing.
        if (bytes.length > size) return DC_STATUS.PROTOCOL;
        onBytes(bytes);
        return DC_STATUS.SUCCESS;
      }),
    write: (data) => toStatus(() => transport.write(data)),
    // Every USB transport has it, and only the drivers for USB call this.
    controlWrite: (request) => toStatus(() => transport.controlWrite!(request)),
    sleep: (milliseconds) => toStatus(() => transport.sleep(milliseconds)),
    // Nothing ever waits to be sent, because a write only ends when it has been.
    purge: (direction) =>
      direction & DC_DIRECTION_INPUT
        ? toStatus(async () => transport.purgeInput())
        : DC_STATUS.SUCCESS,
    onDive: (dive) => request.onDive(dive),
    onProgress: (fraction) => request.onProgress(fraction),
    findDiveToStopAt(details, maxIdSize) {
      const id = fromHex(request.findDiveToStopAt(details) ?? "");
      return id.length > maxIdSize ? new Uint8Array() : id;
    },
    isCancelled: () => request.isCancelled(),
  };

  return {
    calls,
    /** Throws the error for the final status of the download, unless it is a success. */
    checkStatus: (status: number): void => {
      if (status === DC_STATUS.SUCCESS) return;
      const failure = failures.get(status);
      // A serial port is only opened when libdivecomputer sets it up.
      if (failure instanceof DiveComputerError) throw failure;
      throw createDownloadError(status, failure);
    },
  };
}
