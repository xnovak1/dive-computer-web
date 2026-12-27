import { expect, onTestFinished, test, vi } from "vitest";

import type { Model } from "../src/index.js";
import { chooseBluetooth } from "../src/transports/bluetooth.js";
import { FakeBluetooth, fromHex } from "./fakes/bluetooth.js";
import { PEREGRINE, PEREGRINE_BLUETOOTH } from "./fakes/peregrine.js";

const MAX_SIZE = 514;

async function connect() {
  return (await chooseBluetooth(PEREGRINE)).connect();
}

async function open() {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();
  return { bluetooth, transport: await connect() };
}

test("asks for devices with a Shearwater service or name only", async () => {
  const { bluetooth } = await open();

  expect(bluetooth.pickers).toEqual([
    {
      filters: [
        { services: ["fe25c237-0ece-443c-b0aa-e02033e7029d"] },
        { namePrefix: "Petrel" },
        { namePrefix: "NERD" },
        { namePrefix: "Perdix" },
        { namePrefix: "Teric" },
        { namePrefix: "Peregrine" },
        { namePrefix: "Tern" },
      ],
      optionalServices: ["fe25c237-0ece-443c-b0aa-e02033e7029d"],
    },
  ]);
});

test.each([
  { vendor: "Suunto", product: "EON Steel", transports: ["ble", "usbhid"] },
  { vendor: "Shearwater", product: "Predator", transports: ["serial"] },
] satisfies Model[])(
  "refuses the $vendor $product without opening the device picker",
  async (model) => {
    const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();

    await expect(chooseBluetooth(model)).rejects.toMatchObject({
      code: "unsupportedTransport",
    });
    expect(bluetooth.pickers).toEqual([]);
  },
);

test("disconnects when the chosen device lacks the expected service", async () => {
  const bluetooth = new FakeBluetooth({
    ...PEREGRINE_BLUETOOTH,
    service: "0000180f-0000-1000-8000-00805f9b34fb",
  }).install();

  await expect(connect()).rejects.toThrow("No such service");
  expect(bluetooth.connected).toBe(false);
});

test("gives up on a connection that is never opened, and closes it if it opens later", async () => {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();
  const goOn = bluetooth.stallNextConnection();
  const chosen = await chooseBluetooth(PEREGRINE);
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());

  const connection = chosen.connect();
  const failure = expect(connection).rejects.toMatchObject({
    reason: "timeout",
  });
  await vi.advanceTimersByTimeAsync(30_000);
  await failure;

  goOn();
  await vi.runAllTimersAsync();
  expect(bluetooth.history).toEqual(["connect", "disconnect"]);
});

test("returns exactly one packet per read, queuing those that arrive between reads", async () => {
  const { bluetooth, transport } = await open();
  bluetooth.notify(fromHex("0300aa"));
  bluetooth.notify(fromHex("0301bbbb"));

  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0300aa"));
  bluetooth.notify(fromHex("0302cc"));
  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0301bbbb"));
  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0302cc"));
});

test("waits for a packet that has not arrived yet", async () => {
  const { bluetooth, transport } = await open();
  transport.setTimeout(1000);

  const read = transport.read(MAX_SIZE);
  setTimeout(() => bluetooth.notify(fromHex("0100aa")), 20);

  expect(await read).toEqual(fromHex("0100aa"));
});

test("times out when no packet arrives, and can still read afterwards", async () => {
  const { bluetooth, transport } = await open();
  transport.setTimeout(20);

  await expect(transport.read(MAX_SIZE)).rejects.toMatchObject({
    reason: "timeout",
  });
  bluetooth.notify(fromHex("0100aa"));
  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0100aa"));
});

test("fails a waiting read when it is cancelled, and can still read afterwards", async () => {
  const { bluetooth, transport } = await open();
  transport.setTimeout(60_000);

  const read = transport.read(MAX_SIZE);
  transport.cancelRead();

  await expect(read).rejects.toMatchObject({ reason: "cancelled" });
  // Many dive computers answer the message that ends the session.
  const next = transport.read(MAX_SIZE);
  setTimeout(() => bluetooth.notify(fromHex("0100aa")), 20);
  expect(await next).toEqual(fromHex("0100aa"));
});

test("ignores the cancel of a read when none is waiting", async () => {
  const { bluetooth, transport } = await open();
  transport.setTimeout(1000);
  transport.cancelRead();

  const read = transport.read(MAX_SIZE);
  setTimeout(() => bluetooth.notify(fromHex("0100aa")), 20);

  expect(await read).toEqual(fromHex("0100aa"));
});

test("discards queued packets on request", async () => {
  const { bluetooth, transport } = await open();
  transport.setTimeout(20);
  bluetooth.notify(fromHex("0100aa"));

  transport.purgeInput();

  await expect(transport.read(MAX_SIZE)).rejects.toMatchObject({
    reason: "timeout",
  });
});

test("fails a waiting read as soon as the connection is lost", async () => {
  const { bluetooth, transport } = await open();
  transport.setTimeout(60_000);

  const read = transport.read(MAX_SIZE);
  bluetooth.disconnect();

  await expect(read).rejects.toMatchObject({ reason: "disconnected" });
});

test("still returns packets that arrived before the connection was lost", async () => {
  const { bluetooth, transport } = await open();
  bluetooth.notify(fromHex("0100aa"));
  bluetooth.disconnect();

  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0100aa"));
  await expect(transport.read(MAX_SIZE)).rejects.toMatchObject({
    reason: "disconnected",
  });
});

test("fails a write after the connection was lost", async () => {
  const { bluetooth, transport } = await open();
  bluetooth.disconnect();

  await expect(transport.write(fromHex("0100aa"))).rejects.toMatchObject({
    reason: "disconnected",
  });
});
