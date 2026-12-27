import createLibdivecomputer from "../wasm/libdivecomputer-asyncify.js";
import { createSuspendingBridge } from "./suspending.js";

/**
 * Suspends the WebAssembly code with Asyncify, which rewrites it so that it can
 * leave its functions and return to the same place later. It is only there to be
 * compared with the other bridges (ADR 0001).
 */
export const asyncifyBridge = createSuspendingBridge({
  // Asyncify only needs WebAssembly, and no newer feature of the browser.
  assertSupported() {},
  loadLibdivecomputer: async (imports) =>
    createLibdivecomputer(imports && { imports }),
});
