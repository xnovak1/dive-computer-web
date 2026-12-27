import { onTestFinished } from "vitest";
import { cdp } from "vitest/browser";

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

/**
 * Watches the memory of every WebAssembly module that is loaded until the test
 * has finished. The function it returns collects garbage, and tells how many
 * modules were loaded and how many of them still have their memory.
 */
export function watchWebAssemblyMemory() {
  const memories: WeakRef<WebAssembly.Memory>[] = [];
  const { instantiateStreaming } = WebAssembly;
  WebAssembly.instantiateStreaming = async (source, imports) => {
    const result = await instantiateStreaming(source, imports);
    const memory = Object.values(result.instance.exports).find(
      (value) => value instanceof WebAssembly.Memory,
    );
    memories.push(new WeakRef(memory!));
    return result;
  };
  onTestFinished(() => {
    WebAssembly.instantiateStreaming = instantiateStreaming;
  });

  return async () => {
    // Weak references hold on to their target until the current task has ended.
    await new Promise((resolve) => setTimeout(resolve));
    await cdp().send("HeapProfiler.collectGarbage");
    return {
      loaded: memories.length,
      kept: memories.filter((memory) => memory.deref()).length,
    };
  };
}
