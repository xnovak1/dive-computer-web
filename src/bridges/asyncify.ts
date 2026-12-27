import type { LoadLibdivecomputer } from "../libdivecomputer.js";
import createLibdivecomputer from "../wasm/libdivecomputer-asyncify.js";
import type { Bridge } from "./bridge.js";
import { prepareSuspending } from "./suspending.js";

const loadAsyncifyBuild: LoadLibdivecomputer = (imports) =>
  createLibdivecomputer(imports && { imports });

/**
 * Suspends the WebAssembly code with Asyncify, which rewrites it so that it can
 * leave its functions and return to the same place later. It is only there to be
 * compared with the other bridges (ADR 0001).
 */
export const asyncifyBridge: Bridge = {
  // Works in every browser that has WebAssembly.
  assertSupported() {},
  loadLibdivecomputer: loadAsyncifyBuild,
  prepare: (model) => prepareSuspending(loadAsyncifyBuild, model),
};
