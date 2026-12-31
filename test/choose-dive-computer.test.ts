import { expect, test } from "vitest";

import type { Model } from "../src/index.js";
import { chooseDiveComputer } from "../src/support.js";
import { FakeBluetooth } from "./fakes/bluetooth.js";
import {
  ALL_DEVICE_APIS,
  offerDeviceApis,
  removeWebBluetooth,
} from "./fakes/browser.js";
import { COBALT, COBALT_USB } from "./fakes/cobalt.js";
import { FakeHid } from "./fakes/hid.js";
import { PEREGRINE, PEREGRINE_BLUETOOTH } from "./fakes/peregrine.js";
import { FakeSerial } from "./fakes/serial.js";
import { FakeUsb } from "./fakes/usb.js";

/** Can be reached over both, and libdivecomputer names serial first. */
const PETREL_2 = {
  vendor: "Shearwater",
  product: "Petrel 2",
  transports: ["serial", "ble"],
} satisfies Model;

test("opens the device picker at once, while the user action still counts", async () => {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();

  const choice = chooseDiveComputer(PEREGRINE);

  expect(bluetooth.pickers).toHaveLength(1);
  const transport = await (await choice).connect();
  expect(transport.type).toBe("ble");
});

test("opens the picker for USB HID devices for a model whose Bluetooth service is not known", async () => {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();
  const hid = new FakeHid({ vendorId: 0x1493, productId: 0x0030 }).install();

  const choice = chooseDiveComputer({
    vendor: "Suunto",
    product: "EON Steel",
    transports: ["ble", "usbhid"],
  });

  // At once, while the user action still counts.
  expect(hid.pickers).toHaveLength(1);
  expect(bluetooth.pickers).toEqual([]);
  expect((await (await choice).connect()).type).toBe("usbhid");
});

test("prefers Bluetooth over serial", async () => {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();
  const serial = new FakeSerial().install();

  await chooseDiveComputer(PETREL_2);

  expect(bluetooth.pickers).toHaveLength(1);
  expect(serial.pickers).toEqual([]);
});

test("opens the picker for serial ports in a browser without Web Bluetooth", async () => {
  removeWebBluetooth();
  const serial = new FakeSerial().install();

  const choice = chooseDiveComputer(PETREL_2);

  // At once, while the user action still counts.
  expect(serial.pickers).toHaveLength(1);
  expect((await (await choice).connect()).type).toBe("serial");
});

test("opens the picker for serial ports for a model whose Bluetooth service is not known", async () => {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();
  const serial = new FakeSerial().install();

  const choice = chooseDiveComputer({
    vendor: "Heinrichs Weikamp",
    product: "OSTC 4",
    transports: ["ble", "serial"],
  });

  expect(serial.pickers).toHaveLength(1);
  expect(bluetooth.pickers).toEqual([]);
  expect((await (await choice).connect()).type).toBe("serial");
});

test("opens the picker for USB devices for a Cobalt", async () => {
  const usb = new FakeUsb(COBALT_USB).install();

  const choice = chooseDiveComputer(COBALT);

  // At once, while the user action still counts.
  expect(usb.pickers).toHaveLength(1);
  expect((await (await choice).connect()).type).toBe("usb");
});

test("prefers Bluetooth over USB", async () => {
  offerDeviceApis(...ALL_DEVICE_APIS);
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();

  await chooseDiveComputer({ ...PEREGRINE, transports: ["usb", "ble"] });

  expect(bluetooth.pickers).toHaveLength(1);
});

test("refuses a model without a transport, without opening the device picker", async () => {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();
  const serial = new FakeSerial().install();

  await expect(
    chooseDiveComputer({
      vendor: "Uwatec",
      product: "Smart Pro",
      transports: [],
    }),
  ).rejects.toMatchObject({ code: "unsupportedTransport" });
  expect(bluetooth.pickers).toEqual([]);
  expect(serial.pickers).toEqual([]);
});
