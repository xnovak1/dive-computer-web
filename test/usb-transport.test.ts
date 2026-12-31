import { expect, onTestFinished, test, vi } from "vitest";

import { chooseUsb } from "../src/transports/usb.js";
import { fromHex } from "./fakes/bluetooth.js";
import { COBALT, COBALT_USB } from "./fakes/cobalt.js";
import { FakeUsb } from "./fakes/usb.js";

const PACKET_SIZE = 64;

async function connect() {
  return (await chooseUsb(COBALT)).connect();
}

async function open() {
  const usb = new FakeUsb(COBALT_USB).install();
  return { usb, transport: await connect() };
}

/** Bytes that differ from each other, as far as possible. */
function createData(size: number): Uint8Array {
  return Uint8Array.from({ length: size }, (_, i) => (i * 7) % 251);
}

test("asks for the Cobalt only, which has the same ids as the Cobalt 2", async () => {
  const { usb } = await open();

  expect(usb.pickers).toEqual([
    { filters: [{ vendorId: 0x0471, productId: 0x0888 }] },
  ]);
});

test("claims the interface that libdivecomputer uses", async () => {
  const { usb } = await open();

  expect(usb.history).toEqual(["open", "claim 0"]);
});

test("selects the configuration if the operating system has not", async () => {
  const usb = new FakeUsb(COBALT_USB).install();
  usb.removeConfiguration();

  await connect();

  expect(usb.history).toEqual(["open", "configuration 1", "claim 0"]);
});

test("reads up to the end of what the dive computer sends", async () => {
  const { usb, transport } = await open();
  const data = createData(3 * PACKET_SIZE + 10);
  usb.send(data);

  expect(await transport.read(8192)).toEqual(data);
});

test("reads no more than the requested size, and keeps the rest", async () => {
  const { usb, transport } = await open();
  const data = createData(8192 + 100);
  usb.send(data);

  expect(await transport.read(8192)).toEqual(data.slice(0, 8192));
  expect(await transport.read(8192)).toEqual(data.slice(8192));
});

test("keeps packets in the order they were sent, in whatever order the browser reports them", async () => {
  const { usb, transport } = await open();
  usb.reportsInReverse = true;
  const data = createData(3 * PACKET_SIZE + 10);

  const read = transport.read(8192);
  usb.send(data);

  expect(await read).toEqual(data);
});

test("an empty packet ends the data when the last packet was full", async () => {
  const { usb, transport } = await open();
  const data = createData(8192);
  usb.send(data, { endWithEmptyPacket: true });

  expect(await transport.read(8192)).toEqual(data);
  expect(await transport.read(8192)).toEqual(new Uint8Array());
});

test("waits for data that has not arrived yet", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(1000);

  const read = transport.read(16);
  setTimeout(() => usb.send(createData(16)), 20);

  expect(await read).toEqual(createData(16));
});

test("a read that timed out does not lose what arrives later", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(20);

  await expect(transport.read(8192)).rejects.toMatchObject({
    reason: "timeout",
  });
  const data = createData(200);
  usb.send(data);
  expect(await transport.read(8192)).toEqual(data);
});

test("a read that timed out hands over what arrived in time", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(20);
  const data = createData(3 * PACKET_SIZE);
  usb.send(data);

  // Nothing tells that the data has ended.
  await expect(transport.read(8192)).rejects.toMatchObject({
    reason: "timeout",
    received: data,
  });
  usb.send([1, 2]);
  expect(await transport.read(8192)).toEqual(Uint8Array.from([1, 2]));
});

test("waits forever with a negative timeout", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(20);
  transport.setTimeout(-1);

  const read = transport.read(16);
  setTimeout(() => usb.send(createData(16)), 100);

  expect(await read).toEqual(createData(16));
});

test("a read that is cancelled fails at once, and does not lose what arrives later", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(60_000);
  usb.send(createData(PACKET_SIZE));

  const read = transport.read(8192);
  setTimeout(() => transport.cancelRead(), 20);

  await expect(read).rejects.toMatchObject({
    reason: "cancelled",
    received: createData(PACKET_SIZE),
  });
  const next = transport.read(8192);
  setTimeout(() => usb.send([1, 2]), 20);
  expect(await next).toEqual(Uint8Array.from([1, 2]));
});

test("ignores the cancel of a read when none is waiting", async () => {
  const { usb, transport } = await open();
  usb.send([1, 2]);
  await transport.read(8192);
  transport.cancelRead();

  const read = transport.read(8192);
  setTimeout(() => usb.send([3, 4]), 20);

  expect(await read).toEqual(Uint8Array.from([3, 4]));
});

test("discards on request what arrived but was not read", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(20);
  await expect(transport.read(8192)).rejects.toMatchObject({
    reason: "timeout",
  });
  usb.send(createData(200));
  await transport.sleep(20);

  await transport.purgeInput();

  usb.send([1, 2]);
  expect(await transport.read(8192)).toEqual(Uint8Array.from([1, 2]));
});

test("sends bytes to the dive computer", async () => {
  const { usb, transport } = await open();

  await transport.write(fromHex("0102ff"));

  expect(usb.history.at(-1)).toBe("write 0102ff");
});

test("sends a control request without data", async () => {
  const { usb, transport } = await open();

  // How libdivecomputer asks the Cobalt for its version.
  await transport.usb!.controlWrite(fromHex("4001000000000000"));

  expect(usb.history.at(-1)).toBe("control vendor device 1 0 0");
});

test("sends every part of a control request", async () => {
  const { usb, transport } = await open();

  await transport.usb!.controlWrite(fromHex("210a341278560200aabb"));

  expect(usb.history.at(-1)).toBe(
    `control class interface 10 ${0x1234} ${0x5678} aabb`,
  );
});

test("a control request that is never answered times out", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(20);
  const goOn = usb.stallNextOperation();
  onTestFinished(goOn);

  await expect(
    transport.usb!.controlWrite(fromHex("4001000000000000")),
  ).rejects.toMatchObject({ reason: "timeout" });
});

test.each(["stall", "babble"] as const)(
  "fails a write and a control request that end with %s",
  async (status) => {
    const { usb, transport } = await open();

    usb.nextOutStatus = status;
    await expect(transport.write(fromHex("01"))).rejects.toThrow(status);
    usb.nextOutStatus = status;
    await expect(
      transport.usb!.controlWrite(fromHex("4001000000000000")),
    ).rejects.toThrow(status);
  },
);

test("fails a read when the dive computer refuses to send data", async () => {
  const { usb, transport } = await open();

  const read = transport.read(16);
  usb.stallInput();

  await expect(read).rejects.toThrow("stall");
});

test("fails a waiting read as soon as the dive computer is unplugged", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(60_000);
  usb.send(createData(PACKET_SIZE));

  const read = transport.read(8192);
  setTimeout(() => usb.unplug(), 20);

  await expect(read).rejects.toMatchObject({
    reason: "disconnected",
    received: createData(PACKET_SIZE),
  });
});

test("fails everything after the dive computer was unplugged, except closing", async () => {
  const { usb, transport } = await open();
  usb.unplug();

  const disconnected = { reason: "disconnected" };
  await expect(transport.read(16)).rejects.toMatchObject(disconnected);
  await expect(transport.write(fromHex("01"))).rejects.toMatchObject(
    disconnected,
  );
  await expect(
    transport.usb!.controlWrite(fromHex("4001000000000000")),
  ).rejects.toMatchObject(disconnected);
  await transport.close();
});

test("closing ends the requests that no read is waiting for any more", async () => {
  const { usb, transport } = await open();
  transport.setTimeout(20);
  await expect(transport.read(16)).rejects.toMatchObject({
    reason: "timeout",
  });

  await transport.close();
  expect(usb.history.at(-1)).toBe("close");

  // Otherwise they would take the data of the next connection.
  const next = await connect();
  usb.send([1, 2]);
  expect(await next.read(16)).toEqual(Uint8Array.from([1, 2]));
});

test("tells when the diver closes the device picker", async () => {
  new FakeUsb(COBALT_USB).install().closeNextPicker();

  await expect(chooseUsb(COBALT)).rejects.toMatchObject({
    code: "noDiveComputerChosen",
  });
});

test.each([
  { title: "interface", changes: { interfaceNumber: 1 } },
  { title: "endpoint", changes: { endpointIn: 1 } },
])(
  "closes a device without the expected $title",
  async ({ title, changes }) => {
    const usb = new FakeUsb({ ...COBALT_USB, ...changes }).install();

    await expect(connect()).rejects.toThrow(title);
    expect(usb.opened).toBe(false);
  },
);

test("gives up on a connection that is never opened, and closes it if it opens later", async () => {
  const usb = new FakeUsb(COBALT_USB).install();
  const goOn = usb.stallNextOperation();
  const chosen = await chooseUsb(COBALT);
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());

  const failure = expect(chosen.connect()).rejects.toMatchObject({
    reason: "timeout",
  });
  await vi.advanceTimersByTimeAsync(30_000);
  await failure;

  goOn();
  await vi.runAllTimersAsync();
  expect(usb.opened).toBe(false);
  expect(usb.history.at(-1)).toBe("close");
});

test("discards what the dive computer still had to send from an earlier download", async () => {
  const usb = new FakeUsb(COBALT_USB).install();
  usb.send(createData(10_000));
  setTimeout(() => usb.send(createData(10_000)), 50);

  const transport = await connect();
  usb.send([1, 2]);

  expect(await transport.read(16)).toEqual(Uint8Array.from([1, 2]));
});
