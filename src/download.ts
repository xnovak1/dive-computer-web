import type { Bridge } from "./bridges/bridge.js";
import { jspiBridge } from "./bridges/jspi.js";
import type { Model } from "./models.js";
import type { OpenTransport } from "./transport.js";
import { openBluetooth } from "./transports/bluetooth.js";

/** One dive as recorded by a dive computer. */
export interface Dive {
  /**
   * Identifies the dive among all dives of one dive computer. It is the same in
   * every download, so it can be used to ignore dives received twice.
   */
  id: string;
  /** The original bytes, exactly as the dive computer delivered them. */
  rawData: Uint8Array;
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
  return downloadThrough(jspiBridge, () => openBluetooth(model), model);
}

/** Runs a download with a specific bridge and transport. */
export async function* downloadThrough(
  bridge: Bridge,
  openTransport: () => Promise<OpenTransport>,
  model: Model,
): AsyncGenerator<Dive, void, undefined> {
  bridge.assertSupported();
  // Opened before anything else is awaited, because browsers only show the
  // device picker shortly after a user action.
  const transport = await openTransport();

  // The dives are queued, so a slow application does not hold up the dive
  // computer until it gives up.
  const arrived: Dive[] = [];
  let wake = () => {};
  let running = true;
  let cancelled = false;
  const finished = bridge
    .download({
      model,
      transport,
      onDive(dive) {
        arrived.push(dive);
        wake();
      },
      isCancelled: () => cancelled,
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
        yield dive;
      } else if (running) {
        await new Promise<void>((resolve) => (wake = resolve));
      } else {
        break;
      }
    }
    await finished;
  } finally {
    cancelled = true;
    await finished.catch(() => {});
  }
}
