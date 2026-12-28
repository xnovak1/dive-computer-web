import { describe, expect, test, vi } from "vitest";

import {
  downloadThrough,
  type LimitedDownloadOptions,
} from "../src/download.js";
import type { DownloadMarker } from "../src/index.js";
import { chooseBluetooth } from "../src/transports/bluetooth.js";
import { BRIDGES } from "./bridges.js";
import {
  createDive,
  FAILURES,
  FakePeregrine,
  PEREGRINE,
} from "./fakes/peregrine.js";

const SERIAL_NUMBER = "FA2B3C4D";

/** The marker of that dive computer when SECOND was its newest dive. */
const MARKER: DownloadMarker = {
  vendor: "Shearwater",
  product: "Peregrine",
  serialNumber: 0xfa2b3c4d,
  diveId: "69000002",
};

const NEWEST = createDive("6a000003", 300);
const OLDEST = createDive("68000001", 300);
const SECOND = createDive("69000002", 300);

function createPeregrine(dives: Uint8Array[]): FakePeregrine {
  const peregrine = new FakePeregrine(dives);
  peregrine.serialNumber = SERIAL_NUMBER;
  return peregrine;
}

describe.each(BRIDGES)("with the $name bridge", ({ bridge }) => {
  function start(peregrine: FakePeregrine, options: LimitedDownloadOptions) {
    peregrine.bluetooth.install();
    return downloadThrough(
      bridge,
      () => chooseBluetooth(PEREGRINE),
      PEREGRINE,
      options,
    );
  }

  /** Runs a download to its end, whether or not it succeeds. */
  async function download(
    peregrine: FakePeregrine,
    options?: LimitedDownloadOptions,
  ) {
    const ids: string[] = [];
    const markers: DownloadMarker[] = [];
    let error: unknown;
    try {
      for await (const dive of start(peregrine, {
        ...options,
        onComplete: (marker) => markers.push(marker),
      })) {
        ids.push(dive.id);
      }
    } catch (reason) {
      error = reason;
    }
    return { ids, markers, error };
  }

  test("a complete download yields a marker for the newest dive of the dive computer", async () => {
    const { markers } = await download(createPeregrine([SECOND, OLDEST]));

    expect(markers).toStrictEqual([MARKER]);
  });

  test.each(FAILURES)(
    "a download interrupted by $code yields no marker",
    async ({ code, cause, arrivedDives }) => {
      const peregrine = createPeregrine([SECOND, OLDEST]);
      cause(peregrine);

      const { ids, markers, error } = await download(peregrine);

      expect(error).toMatchObject({ code });
      expect(ids).toHaveLength(arrivedDives);
      expect(markers).toEqual([]);
    },
  );

  test("a download cancelled between two dives yields no marker", async () => {
    const controller = new AbortController();

    const { ids, markers, error } = await download(
      createPeregrine([SECOND, OLDEST]),
      {
        signal: controller.signal,
        onProgress: (fraction) => {
          // After the list of dives and one of the two dives.
          if (fraction >= 2 / 3) controller.abort();
        },
      },
    );

    expect(error).toBe(controller.signal.reason);
    expect(ids).toEqual(["69000002"]);
    expect(markers).toEqual([]);
  });

  test("a download cancelled after its last dive yields no marker", async () => {
    const controller = new AbortController();

    const { ids, markers, error } = await download(
      createPeregrine([SECOND, OLDEST]),
      {
        signal: controller.signal,
        onProgress: (fraction) => {
          if (fraction === 1) controller.abort();
        },
      },
    );

    expect(error).toBe(controller.signal.reason);
    expect(ids).toEqual(["69000002", "68000001"]);
    expect(markers).toEqual([]);
  });

  test("a cancel while a slow application handles the last dives yields no marker", async () => {
    const peregrine = createPeregrine([SECOND, OLDEST]);
    const controller = new AbortController();
    const markers: DownloadMarker[] = [];

    const cancelled = (async () => {
      for await (const dive of start(peregrine, {
        signal: controller.signal,
        onComplete: (marker) => markers.push(marker),
      })) {
        await vi.waitUntil(() => !peregrine.bluetooth.connected);
        if (dive.id === "68000001") controller.abort();
      }
    })();

    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    expect(peregrine.leftBluetoothMode).toBe(true);
    expect(markers).toEqual([]);
  });

  test("a download that the application leaves early yields no marker", async () => {
    const markers: DownloadMarker[] = [];

    for await (const dive of start(createPeregrine([SECOND, OLDEST]), {
      onComplete: (marker) => markers.push(marker),
    })) {
      if (dive.id === "68000001") break;
    }

    expect(markers).toEqual([]);
  });

  test("a download limited to the newest dives yields no marker", async () => {
    const { ids, markers, error } = await download(
      createPeregrine([SECOND, OLDEST]),
      { maxDives: 1 },
    );

    expect(error).toBeUndefined();
    expect(ids).toEqual(["69000002"]);
    expect(markers).toEqual([]);
  });

  test("a second download with the marker only fetches the new dives, and yields the next marker", async () => {
    const first = await download(createPeregrine([SECOND, OLDEST]));
    const peregrine = createPeregrine([NEWEST, SECOND, OLDEST]);

    // The way an application stores it.
    const marker = JSON.parse(
      JSON.stringify(first.markers[0]),
    ) as DownloadMarker;

    const second = await download(peregrine, { marker });

    expect(second.error).toBeUndefined();
    expect(second.ids).toEqual(["6a000003"]);
    // The second dive, at 0x80000001, was never asked for.
    expect(peregrine.bluetooth.history.join()).not.toContain("35103480000001");
    expect(second.markers).toStrictEqual([
      { ...first.markers[0], diveId: "6a000003" },
    ]);
  });

  test.each([
    { of: "another serial number", other: { serialNumber: 0x12345678 } },
    { of: "another model", other: { product: "Perdix 2" } },
    { of: "another vendor", other: { vendor: "Suunto" } },
  ])(
    "a marker of a dive computer with $of is ignored, even if a dive has the same id",
    async ({ other }) => {
      const { ids, markers } = await download(
        createPeregrine([NEWEST, SECOND, OLDEST]),
        { marker: { ...MARKER, ...other } },
      );

      expect(ids).toEqual(["6a000003", "69000002", "68000001"]);
      expect(markers).toStrictEqual([{ ...MARKER, diveId: "6a000003" }]);
    },
  );

  test("a marker is ignored if the dive computer does not tell its serial number", async () => {
    const peregrine = new FakePeregrine([SECOND, OLDEST]);
    // The way libdivecomputer reports that it does not know the number.
    peregrine.serialNumber = "00000000";
    const first = await download(peregrine);
    expect(first.markers).toStrictEqual([
      { vendor: "Shearwater", product: "Peregrine", diveId: "69000002" },
    ]);

    const second = await download(peregrine, { marker: first.markers[0] });

    expect(second.ids).toEqual(["69000002", "68000001"]);
    expect(second.markers).toEqual(first.markers);
  });

  test("a second download without new dives yields the same marker", async () => {
    const peregrine = createPeregrine([SECOND, OLDEST]);
    const first = await download(peregrine);

    const second = await download(peregrine, { marker: first.markers[0] });

    expect(second).toStrictEqual({
      ids: [],
      markers: first.markers,
      error: undefined,
    });
  });

  test("a complete download from an empty logbook yields a marker that fetches every later dive", async () => {
    const first = await download(createPeregrine([]));
    expect(first.markers).toStrictEqual([
      { vendor: "Shearwater", product: "Peregrine", serialNumber: 0xfa2b3c4d },
    ]);

    const second = await download(createPeregrine([SECOND, OLDEST]), {
      marker: first.markers[0],
    });

    expect(second.ids).toEqual(["69000002", "68000001"]);
  });

  test("the marker comes after a slow application has handled the last dive", async () => {
    const peregrine = createPeregrine([SECOND, OLDEST]);
    const events: string[] = [];

    for await (const dive of start(peregrine, {
      onComplete: (marker) => events.push(`marker ${marker.diveId}`),
    })) {
      await vi.waitUntil(() => !peregrine.bluetooth.connected);
      events.push(`stored ${dive.id}`);
    }

    expect(events).toEqual([
      "stored 69000002",
      "stored 68000001",
      "marker 69000002",
    ]);
  });

  test.each(["", "69", "nonsense", "69000002".repeat(20)])(
    "a marker with the unreadable dive id %j is ignored",
    async (diveId) => {
      const { ids, error } = await download(createPeregrine([SECOND, OLDEST]), {
        marker: { ...MARKER, diveId },
      });

      expect(error).toBeUndefined();
      expect(ids).toEqual(["69000002", "68000001"]);
    },
  );
});
