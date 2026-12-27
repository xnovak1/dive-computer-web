/** Address in the WebAssembly memory. Zero is the null pointer. */
export type Pointer = number;

/** The functions that wasm/download.c calls. A status is a dc_status_t. */
export interface LibdivecomputerImports {
  setTimeout(milliseconds: number): number;
  read(data: Pointer, size: number, actualOut: Pointer): Promise<number>;
  write(data: Pointer, size: number): Promise<number>;
  sleep(milliseconds: number): Promise<number>;
  purge(direction: number): number;
  onDive(data: Pointer, size: number, id: Pointer, idSize: number): void;
  isCancelled(): boolean;
}

/** The parts of libdivecomputer that scripts/build-wasm.mjs exports. */
export interface LibdivecomputerModule {
  _dc_descriptor_iterator_new(iteratorOut: Pointer, context: Pointer): number;
  _dc_iterator_next(iterator: Pointer, itemOut: Pointer): number;
  _dc_descriptor_get_vendor(descriptor: Pointer): Pointer;
  _dc_descriptor_get_product(descriptor: Pointer): Pointer;
  _dc_descriptor_get_transports(descriptor: Pointer): number;
  _dcw_download(descriptor: Pointer, transport: number): Promise<number>;
  _dcw_libdivecomputer_commit(): Pointer;

  /** Replaced whenever the memory grows, so it must not be kept. */
  HEAPU8: Uint8Array<ArrayBuffer>;
  UTF8ToString(string: Pointer): string;
  getValue(address: Pointer, type: "*"): Pointer;
  setValue(address: Pointer, value: number, type: "i32"): void;
  stackAlloc(bytes: number): Pointer;
}

export default function createLibdivecomputer(options?: {
  /** Only needed for downloads. */
  imports?: LibdivecomputerImports;
}): Promise<LibdivecomputerModule>;
