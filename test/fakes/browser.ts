import { onTestFinished } from "vitest";

import type { DeviceApi } from "../../src/support.js";

/** Makes the browser look like one without JSPI until the test has finished. */
export function removeJspi(): void {
  removeProperty(WebAssembly, "Suspending");
}

/**
 * Makes the page look like one without the headers for cross-origin isolation until
 * the test has finished.
 */
export function removeIsolation(): void {
  removeProperty(globalThis, "crossOriginIsolated");
  removeProperty(globalThis, "SharedArrayBuffer");
}

function removeProperty(object: object, name: string): void {
  const original = Object.getOwnPropertyDescriptor(object, name)!;
  Reflect.deleteProperty(object, name);
  onTestFinished(() => {
    Object.defineProperty(object, name, original);
  });
}

export const ALL_DEVICE_APIS: readonly DeviceApi[] = [
  "bluetooth",
  "serial",
  "hid",
  "usb",
];

/** Makes the browser look like one with only these device APIs until the test has finished. */
export function offerDeviceApis(...offered: DeviceApi[]): void {
  for (const api of ALL_DEVICE_APIS) {
    replaceDeviceApi(
      api,
      offered.includes(api) ? new EventTarget() : undefined,
    );
  }
}

/** Makes the browser look like one without Web Bluetooth until the test has finished. */
export function removeWebBluetooth(): void {
  replaceDeviceApi("bluetooth", undefined);
}

/** Replaces the browser's device API until the test has finished. */
export function replaceDeviceApi(api: DeviceApi, value: object | undefined) {
  Object.defineProperty(navigator, api, { configurable: true, value });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, api);
  });
}

/** Browsers settle most promises of a device API in a later task. */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

export function invalidStateError(message: string): DOMException {
  return new DOMException(message, "InvalidStateError");
}
