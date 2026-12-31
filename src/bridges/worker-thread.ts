// The part of the worker bridge that runs inside the worker. It lets
// libdivecomputer block, and passes its calls on to the page.
import { DC_STATUS } from "../libdivecomputer.js";
import createLibdivecomputer from "../wasm/libdivecomputer-worker.js";
import {
  loadForDownload,
  type DownloadCalls,
  type StartDownload,
} from "./calls.js";
import {
  createAnswerSlot,
  waitForAnswer,
  type WorkerCommand,
  type WorkerMessage,
  type WorkerQuestion,
} from "./worker-messages.js";

let startDownload: StartDownload;
/** Large enough for a Bluetooth packet and for the id of a dive. */
let slot = createAnswerSlot(1024);

const calls: DownloadCalls = {
  configure: (settings) => ask({ type: "configure", settings }).value,
  setSignals: (signals) => ask({ type: "setSignals", signals }).value,
  poll: (milliseconds) => ask({ type: "poll", milliseconds }).value,
  setTimeout: (milliseconds) => send({ type: "setTimeout", milliseconds }),
  read(size, onBytes) {
    const { value, bytes } = ask({ type: "read", size }, size);
    onBytes(bytes);
    return value;
  },
  write: (data) => ask({ type: "write", data }).value,
  controlWrite: (request) => ask({ type: "controlWrite", request }).value,
  sleep: (milliseconds) => ask({ type: "sleep", milliseconds }).value,
  purge: (direction) => ask({ type: "purge", direction }).value,
  onDive: (dive) => send({ type: "onDive", dive }),
  onProgress: (fraction) => send({ type: "onProgress", fraction }),
  findDiveToStopAt: (details, maxIdSize) =>
    ask({ type: "findDiveToStopAt", details, maxIdSize }, maxIdSize).bytes,
  isCancelled: () => ask({ type: "isCancelled" }).value === 1,
};

addEventListener("message", ({ data }: MessageEvent<WorkerCommand>) => {
  execute(data).then(
    (status) => send({ type: "done", status }),
    (error: Error) => send({ type: "failed", error }),
  );
});

async function execute(command: WorkerCommand): Promise<number> {
  if (command.type === "download") {
    return startDownload(calls, command.transport);
  }
  startDownload = await loadForDownload(
    async (imports) => createLibdivecomputer(imports && { imports }),
    command.model,
  );
  return DC_STATUS.SUCCESS;
}

function send(message: WorkerMessage): void {
  postMessage(message);
}

function ask(question: WorkerQuestion, maxBytes = 0) {
  if (slot.bytes.length < maxBytes) slot = createAnswerSlot(maxBytes);
  return waitForAnswer(slot, () => send({ type: "question", question, slot }));
}
