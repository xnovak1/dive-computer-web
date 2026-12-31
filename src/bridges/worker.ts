import { DC_STATUS } from "../libdivecomputer.js";
import type { Model } from "../models.js";
import createLibdivecomputer from "../wasm/libdivecomputer-worker.js";
import type { Bridge, PreparedDownload } from "./bridge.js";
import { createCallAnswers, type DownloadCalls } from "./calls.js";
import {
  answer,
  type AnswerSlot,
  type WorkerCommand,
  type WorkerMessage,
  type WorkerQuestion,
} from "./worker-messages.js";

type WorkerCall = Exclude<WorkerMessage, { type: "done" | "failed" }>;

/**
 * Lets libdivecomputer block inside a web worker. Web Bluetooth does not exist
 * there, so the page does everything that involves the transport. It is only there
 * to be compared with the other bridges (ADR 0001).
 */
export const workerBridge: Bridge = {
  assertSupported() {
    // Browsers only share memory between threads on such a page.
    if (!globalThis.crossOriginIsolated) {
      throw new Error(
        "The worker bridge needs a cross-origin isolated page. Serve it with the headers " +
          '"Cross-Origin-Opener-Policy: same-origin" and "Cross-Origin-Embedder-Policy: require-corp"',
      );
    }
  },
  // For parsing, which never waits and so can run in the page.
  loadLibdivecomputer: async (imports) =>
    createLibdivecomputer(imports && { imports }),
  prepare,
};

/**
 * Every worker ends with its download, so that none can stay behind. If the page
 * fails while the worker is blocked, Chrome takes 2 seconds to end it.
 */
async function prepare(model: Model): Promise<PreparedDownload> {
  const worker = new Worker(new URL("./worker-thread.js", import.meta.url), {
    type: "module",
  });
  try {
    await sendCommand(worker, { type: "prepare", model });
  } catch (error) {
    worker.terminate();
    throw error;
  }
  return {
    async run(request) {
      const { calls, checkStatus } = createCallAnswers(request);
      const command = {
        type: "download",
        transport: request.transport.type,
      } as const;
      try {
        checkStatus(
          await sendCommand(worker, command, createCallHandler(calls)),
        );
      } finally {
        worker.terminate();
      }
    },
    discard: () => worker.terminate(),
  };
}

/** Sends the worker a command, and returns the status that it ends with. */
function sendCommand(
  worker: Worker,
  command: WorkerCommand,
  onCall?: (call: WorkerCall) => Promise<void>,
): Promise<number> {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if (data.type === "done") resolve(data.status);
      else if (data.type === "failed") reject(data.error);
      else onCall?.(data).catch(reject);
    };
    // Without a message if the script of the worker could not be loaded.
    worker.onerror = ({ message }) =>
      reject(
        new Error(`The worker failed: ${message || "its script did not load"}`),
      );
    worker.postMessage(command);
  });
}

function createCallHandler(calls: DownloadCalls) {
  let previous: WorkerMessage["type"] | WorkerQuestion["type"] | undefined;

  return async (call: WorkerCall): Promise<void> => {
    const type = call.type === "question" ? call.question.type : call.type;
    // Unlike with the other bridges, a cancel can come between this check and
    // the read that follows it. Nothing would interrupt that read. The reads that
    // end the session go on after a cancel, and have no check before them.
    const isRecheckNeeded = type === "read" && previous === "isCancelled";
    previous = type;
    switch (call.type) {
      case "setTimeout":
        return calls.setTimeout(call.milliseconds);
      case "onDive":
        return calls.onDive(call.dive);
      case "onProgress":
        return calls.onProgress(call.fraction);
      case "question":
        if (isRecheckNeeded && calls.isCancelled()) {
          return answer(call.slot, DC_STATUS.CANCELLED);
        }
        return answerQuestion(calls, call.question, call.slot);
    }
  };
}

async function answerQuestion(
  calls: DownloadCalls,
  question: WorkerQuestion,
  slot: AnswerSlot,
): Promise<void> {
  switch (question.type) {
    case "configure":
      return answer(slot, await calls.configure(question.settings));
    case "setSignals":
      return answer(slot, await calls.setSignals(question.signals));
    case "poll":
      return answer(slot, await calls.poll(question.milliseconds));
    case "purge":
      return answer(slot, await calls.purge(question.direction));
    case "read": {
      let received: Uint8Array | undefined;
      const status = await calls.read(
        question.size,
        (bytes) => (received = bytes),
      );
      return answer(slot, status, received);
    }
    case "write":
      return answer(slot, await calls.write(question.data));
    case "controlWrite":
      return answer(slot, await calls.controlWrite(question.request));
    case "sleep":
      return answer(slot, await calls.sleep(question.milliseconds));
    case "findDiveToStopAt":
      return answer(
        slot,
        0,
        calls.findDiveToStopAt(question.details, question.maxIdSize),
      );
    case "isCancelled":
      return answer(slot, calls.isCancelled() ? 1 : 0);
  }
}
