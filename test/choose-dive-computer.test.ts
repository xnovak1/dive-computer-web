import { expect, test } from "vitest";

import type { Model } from "../src/index.js";
import { chooseDiveComputer } from "../src/support.js";
import { FakeBluetooth } from "./fakes/bluetooth.js";
import { ALL_DEVICE_APIS, offerDeviceApis } from "./fakes/browser.js";
import { PEREGRINE, PEREGRINE_BLUETOOTH } from "./fakes/peregrine.js";

test("opens the device picker at once, while the user action still counts", async () => {
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();

  const choice = chooseDiveComputer(PEREGRINE);

  expect(bluetooth.pickers).toHaveLength(1);
  const transport = await (await choice).connect();
  expect(transport.type).toBe("ble");
});

test("skips a transport that the library does not support", async () => {
  offerDeviceApis(...ALL_DEVICE_APIS);
  const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();

  await chooseDiveComputer({ ...PEREGRINE, transports: ["usb", "ble"] });

  expect(bluetooth.pickers).toHaveLength(1);
});

test.each([
  { vendor: "Suunto", product: "EON Steel", transports: ["ble", "usbhid"] },
  { vendor: "Shearwater", product: "Predator", transports: ["serial"] },
] satisfies Model[])(
  "refuses the $vendor $product without opening the device picker",
  async (model) => {
    const bluetooth = new FakeBluetooth(PEREGRINE_BLUETOOTH).install();

    await expect(chooseDiveComputer(model)).rejects.toMatchObject({
      code: "unsupportedTransport",
    });
    expect(bluetooth.pickers).toEqual([]);
  },
);
