/** Address in the WebAssembly memory. Zero is the null pointer. */
export type Pointer = number;

/** The parts of libdivecomputer that scripts/build-wasm.mjs exports. */
export interface LibdivecomputerModule {
  _dc_descriptor_iterator_new(iteratorOut: Pointer, context: Pointer): number;
  _dc_iterator_next(iterator: Pointer, itemOut: Pointer): number;
  _dc_descriptor_get_vendor(descriptor: Pointer): Pointer;
  _dc_descriptor_get_product(descriptor: Pointer): Pointer;
  _dc_descriptor_get_transports(descriptor: Pointer): number;

  UTF8ToString(string: Pointer): string;
  getValue(address: Pointer, type: "*"): Pointer;
  stackAlloc(bytes: number): Pointer;
}

export default function createLibdivecomputer(): Promise<LibdivecomputerModule>;
