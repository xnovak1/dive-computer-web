import type { Bridge, RawDive } from "./bridges/bridge.js";
import { jspiBridge } from "./bridges/jspi.js";
import type { Model } from "./models.js";
import { prepareParser, type ParsedDive, type ParseRawData } from "./parse.js";
import type { ChooseDiveComputer } from "./transport.js";
import { chooseBluetooth } from "./transports/bluetooth.js";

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

/**
 * Downloads the dives of a dive computer, newest first. Each dive is delivered as
 * it arrives.
 *
 * The first step opens the browser's device picker, so start iterating during a
 * user action such as a click. Leaving the loop early stops the download.
 */
export function downloadDives(
  model: Model,
): AsyncGenerator<Dive, void, undefined> {
  return downloadThrough(jspiBridge, () => chooseBluetooth(model), model);
}

/**
 * Runs a download with a specific bridge and way of choosing a dive computer. It
 * can be limited to the newest dives, and then stops as soon as it has them.
 */
export async function* downloadThrough(
  bridge: Bridge,
  choose: ChooseDiveComputer,
  model: Model,
  maxDives = Infinity,
): AsyncGenerator<Dive, void, undefined> {
  bridge.assertSupported();
  // Comes before anything else is awaited, because browsers only show the
  // device picker shortly after a user action.
  const chosen = await choose();
  const runDownload = await bridge.prepare(model);
  const parse = await prepareParser(model, bridge.loadLibdivecomputer);
  const transport = await chosen.connect();

  // The dives are queued, so a slow application does not hold up the dive
  // computer until it gives up.
  const arrived: RawDive[] = [];
  let wake = () => {};
  let running = true;
  let arrivedCount = 0;
  let stopRequested = false;
  const finished = runDownload({
    transport,
    onDive(dive) {
      arrived.push(dive);
      // Decided here and not in the loop below, so that a replay stops at the
      // same point as its recording.
      if (++arrivedCount >= maxDives) stopRequested = true;
      wake();
    },
    isCancelled: () => stopRequested,
  })
    .finally(() => transport.close())
    .finally(() => {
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
