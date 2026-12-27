import { expect, onTestFinished, test } from "vitest";

import { downloadDives, parseDive, type Dive } from "../src/index.js";
import { fromHex } from "./fakes/bluetooth.js";
import {
  CLOSING_MESSAGE,
  createDive,
  FakePeregrine,
  PEREGRINE,
} from "./fakes/peregrine.js";
import { PEREGRINE_DIVE } from "./fakes/shearwater-dive.js";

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

test("downloads every dive in parsed form too", async () => {
  new FakePeregrine([PEREGRINE_DIVE]).bluetooth.install();

  const [dive] = await collect(downloadDives(PEREGRINE));

  expect(dive!.parsed).toMatchObject({
    startTime: { year: 2026, month: 8, day: 26, hour: 10 },
    maxDepth: 18.3,
  });
  expect(await parseDive(PEREGRINE, dive!.rawData)).toEqual(dive!.parsed);
});

test("delivers an unreadable dive without the parsed form, and goes on", async () => {
  const unreadable = createDive("6a000002", 300);
  new FakePeregrine([unreadable, PEREGRINE_DIVE]).bluetooth.install();

  const dives = await collect(downloadDives(PEREGRINE));

  expect(dives).toHaveLength(2);
  expect(dives[0]).toStrictEqual({ id: "6a000002", rawData: unreadable });
  expect(dives[1]!.parsed).toBeDefined();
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
});

test("delivers the dives that arrived before the connection was lost, then fails", async () => {
  const newest = createDive("6a000002", 1000);
  const peregrine = new FakePeregrine([newest, createDive("69000001", 300)]);
  peregrine.disconnectAtSecondDive();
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

  const ids: string[] = [];
  for await (const dive of downloadDives(PEREGRINE)) {
    ids.push(dive.id);
    break;
  }

  expect(ids).toEqual(["6a000002"]);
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

test("ends the session after a timeout", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => false;
  peregrine.bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toThrow();

  expect(endOfSession(peregrine)).toEqual(ENDED);
});

test("does not connect when the download cannot start", async () => {
  // A connection dropped without a session can leave the Peregrine unreachable.
  const { bluetooth } = new FakePeregrine([]);
  bluetooth.install();

  await expect(
    collect(downloadDives({ ...PEREGRINE, product: "Unknown" })),
  ).rejects.toThrow("Unknown model");

  expect(bluetooth.pickers).toHaveLength(1);
  expect(bluetooth.history).toEqual([]);
});

test("does not blame a lost connection for an earlier protocol error", async () => {
  const peregrine = new FakePeregrine([]);
  peregrine.beforeReply = () => {
    peregrine.bluetooth.notify(fromHex("0100aaaaaaaac0"));
    peregrine.bluetooth.disconnect();
    return false;
  };
  peregrine.bluetooth.install();

  await expect(collect(downloadDives(PEREGRINE))).rejects.toSatisfy(
    (error: Error) =>
      error.message.includes("protocol error") && error.cause === undefined,
  );
});
