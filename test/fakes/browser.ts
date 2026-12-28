import { onTestFinished } from "vitest";

import type { DeviceApi } from "../../src/support.js";

/** Makes the browser look like one without JSPI until the test has finished. */
export function removeJspi(): void {
  const suspending = Object.getOwnPropertyDescriptor(
    WebAssembly,
    "Suspending",
  )!;
  Reflect.deleteProperty(WebAssembly, "Suspending");
  onTestFinished(() => {
    Object.defineProperty(WebAssembly, "Suspending", suspending);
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

function replaceDeviceApi(api: DeviceApi, value: EventTarget | undefined) {
  Object.defineProperty(navigator, api, { configurable: true, value });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, api);
  });
}
