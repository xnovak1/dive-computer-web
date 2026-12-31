import type { Bridge } from "../src/bridges/bridge.js";
import {
  downloadThrough,
  type LimitedDownloadOptions,
} from "../src/download.js";
import type { Dive, Model } from "../src/index.js";
import { record, type Recording } from "../src/recording.js";
import type { ChooseDiveComputer } from "../src/transport.js";

/** Runs a download that has to succeed. */
export async function collect(download: AsyncIterable<Dive>): Promise<Dive[]> {
  const dives: Dive[] = [];
  for await (const dive of download) dives.push(dive);
  return dives;
}

/** Runs a download to its end, whether or not it succeeds. */
export async function run(download: AsyncIterable<Dive>) {
  const dives: Dive[] = [];
  let error: unknown;
  try {
    for await (const dive of download) dives.push(dive);
  } catch (reason) {
    error = reason;
  }
  return { dives, error };
}

/** Records a download, and returns the recording as read back from a file. */
export async function recordDownload(
  bridge: Bridge,
  choose: ChooseDiveComputer,
  model: Model,
  options?: LimitedDownloadOptions,
) {
  let file = "";
  const recorded = record(
    model,
    choose,
    (recording) => (file = JSON.stringify(recording)),
    options?.maxDives,
  );
  const outcome = await run(downloadThrough(bridge, recorded, model, options));
  return { ...outcome, recording: JSON.parse(file) as Recording };
}

/** Returns everything that was done, whenever that was. */
export function withoutTimes({ operations }: Recording) {
  return operations.map((operation) => ({ ...operation, start: 0, end: 0 }));
}
