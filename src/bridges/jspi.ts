import {
  assertBrowserSupport,
  loadLibdivecomputer,
} from "../libdivecomputer.js";
import type { Bridge } from "./bridge.js";
import { prepareSuspending } from "./suspending.js";

/**
 * Suspends the WebAssembly code with JavaScript Promise Integration, a feature of
 * the browser.
 */
export const jspiBridge: Bridge = {
  assertSupported: assertBrowserSupport,
  loadLibdivecomputer,
  prepare: (model) => prepareSuspending(loadLibdivecomputer, model),
};
