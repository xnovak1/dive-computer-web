import { expect, test } from "vitest";

import { listModels } from "../src/index.js";
import { removeJspi } from "./fakes/browser.js";

test("lists the Shearwater Peregrine as a Bluetooth Low Energy model", async () => {
  const models = await listModels();

  expect(models).toContainEqual({
    vendor: "Shearwater",
    product: "Peregrine",
    transports: ["ble"],
  });
});

test.each([
  { vendor: "Suunto", product: "Vyper", transports: ["serial"] },
  { vendor: "Suunto", product: "EON Steel", transports: ["ble", "usbhid"] },
  { vendor: "Atomic Aquatics", product: "Cobalt", transports: ["usb"] },
  {
    vendor: "Heinrichs Weikamp",
    product: "OSTC 4",
    transports: ["ble", "serial"],
  },
])("lists the transports of the $vendor $product", async (model) => {
  expect(await listModels()).toContainEqual(model);
});

test("lists a model that only communicates over infrared without any transports", async () => {
  expect(await listModels()).toContainEqual({
    vendor: "Uwatec",
    product: "Smart Pro",
    transports: [],
  });
});

test("fails clearly in a browser without JSPI", async () => {
  removeJspi();

  await expect(listModels()).rejects.toMatchObject({
    code: "unsupportedBrowser",
  });
});
