import { expect, onTestFinished, test } from "vitest";

import { downloadDives, type Dive, type Model } from "../src/index.js";
import {
  CLOSING_MESSAGE,
  createDive,
  FakePeregrine,
} from "./fakes/peregrine.js";

const PEREGRINE: Model = {
  vendor: "Shearwater",
  product: "Peregrine",
  transports: ["ble"],
};
const ENDED = [`write ${CLOSING_MESSAGE}`, "disconnect"];

async function collect(download: AsyncIterable<Dive>): Promise<Dive[]> {
  const dives: Dive[] = [];
  for await (const dive of download) dives.push(dive);
  return dives;
}

function endOfSession(peregrine: FakePeregrine): string[] {
  return peregrine.bluetooth.history.slice(-2);
}

test("downloads the raw dive data of every dive, newest first", async () => {
  const newest = createDive("6a000002", 1000);
  const oldest = createDive("69000001", 300);
  new FakePeregrine([newest, oldest]).bluetooth.install();

  expect(await collect(downloadDives(PEREGRINE))).toEqual([
    { id: "6a000002", rawData: newest },
    { id: "69000001", rawData: oldest },
  ]);
});

test("times out when the dive computer never answers, without freezing the page", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => false;
  peregrine.bluetooth.install();
  let longestPause = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    longestPause = Math.max(longestPause, performance.now() - last);
    last = performance.now();
  }, 10);

  await expect(collect(downloadDives(PEREGRINE))).rejects.toThrow("timeout");

  clearInterval(timer);
  expect(longestPause).toBeGreaterThan(0);
  expect(longestPause).toBeLessThan(500);
  expect(endOfSession(peregrine)).toEqual(ENDED);
});

test("delivers the dives that arrived before the connection was lost, then fails", async () => {
  const newest = createDive("6a000002", 1000);
  const peregrine = new FakePeregrine([newest, createDive("69000001", 300)]);
  let uploads = 0;
  peregrine.beforeReply = ([command]) => {
    // The manifest is the first upload and the newest dive the second.
    if (command === 0x35 && ++uploads === 3) peregrine.bluetooth.disconnect();
    return true;
  };
  peregrine.bluetooth.install();

  const dives: Dive[] = [];
  await expect(
    (async () => {
      for await (const dive of downloadDives(PEREGRINE)) dives.push(dive);
    })(),
  ).rejects.toMatchObject({ cause: { reason: "disconnected" } });

  expect(dives).toEqual([{ id: "6a000002", rawData: newest }]);
});

test("ends the session before disconnecting after the last dive", async () => {
  const peregrine = new FakePeregrine([createDive("6a000002", 300)]);
  peregrine.bluetooth.install();

  await collect(downloadDives(PEREGRINE));

  expect(endOfSession(peregrine)).toEqual(ENDED);
});

test("stops and ends the session when the application leaves the loop", async () => {
  const peregrine = new FakePeregrine([
    createDive("6a000002", 300),
    createDive("69000001", 100_000),
  ]);
  peregrine.bluetooth.install();

  for await (const dive of downloadDives(PEREGRINE)) {
    expect(dive.id).toBe("6a000002");
    break;
  }

  expect(endOfSession(peregrine)).toEqual(ENDED);
  // The second dive alone would take hundreds of messages.
  expect(peregrine.bluetooth.history.length).toBeLessThan(100);
});

test("gives the dive computer time to act on the closing message", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.bluetooth.install();

  await collect(downloadDives(PEREGRINE));

  expect(peregrine.leftBluetoothMode).toBe(true);
});

test("fails clearly in a browser without JSPI, before opening the device picker", async () => {
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.install();
  const suspending = Object.getOwnPropertyDescriptor(
    WebAssembly,
    "Suspending",
  )!;
  Reflect.deleteProperty(WebAssembly, "Suspending");
  onTestFinished(() => {
    Object.defineProperty(WebAssembly, "Suspending", suspending);
  });

  await expect(collect(downloadDives(PEREGRINE))).rejects.toThrow(
    "This browser does not support",
  );
  expect(bluetooth.pickers).toEqual([]);
});
