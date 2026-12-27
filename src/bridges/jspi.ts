import {
  assertBrowserSupport,
  loadLibdivecomputer,
} from "../libdivecomputer.js";
import { createSuspendingBridge } from "./suspending.js";

/**
 * Suspends the WebAssembly code with JavaScript Promise Integration, a feature of
 * the browser.
 */
export const jspiBridge = createSuspendingBridge({
  assertSupported: assertBrowserSupport,
  loadLibdivecomputer,
});
