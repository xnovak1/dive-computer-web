/**
 * Make a page cross-origin isolated, which gives the worker bridge its
 * `SharedArrayBuffer`. No other bridge needs them.
 */
export const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};
