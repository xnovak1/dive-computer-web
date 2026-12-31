import { expect, onTestFinished, test, vi } from "vitest";

import type { Model } from "../src/index.js";
import { chooseUsbHid } from "../src/transports/usbhid.js";
import { fromHex } from "./fakes/bluetooth.js";
import { FakeHid } from "./fakes/hid.js";

const MAX_SIZE = 64;

const G2: Model = {
  vendor: "Scubapro",
  product: "G2",
  transports: ["ble", "usbhid"],
};
const EON_STEEL: Model = {
  vendor: "Suunto",
  product: "EON Steel",
  transports: ["ble", "usbhid"],
};

test("opens the device picker at once, for the USB devices of the vendor only", async () => {
  const hid = new FakeHid({ vendorId: 0x1493, productId: 0x0030 }).install();

  const choice = chooseUsbHid(EON_STEEL);

  expect(hid.pickers).toEqual([
    {
      filters: [
        { vendorId: 0x1493, productId: 0x0030 },
        { vendorId: 0x1493, productId: 0x0033 },
        { vendorId: 0x1493, productId: 0x0035 },
        { vendorId: 0x1493, productId: 0x0036 },
      ],
    },
  ]);
  expect((await (await choice).connect()).type).toBe("usbhid");
});

async function open(model = G2) {
  const [vendorId, productId] =
    model === G2 ? [0x2e6c, 0x3201] : [0x1493, 0x0030];
  const hid = new FakeHid({ vendorId, productId }).install();
  const transport = await (await chooseUsbHid(model)).connect();
  return { hid, transport };
}

test("fails clearly when the diver closes the device picker", async () => {
  const hid = new FakeHid({ vendorId: 0x2e6c, productId: 0x3201 }).install();
  hid.closeNextPicker();

  await expect(chooseUsbHid(G2)).rejects.toMatchObject({
    code: "noDiveComputerChosen",
  });
});

test("returns exactly one report per read, queuing those that arrive between reads", async () => {
  const { hid, transport } = await open();
  hid.send(0, fromHex("03aabbcc"));
  hid.send(0, fromHex("01dd0000"));

  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("03aabbcc"));
  hid.send(0, fromHex("02eeff00"));
  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("01dd0000"));
  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("02eeff00"));
});

test("gives up on a device that never opens, and closes it if it opens later", async () => {
  const hid = new FakeHid({ vendorId: 0x2e6c, productId: 0x3201 }).install();
  const goOn = hid.stallOpen();
  const chosen = await chooseUsbHid(G2);
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());

  const failure = expect(chosen.connect()).rejects.toMatchObject({
    reason: "timeout",
  });
  await vi.advanceTimersByTimeAsync(30_000);
  await failure;

  goOn();
  await vi.runAllTimersAsync();
  expect(hid.history).toEqual(["open", "close"]);
});

test("queues a report that arrives while the device is being opened", async () => {
  const hid = new FakeHid({ vendorId: 0x2e6c, productId: 0x3201 }).install();
  hid.onOpen = () => hid.send(0, fromHex("0111"));

  const transport = await (await chooseUsbHid(G2)).connect();

  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0111"));
});

test("puts the number of a report in front of its data, if it has one", async () => {
  const { hid, transport } = await open(EON_STEEL);
  hid.send(0x3f, fromHex("02aabb"));

  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("3f02aabb"));
});

test("sends the first byte as the number of the report, and the rest as its data", async () => {
  const { hid, transport } = await open(EON_STEEL);

  await transport.write(fromHex("3f02aabb"));

  expect(hid.history).toEqual(["open", "report 63: 02aabb"]);
});

test("does not send the zero that stands for a report without a number", async () => {
  const { hid, transport } = await open();

  await transport.write(fromHex("00011b0000"));

  expect(hid.history).toEqual(["open", "report 0: 011b0000"]);
});

test("waits for a report that has not arrived yet", async () => {
  const { hid, transport } = await open();
  transport.setTimeout(1000);

  const read = transport.read(MAX_SIZE);
  setTimeout(() => hid.send(0, fromHex("0101")), 20);

  expect(await read).toEqual(fromHex("0101"));
});

test("times out when no report arrives, and can still read afterwards", async () => {
  const { hid, transport } = await open();
  transport.setTimeout(20);

  await expect(transport.read(MAX_SIZE)).rejects.toMatchObject({
    reason: "timeout",
  });
  hid.send(0, fromHex("0101"));
  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0101"));
});

test("fails a waiting read when it is cancelled, and can still read afterwards", async () => {
  const { hid, transport } = await open();
  transport.setTimeout(60_000);

  const read = transport.read(MAX_SIZE);
  transport.cancelRead();

  await expect(read).rejects.toMatchObject({ reason: "cancelled" });
  hid.send(0, fromHex("0101"));
  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0101"));
});

test("ignores the cancel of a read when none is waiting", async () => {
  const { hid, transport } = await open();
  transport.setTimeout(1000);
  transport.cancelRead();

  const read = transport.read(MAX_SIZE);
  setTimeout(() => hid.send(0, fromHex("0101")), 20);

  expect(await read).toEqual(fromHex("0101"));
});

test("discards queued reports on request", async () => {
  const { hid, transport } = await open();
  transport.setTimeout(20);
  hid.send(0, fromHex("0101"));

  await transport.purgeInput();

  await expect(transport.read(MAX_SIZE)).rejects.toMatchObject({
    reason: "timeout",
  });
});

test("fails a waiting read as soon as the dive computer is unplugged", async () => {
  const { hid, transport } = await open();
  transport.setTimeout(60_000);

  const read = transport.read(MAX_SIZE);
  hid.unplug();

  await expect(read).rejects.toMatchObject({ reason: "disconnected" });
});

test("still returns reports that arrived before the dive computer was unplugged", async () => {
  const { hid, transport } = await open();
  hid.send(0, fromHex("0101"));
  hid.unplug();

  expect(await transport.read(MAX_SIZE)).toEqual(fromHex("0101"));
  await expect(transport.read(MAX_SIZE)).rejects.toMatchObject({
    reason: "disconnected",
  });
});

test("goes on when another device is unplugged", async () => {
  const { hid, transport } = await open();
  transport.setTimeout(1000);

  const read = transport.read(MAX_SIZE);
  hid.unplugOther();
  hid.send(0, fromHex("0101"));

  expect(await read).toEqual(fromHex("0101"));
});

test("fails a write after the dive computer was unplugged, or while it is", async () => {
  const { hid, transport } = await open();

  const write = transport.write(fromHex("00011b"));
  hid.unplug();

  await expect(write).rejects.toMatchObject({ reason: "disconnected" });
  await expect(transport.write(fromHex("00011b"))).rejects.toMatchObject({
    reason: "disconnected",
  });
});

test("closes the device, so that it can be opened again", async () => {
  const { hid, transport } = await open();

  await transport.close();
  const again = await (await chooseUsbHid(G2)).connect();
  hid.send(0, fromHex("0101"));

  expect(hid.history).toEqual(["open", "close", "open"]);
  expect(await again.read(MAX_SIZE)).toEqual(fromHex("0101"));
});

test("does nothing when it is closed after the dive computer was unplugged", async () => {
  const { hid, transport } = await open();
  hid.unplug();

  await transport.close();

  expect(hid.history).toEqual(["open", "unplug"]);
});
