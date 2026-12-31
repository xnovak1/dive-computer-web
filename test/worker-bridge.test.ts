import { expect, test, vi } from "vitest";
import { commands } from "vitest/browser";

import { workerBridge } from "../src/bridges/worker.js";
import {
  downloadThrough,
  type LimitedDownloadOptions,
} from "../src/download.js";
import type { Dive, Model } from "../src/index.js";
import type { ChooseDiveComputer } from "../src/transport.js";
import { chooseBluetooth } from "../src/transports/bluetooth.js";
import { removeIsolation, removeJspi } from "./fakes/browser.js";
import {
  createDive,
  FAILURES,
  FakePeregrine,
  PEREGRINE,
} from "./fakes/peregrine.js";
import { PEREGRINE_DIVE } from "./fakes/shearwater-dive.js";

declare module "vitest/browser" {
  interface BrowserCommands {
    countWorkers: () => Promise<number>;
  }
}

function download(
  options?: LimitedDownloadOptions,
  model: Model = PEREGRINE,
  choose: ChooseDiveComputer = () => chooseBluetooth(model),
) {
  return downloadThrough(workerBridge, choose, model, options);
}

async function collect(dives: AsyncIterable<Dive>): Promise<Dive[]> {
  const collected: Dive[] = [];
  for await (const dive of dives) collected.push(dive);
  return collected;
}

function createPeregrine(): FakePeregrine {
  const peregrine = new FakePeregrine([
    createDive("6a000002", 1000),
    createDive("69000001", 300),
  ]);
  peregrine.bluetooth.install();
  return peregrine;
}

/** The browser takes a moment to end a worker, and 2 seconds if it is blocked. */
async function expectNoWorker(timeout = 1000): Promise<void> {
  await vi.waitFor(async () => expect(await commands.countWorkers()).toBe(0), {
    timeout,
  });
}

test("downloads and parses dives in a browser without JSPI", async () => {
  new FakePeregrine([PEREGRINE_DIVE]).bluetooth.install();
  removeJspi();

  expect(await collect(download())).toMatchObject([
    { rawData: PEREGRINE_DIVE, parsed: { maxDepth: 18.3 } },
  ]);
});

test("fails clearly on a page that is not cross-origin isolated, before opening the device picker", async () => {
  const { bluetooth } = createPeregrine();
  removeIsolation();

  await expect(collect(download())).rejects.toThrow(
    /Cross-Origin-Opener-Policy: same-origin.*Cross-Origin-Embedder-Policy: require-corp/,
  );

  expect(bluetooth.pickers).toEqual([]);
  await expectNoWorker();
});

test("uses one worker, which ends with the download", async () => {
  createPeregrine();

  let during: number | undefined;
  for await (const dive of download()) {
    if (dive.id === "6a000002") during = await commands.countWorkers();
  }

  expect(during).toBe(1);
  await expectNoWorker();
});

test.each(FAILURES)(
  "leaves no worker behind after $code",
  async ({ code, cause }) => {
    cause(createPeregrine());

    await expect(collect(download())).rejects.toMatchObject({ code });

    await expectNoWorker();
  },
);

test("leaves no worker behind when the application leaves the loop", async () => {
  createPeregrine();

  const dives = download();
  await dives.next();
  await dives.return();

  await expectNoWorker();
});

test("leaves no worker behind when a waiting read is cancelled", async () => {
  createPeregrine().fallSilentInSecondDive();

  await expect(
    collect(download({ signal: AbortSignal.timeout(1000) })),
  ).rejects.toMatchObject({ name: "TimeoutError" });

  await expectNoWorker();
});

test("leaves no worker behind when it is cancelled before connecting", async () => {
  const { bluetooth } = createPeregrine();
  const controller = new AbortController();

  const cancelled = collect(download({ signal: controller.signal }));
  controller.abort();

  await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  expect(bluetooth.history).toEqual([]);
  await expectNoWorker();
});

test("leaves no worker behind when connecting fails", async () => {
  createPeregrine().bluetooth.failNextConnection();

  await expect(collect(download())).rejects.toMatchObject({
    code: "connectionFailed",
  });

  await expectNoWorker();
});

test("leaves no worker behind when the model is unknown", async () => {
  createPeregrine();

  await expect(
    collect(download({}, { ...PEREGRINE, product: "Unknown" })),
  ).rejects.toThrow("Unknown model");

  await expectNoWorker();
});

test("leaves no worker behind when the page fails to do what it asks", async () => {
  createPeregrine();
  const error = new Error("The transport is broken");
  const choose: ChooseDiveComputer = async () => {
    const chosen = await chooseBluetooth(PEREGRINE);
    return {
      connect: async () =>
        Object.assign(await chosen.connect(), {
          setTimeout: () => {
            throw error;
          },
        }),
    };
  };

  await expect(collect(download({}, PEREGRINE, choose))).rejects.toBe(error);

  await expectNoWorker(4000);
});
