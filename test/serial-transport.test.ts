import { expect, onTestFinished, test, vi } from "vitest";

import type { SerialSettings } from "../src/transport.js";
import { chooseSerial } from "../src/transports/serial.js";
import { fromHex } from "./fakes/bluetooth.js";
import { FakeSerial } from "./fakes/serial.js";

/** 2400 baud, 8 data bits, odd parity, 1 stop bit: what the Suunto Vyper uses. */
const VYPER_SETTINGS: SerialSettings = {
  baudRate: 2400,
  dataBits: 8,
  parity: "odd",
  stopBits: 1,
  flowControl: "none",
};

type Opened = Awaited<ReturnType<typeof connect>>;

async function connect() {
  const serial = new FakeSerial().install();
  const transport = await (await chooseSerial()).connect();
  return { serial, transport, line: transport.serial! };
}

async function open() {
  const connected = await connect();
  await connected.line.configure(VYPER_SETTINGS);
  return connected;
}

test("lets the diver choose from all serial ports", async () => {
  const { serial, transport } = await connect();

  // libdivecomputer does not know which cables belong to a model.
  expect(serial.pickers).toEqual([undefined]);
  expect(transport.type).toBe("serial");
});

test("opens the port with the first settings, and not before", async () => {
  const { serial, line } = await connect();
  expect(serial.history).toEqual([]);

  await line.configure({
    baudRate: 9600,
    dataBits: 7,
    parity: "even",
    stopBits: 2,
    flowControl: "hardware",
  });

  expect(serial.history).toEqual(["open 9600 7 even 2 hardware"]);
});

test("tells when the port cannot be opened", async () => {
  const { serial, line } = await connect();
  serial.failNextConnection();

  await expect(line.configure(VYPER_SETTINGS)).rejects.toMatchObject({
    reason: "notOpened",
    cause: { name: "NetworkError" },
  });
});

test("gives up on a port that never opens, and closes it if it opens later", async () => {
  const { serial, line } = await connect();
  const goOn = serial.stallNextConnection();
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());

  const failure = expect(line.configure(VYPER_SETTINGS)).rejects.toMatchObject({
    reason: "notOpened",
    cause: { reason: "timeout" },
  });
  await vi.advanceTimersByTimeAsync(30_001);
  await failure;

  goOn();
  await vi.runAllTimersAsync();
  expect(serial.history).toEqual(["open 2400 8 odd 1 none", "close"]);
});

test("fails clearly when the diver chooses no port", async () => {
  new FakeSerial().install().closeNextPicker();

  await expect(chooseSerial()).rejects.toMatchObject({
    code: "noDiveComputerChosen",
  });
});

test("closes the port", async () => {
  const { serial, transport } = await open();

  await transport.close();

  expect(serial.history.at(-1)).toBe("close");
});

test("has nothing to close if the port was never opened", async () => {
  const { serial, transport } = await connect();

  await transport.close();

  expect(serial.history).toEqual([]);
});

test("reads exactly as many bytes as asked for, however they arrive", async () => {
  const { serial, transport } = await open();
  transport.setTimeout(1000);

  const read = transport.read(4);
  serial.send(fromHex("01"));
  setTimeout(() => serial.send(fromHex("0203040506")), 20);

  expect(await read).toEqual(fromHex("01020304"));
  expect(await transport.read(1)).toEqual(fromHex("05"));
  expect(await transport.read(1)).toEqual(fromHex("06"));
});

test("times out with the bytes that arrived, and can still read afterwards", async () => {
  const { serial, transport } = await open();
  transport.setTimeout(50);
  serial.send(fromHex("0102"));

  await expect(transport.read(4)).rejects.toMatchObject({
    reason: "timeout",
    received: fromHex("0102"),
  });
  serial.send(fromHex("03040506"));
  expect(await transport.read(4)).toEqual(fromHex("03040506"));
});

test("times out without any bytes when nothing arrives", async () => {
  const { transport } = await open();
  transport.setTimeout(20);

  await expect(transport.read(4)).rejects.toMatchObject({
    reason: "timeout",
    received: new Uint8Array(),
  });
});

test("limits the time for all bytes of a read, not for each", async () => {
  const { serial, transport } = await open();
  transport.setTimeout(100);
  const timer = setInterval(() => serial.send(fromHex("aa")), 30);

  const start = performance.now();
  await expect(transport.read(100)).rejects.toMatchObject({
    reason: "timeout",
  });

  clearInterval(timer);
  expect(performance.now() - start).toBeLessThan(200);
});

test("waits forever with a negative timeout", async () => {
  const { serial, transport } = await open();
  transport.setTimeout(-1);

  const read = transport.read(1);
  setTimeout(() => serial.send(fromHex("01")), 100);

  expect(await read).toEqual(fromHex("01"));
});

test("fails a waiting read when it is cancelled, and can still read afterwards", async () => {
  const { serial, transport } = await open();
  transport.setTimeout(60_000);

  const read = transport.read(1);
  transport.cancelRead();

  await expect(read).rejects.toMatchObject({ reason: "cancelled" });
  serial.send(fromHex("01"));
  expect(await transport.read(1)).toEqual(fromHex("01"));
});

test("ignores the cancel of a read when none is waiting", async () => {
  const { serial, transport } = await open();
  transport.setTimeout(1000);
  transport.cancelRead();

  serial.send(fromHex("01"));

  expect(await transport.read(1)).toEqual(fromHex("01"));
});

test("purging discards what arrived before, but not what arrives after", async () => {
  const { serial, transport } = await open();
  transport.setTimeout(20);
  serial.send(fromHex("0102"));
  expect(await transport.read(1)).toEqual(fromHex("01"));
  // The browser has these, but the page has not taken them yet.
  serial.send(fromHex("0304"));

  await transport.purgeInput();
  serial.send(fromHex("0506"));

  expect(await transport.read(2)).toEqual(fromHex("0506"));
  await expect(transport.read(1)).rejects.toMatchObject({ reason: "timeout" });
});

test.each(["ParityError", "BreakError", "FramingError", "BufferOverrunError"])(
  "goes on reading after a %s on the line",
  async (name) => {
    const { serial, transport } = await open();
    transport.setTimeout(1000);
    const read = transport.read(2);
    serial.send(fromHex("01"));

    await transport.sleep(20);
    serial.disturb(name);
    await transport.sleep(20);
    serial.send(fromHex("02"));

    // libdivecomputer notices the lost byte by its checksums or timeouts.
    expect(await read).toEqual(fromHex("0102"));
  },
);

test.each([
  {
    title: "the cable is pulled out",
    lose: (serial: FakeSerial) => serial.unplug(),
  },
  {
    title: "the browser cannot read any more",
    lose: (serial: FakeSerial) => serial.disturb("UnknownError"),
  },
])("fails a waiting read as soon as $title", async ({ lose }) => {
  const { serial, transport } = await open();
  transport.setTimeout(60_000);

  const read = transport.read(2);
  serial.send(fromHex("01"));
  setTimeout(() => lose(serial), 20);

  await expect(read).rejects.toMatchObject({
    reason: "disconnected",
    received: fromHex("01"),
  });
});

test("still returns bytes that arrived before the cable was pulled out", async () => {
  const { serial, transport } = await open();
  serial.send(fromHex("0102"));
  await transport.sleep(20);
  serial.unplug();

  expect(await transport.read(2)).toEqual(fromHex("0102"));
  await expect(transport.read(1)).rejects.toMatchObject({
    reason: "disconnected",
  });
});

test("polling waits for a byte, with its own timeout, and leaves it there", async () => {
  const { serial, transport, line } = await open();
  transport.setTimeout(60_000);
  await expect(line.poll(20)).rejects.toMatchObject({ reason: "timeout" });

  const poll = line.poll(1000);
  setTimeout(() => serial.send(fromHex("01")), 20);
  await poll;
  await line.poll(0);

  expect(await transport.read(1)).toEqual(fromHex("01"));
});

test("a cancel also ends polling", async () => {
  const { transport, line } = await open();

  const poll = line.poll(60_000);
  transport.cancelRead();

  await expect(poll).rejects.toMatchObject({ reason: "cancelled" });
});

test("a write settles once the bytes have been sent, and not when the browser has them", async () => {
  const { serial, transport } = await open();

  // Drivers change RTS right after a write, or count the time from then.
  await transport.write(fromHex("0102"));
  expect(serial.history.at(-1)).toBe("write 0102");
  await transport.write(fromHex("03"));
  expect(serial.history.at(-1)).toBe("write 03");
});

test("changes one signal without touching the others", async () => {
  const { serial, line } = await open();

  await line.setSignals({ requestToSend: false });
  expect(serial.lines).toEqual({
    dataTerminalReady: true,
    requestToSend: false,
    break: false,
  });
  await line.setSignals({ break: true });
  await line.setSignals({ dataTerminalReady: false });

  expect(serial.lines).toEqual({
    dataTerminalReady: false,
    requestToSend: false,
    break: true,
  });
});

test("opens the port again for other settings, with the signals as they were", async () => {
  const { serial, transport, line } = await open();
  await line.setSignals({ dataTerminalReady: true });
  await line.setSignals({ requestToSend: false });
  serial.send(fromHex("01"));
  await transport.sleep(20);

  await line.configure({ ...VYPER_SETTINGS, baudRate: 115_200 });

  expect(serial.history.slice(-3)).toEqual([
    "close",
    "open 115200 8 odd 1 none",
    'signals {"dataTerminalReady":true,"requestToSend":false}',
  ]);
  // The operating system also keeps what arrived when only the settings change.
  serial.send(fromHex("02"));
  transport.setTimeout(1000);
  expect(await transport.read(2)).toEqual(fromHex("0102"));
  await transport.write(fromHex("03"));
  expect(serial.history.at(-1)).toBe("write 03");
});

test("opens the port again if no signal was set yet", async () => {
  const { serial, line } = await open();

  await line.configure({ ...VYPER_SETTINGS, parity: "none" });

  expect(serial.history).toEqual([
    "open 2400 8 odd 1 none",
    "close",
    "open 2400 8 none 1 none",
  ]);
});

test("gives a cable that lost its power time to start again", async () => {
  const { serial, line } = await open();
  let opened = 0;
  serial.beforeOpen = () => void (opened = performance.now());

  await line.configure({ ...VYPER_SETTINGS, baudRate: 115_200 });

  // As long as libdivecomputer waits after it has switched DTR on.
  expect(performance.now() - opened).toBeGreaterThan(95);
});

test("ignores what a cable sends while it starts again", async () => {
  const { serial, transport, line } = await open();
  transport.setTimeout(1000);
  serial.send(fromHex("01"));
  await transport.sleep(20);
  serial.beforeOpen = () => {
    setTimeout(() => serial.send(fromHex("00")), 20);
  };

  await line.configure({ ...VYPER_SETTINGS, baudRate: 115_200 });

  serial.send(fromHex("02"));
  expect(await transport.read(2)).toEqual(fromHex("0102"));
});

test("leaves the port open when the settings stay the same", async () => {
  const { serial, line } = await open();

  await line.configure({ ...VYPER_SETTINGS });

  expect(serial.history).toEqual(["open 2400 8 odd 1 none"]);
});

test.each([
  {
    title: "a write",
    act: ({ transport }: Opened) => transport.write(fromHex("01")),
  },
  {
    title: "changing a signal",
    act: ({ line }: Opened) => line.setSignals({ break: true }),
  },
  {
    title: "other settings",
    act: ({ line }: Opened) =>
      line.configure({ ...VYPER_SETTINGS, baudRate: 9600 }),
  },
])(
  "$title fails when the cable is pulled out before or meanwhile, and closing does not",
  async ({ act }) => {
    const before = await open();
    before.serial.unplug();
    await expect(act(before)).rejects.toMatchObject({ reason: "disconnected" });
    await before.transport.close();

    const meanwhile = await open();
    const action = act(meanwhile);
    meanwhile.serial.unplug();
    await expect(action).rejects.toMatchObject({ reason: "disconnected" });
    await meanwhile.transport.close();
  },
);

test("the port can be used again after the cable was pulled out", async () => {
  const { serial, transport } = await open();
  serial.unplug();
  await transport.close();
  serial.plugIn();

  const next = await (await chooseSerial()).connect();
  await next.serial!.configure(VYPER_SETTINGS);
  await next.write(fromHex("01"));

  expect(serial.history.at(-1)).toBe("write 01");
});
