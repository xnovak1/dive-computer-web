import type { Bridge } from "./bridge.js";
import { answerCalls, loadForDownload } from "./calls.js";

/**
 * Creates a bridge from a build that suspends the WebAssembly code while a
 * transport works.
 */
export function createSuspendingBridge(build: Omit<Bridge, "prepare">): Bridge {
  return {
    ...build,
    async prepare(model) {
      const start = await loadForDownload(build.loadLibdivecomputer, model);
      return {
        async run(request) {
          const { calls, checkStatus } = answerCalls(request);
          checkStatus(await start(calls, request.transport.type));
        },
        // Garbage collection releases everything.
        discard() {},
      };
    },
  };
}
