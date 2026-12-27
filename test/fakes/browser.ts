import { onTestFinished } from "vitest";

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

/** Makes the browser look like one without Web Bluetooth until the test has finished. */
export function removeWebBluetooth(): void {
  Object.defineProperty(navigator, "bluetooth", {
    configurable: true,
    value: undefined,
  });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, "bluetooth");
  });
}
