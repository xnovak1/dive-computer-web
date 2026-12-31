import type { Bridge, RawDive } from "./bridges/bridge.js";
import { jspiBridge } from "./bridges/jspi.js";
import type { DiveComputerDetails } from "./dive-computer-details.js";
import {
  createMarker,
  findKnownDive,
  type DownloadMarker,
} from "./download-marker.js";
import { DiveComputerError } from "./errors.js";
import type { Model } from "./models.js";
import { prepareParser, type ParsedDive, type ParseRawData } from "./parse.js";
import { chooseDiveComputer } from "./support.js";
import type {
  ChooseDiveComputer,
  ChosenDiveComputer,
  OpenTransport,
} from "./transport.js";

/** One dive as recorded by a dive computer. */
export interface Dive {
  /**
   * Identifies the dive among all dives of one dive computer. It is the same in
   * every download, so it can be used to ignore dives received twice.
   */
  id: string;
  /**
   * The original bytes, exactly as the dive computer delivered them. Store them
   * to be able to parse the dive again with `parseDive`.
   */
  rawData: Uint8Array;
  /**
   * The dive in parsed form. Absent if the raw dive data is unreadable, in which
   * case `parseDive` tells why.
   */
  parsed?: ParsedDive;
}

export interface DownloadOptions {
  /**
   * Cancels the download when it is aborted. The loop still gets the dives that
   * have arrived by then, and rejects with the reason of the signal, which is an
   * `AbortError` by default.
   *
   * A cancel while the dive computer is connecting takes effect once that has
   * succeeded or failed, because dropping the connection halfway can leave the
   * dive computer unreachable.
   */
  signal?: AbortSignal;
  /**
   * The marker of the last complete download from this dive computer. The download
   * stops at the dives that were there by then. A marker from another dive computer
   * is ignored, so that no dive is skipped. So is one from the same dive computer if
   * it was taken for another model.
   */
  marker?: DownloadMarker | undefined;
  /**
   * Called often during the download, with how much of it is done, from 0 to 1.
   *
   * This is an estimate. It can go down while the dive computer is still sending
   * its list of dives. After that, some models only move it once per dive, because
   * they do not tell the size of a dive in advance.
   */
  onProgress?(fraction: number): void;
  /** Called once the connected dive computer has told what it is. */
  onDiveComputer?(details: DiveComputerDetails): void;
  /**
   * Called at the end of a complete download, once the loop has handled every
   * dive, with the marker for the next download.
   *
   * Never called if the download failed or was cancelled, or if the loop was left
   * early, because the next download would then skip older dives for good.
   */
  onComplete?(marker: DownloadMarker): void;
}

/** Adds the limit that keeps a recording short. Applications cannot set it. */
export interface LimitedDownloadOptions extends DownloadOptions {
  /** Stops the download as soon as it has this many of the newest dives. */
  maxDives?: number | undefined;
}

/**
 * Downloads the dives of a dive computer, newest first. Each dive is delivered as
 * it arrives.
 *
 * The first step opens the browser's device picker, so start iterating during a
 * user action such as a click. Leaving the loop early stops the download.
 *
 * Only one download can run at a time. After a failure the connection is closed,
 * and a new download can start. Expected failures are `DiveComputerError`s.
 */
export function downloadDives(
  model: Model,
  options?: DownloadOptions,
): AsyncGenerator<Dive, void, undefined> {
  return downloadThrough(
    jspiBridge,
    () => chooseDiveComputer(model),
    model,
    options,
  );
}

/** Whether a download is choosing, connecting to or using a dive computer. */
let isDownloading = false;

/** Runs a download with a specific bridge and way of choosing a dive computer. */
export async function* downloadThrough(
  bridge: Bridge,
  choose: ChooseDiveComputer,
  model: Model,
  options: LimitedDownloadOptions = {},
): AsyncGenerator<Dive, void, undefined> {
  const { signal } = options;
  signal?.throwIfAborted();
  let nextMarker: DownloadMarker | undefined;
  try {
    nextMarker = yield* deliverDives(bridge, choose, model, options);
  } catch (error) {
    // After a cancel, it does not matter what else went wrong.
    signal?.throwIfAborted();
    throw error;
  }
  // Even if every dive arrived, a cancelled download is not a complete one.
  signal?.throwIfAborted();
  if (nextMarker) callApplication(() => options.onComplete?.(nextMarker));
}

/**
 * Returns the next marker once the loop has handled every dive, but only if there were
 * no older ones that the limit left out (ADR 0004).
 */
async function* deliverDives(
  bridge: Bridge,
  choose: ChooseDiveComputer,
  model: Model,
  options: LimitedDownloadOptions,
): AsyncGenerator<Dive, DownloadMarker | undefined, undefined> {
  const { signal, marker, maxDives = Infinity } = options;
  if (isDownloading) {
    throw new DiveComputerError(
      "downloadRunning",
      "Another download is still running",
    );
  }
  isDownloading = true;
  const { download, parse, transport } = await prepareAndConnect(
    bridge,
    choose,
    model,
    signal,
  ).catch((error: unknown) => {
    isDownloading = false;
    throw error;
  });
  const cancelRead = () => transport.cancelRead();
  signal?.addEventListener("abort", cancelRead);

  // The dives are queued, so a slow application does not hold up the dive
  // computer until it gives up.
  const arrived: RawDive[] = [];
  let wake = () => {};
  let running = true;
  let arrivedCount = 0;
  let stopRequested = false;
  let diveComputer: DiveComputerDetails = {};
  let knownDiveId: string | undefined;
  let newestDiveId: string | undefined;
  const finished = download
    .run({
      transport,
      onDive(dive) {
        arrived.push(dive);
        newestDiveId ??= dive.id;
        // Decided here and not in the loop below, so that a replay stops at the
        // same point as its recording.
        if (++arrivedCount >= maxDives) stopRequested = true;
        wake();
      },
      onProgress: (fraction) =>
        callApplication(() => options.onProgress?.(fraction)),
      findDiveToStopAt(details) {
        diveComputer = details;
        callApplication(() => options.onDiveComputer?.(details));
        knownDiveId = marker && findKnownDive(marker, model, details);
        return knownDiveId;
      },
      isCancelled: () => stopRequested || (signal?.aborted ?? false),
    })
    .finally(() => transport.close())
    .finally(() => {
      // Not when the loop ends, because an application may never finish it.
      isDownloading = false;
      running = false;
      wake();
    });
  // A failure is reported below, after the dives that arrived before it.
  finished.catch(() => {});

  try {
    for (;;) {
      const dive = arrived.shift();
      if (dive) {
        yield addParsedForm(dive, parse);
      } else if (running) {
        await new Promise<void>((resolve) => (wake = resolve));
      } else {
        break;
      }
    }
    await finished;
  } finally {
    stopRequested = true;
    await finished.catch(() => {});
    signal?.removeEventListener("abort", cancelRead);
  }
  if (arrivedCount >= maxDives) return undefined;
  return createMarker(model, diveComputer, newestDiveId ?? knownDiveId);
}

/** Does everything that comes before the download itself. */
async function prepareAndConnect(
  bridge: Bridge,
  choose: ChooseDiveComputer,
  model: Model,
  signal: AbortSignal | undefined,
) {
  bridge.assertSupported();
  // Comes before anything else is awaited, because browsers only show the
  // device picker shortly after a user action.
  const chosen = await choose();
  const download = await bridge.prepare(model);
  try {
    const parse = await prepareParser(model, bridge.loadLibdivecomputer);
    signal?.throwIfAborted();
    return { download, parse, transport: await connect(chosen) };
  } catch (error) {
    download.discard();
    throw error;
  }
}

async function connect(chosen: ChosenDiveComputer): Promise<OpenTransport> {
  try {
    return await chosen.connect();
  } catch (error) {
    throw new DiveComputerError(
      "connectionFailed",
      "Could not connect to the dive computer. If it uses Bluetooth, that may have to be restarted on it",
      { cause: error },
    );
  }
}

/**
 * Reports an error of the application like one in an event listener. Thrown into
 * libdivecomputer, it would keep it from ending its session.
 */
function callApplication(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    reportError(error);
  }
}

function addParsedForm(dive: RawDive, parse: ParseRawData): Dive {
  try {
    return { ...dive, parsed: parse(dive.rawData) };
  } catch {
    // The raw dive data is still good, and so are the other dives.
    return dive;
  }
}
