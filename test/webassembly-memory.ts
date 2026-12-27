import { expect, onTestFinished } from "vitest";
import { cdp } from "vitest/browser";

/**
 * Watches the memory of every WebAssembly module that is loaded until the test
 * has finished. The function it returns collects garbage, and rejects if any of
 * that memory is still there.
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
    expect(memories.length).toBeGreaterThan(0);
    expect(memories.filter((memory) => memory.deref())).toEqual([]);
  };
}
