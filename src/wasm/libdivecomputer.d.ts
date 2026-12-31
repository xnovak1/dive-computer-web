import type { DiveTime } from "../parse.js";

/** Address in the WebAssembly memory. Zero is the null pointer. */
export type Pointer = number;

/**
 * The functions that wasm/download.c calls. A status is a dc_status_t. Only a build
 * that can suspend the WebAssembly code waits for a promise.
 */
export interface DownloadImports {
  /** Takes a dc_parity_t, a dc_stopbits_t and a dc_flowcontrol_t. */
  configure(
    baudRate: number,
    dataBits: number,
    parity: number,
    stopBits: number,
    flowControl: number,
  ): number | Promise<number>;
  /** Clears the signal if the value is 0, and sets it otherwise. */
  setBreak(value: number): number | Promise<number>;
  setDtr(value: number): number | Promise<number>;
  setRts(value: number): number | Promise<number>;
  poll(milliseconds: number): number | Promise<number>;
  setTimeout(milliseconds: number): number;
  read(
    data: Pointer,
    size: number,
    actualOut: Pointer,
  ): number | Promise<number>;
  write(data: Pointer, size: number): number | Promise<number>;
  controlWrite(request: Pointer, size: number): number | Promise<number>;
  sleep(milliseconds: number): number | Promise<number>;
  purge(direction: number): number | Promise<number>;
  onDive(data: Pointer, size: number, id: Pointer, idSize: number): void;
  onProgress(fraction: number): void;
  /**
   * Called with what the dive computer is. Unsigned numbers arrive as signed ones,
   * so 0xFFFFFFFF is -1. Writes the id of the dive to stop at, and returns its size,
   * or 0 to download every dive.
   */
  findDiveToStopAt(
    model: number,
    firmware: number,
    serial: number,
    idOut: Pointer,
    maxIdSize: number,
  ): number;
  isCancelled(): boolean;
}

/**
 * The functions that wasm/parse.c calls. Unsigned numbers arrive as signed ones,
 * so 0xFFFFFFFF is -1.
 */
export interface ParserImports {
  /** The time zone is in seconds east of UTC, or DC_TIMEZONE_NONE. */
  onStartTime(time: Omit<DiveTime, "utcOffset">, timezone: number): void;
  /** The type is a dc_field_type_t. */
  onValue(type: number, value: number): void;
  /** The usage is a dc_usage_t. */
  onGas(oxygen: number, helium: number, usage: number): void;
  onTank(
    gas: number,
    volume: number,
    workingPressure: number,
    startPressure: number,
    endPressure: number,
    usage: number,
  ): void;
  /** The type is a dc_sample_type_t. The tank only matters for a pressure. */
  onSample(type: number, value: number, tank: number): void;
}

/** The parts of libdivecomputer that scripts/build-wasm.mjs exports. */
export interface LibdivecomputerModule {
  _dc_descriptor_iterator_new(iteratorOut: Pointer, context: Pointer): number;
  _dc_iterator_next(iterator: Pointer, itemOut: Pointer): number;
  _dc_descriptor_get_vendor(descriptor: Pointer): Pointer;
  _dc_descriptor_get_product(descriptor: Pointer): Pointer;
  _dc_descriptor_get_transports(descriptor: Pointer): number;
  /** Returns a dc_family_t. */
  _dc_descriptor_get_type(descriptor: Pointer): number;
  /** Returns the number of the model, which is only unique within its family. */
  _dc_descriptor_get_model(descriptor: Pointer): number;
  /**
   * Returns whether a device can be the model, or 0. What the last address points to
   * depends on the transport, given as a dc_transport_t.
   */
  _dc_descriptor_filter(
    descriptor: Pointer,
    transport: number,
    device: Pointer,
  ): number;
  _dcw_libdivecomputer_commit(): Pointer;
  _dcw_parse(descriptor: Pointer, data: Pointer, size: number): number;
  _malloc(size: number): Pointer;
  _free(address: Pointer): void;

  /** Replaced whenever the memory grows, so it must not be kept. */
  HEAPU8: Uint8Array<ArrayBuffer>;
  UTF8ToString(string: Pointer): string;
  /**
   * Calls a function that can suspend. Only this returns a promise in every build
   * that suspends, because the exports themselves do not with Asyncify. A build
   * that cannot suspend returns the result itself.
   */
  ccall(
    name: "dcw_download",
    returnType: "number",
    argTypes: ["number", "number"],
    args: [descriptor: Pointer, transport: number],
    options: { async: true },
  ): number | Promise<number>;
  getValue(address: Pointer, type: "*"): Pointer;
  setValue(address: Pointer, value: number, type: "i32"): void;
  stackAlloc(bytes: number): Pointer;
}

export default function createLibdivecomputer(options?: {
  /** Only needed for downloading and parsing. */
  imports?: DownloadImports | ParserImports;
  /** Returns the URL of the .wasm file, which is next to the JavaScript by default. */
  locateFile?(): string;
}): Promise<LibdivecomputerModule>;
