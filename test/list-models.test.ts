import { expect, test } from "vitest";

import { downloadDives, listModels, listTransports } from "../src/index.js";
import {
  ALL_DEVICE_APIS,
  offerDeviceApis,
  removeJspi,
} from "./fakes/browser.js";

async function findModel(vendor: string, product: string) {
  const models = await listModels();
  return models.find(
    (model) => model.vendor === vendor && model.product === product,
  )!;
}

test("lists the Shearwater Peregrine as a Bluetooth Low Energy model", async () => {
  expect(await findModel("Shearwater", "Peregrine")).toMatchObject({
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
])(
  "lists the transports of the $vendor $product",
  async ({ vendor, product, transports }) => {
    expect(await findModel(vendor, product)).toMatchObject({ transports });
  },
);

test("lists a model that only communicates over infrared without any transports", async () => {
  expect(await findModel("Uwatec", "Smart Pro")).toMatchObject({
    transports: [],
  });
});

test("lists no obstacle for a model that this browser can download from", async () => {
  offerDeviceApis("bluetooth");

  expect(await findModel("Shearwater", "Peregrine")).not.toHaveProperty(
    "obstacle",
  );
});

test.each([
  { api: "hid", vendor: "Suunto", product: "EON Steel" },
  { api: "usb", vendor: "Atomic Aquatics", product: "Cobalt" },
  { api: "usb", vendor: "Atomic Aquatics", product: "Cobalt 2" },
] as const)(
  "lists no obstacle for the $vendor $product, whose transport is experimental",
  async ({ api, vendor, product }) => {
    offerDeviceApis(api);

    expect(await findModel(vendor, product)).not.toHaveProperty("obstacle");
  },
);

test.each([
  {
    title: "a Bluetooth model in a browser without device APIs",
    vendor: "Shearwater",
    product: "Peregrine",
    apis: [],
    obstacle: "unsupportedBrowser",
  },
  {
    title: "a Bluetooth model in a browser with only the other device APIs",
    vendor: "Shearwater",
    product: "Peregrine",
    apis: ["serial", "hid", "usb"] as const,
    obstacle: "unsupportedBrowser",
  },
  {
    title: "a USB HID model in a browser with only the other device APIs",
    vendor: "Suunto",
    product: "EON Steel",
    apis: ["bluetooth", "serial", "usb"] as const,
    obstacle: "unsupportedBrowser",
  },
  {
    title: "a serial model in a browser with only the other device APIs",
    vendor: "Suunto",
    product: "Vyper",
    apis: ["bluetooth", "hid", "usb"] as const,
    obstacle: "unsupportedBrowser",
  },
  {
    title: "a Bluetooth model whose Bluetooth service is not known",
    vendor: "Aqualung",
    product: "i330R",
    apis: ALL_DEVICE_APIS,
    obstacle: "unsupportedTransport",
  },
  {
    title:
      "a model that no browser could help with, in one without device APIs",
    vendor: "Uwatec",
    product: "Smart Pro",
    apis: [],
    obstacle: "unsupportedTransport",
  },
  {
    title: "a model that only communicates over infrared",
    vendor: "Uwatec",
    product: "Smart Pro",
    apis: ALL_DEVICE_APIS,
    obstacle: "unsupportedTransport",
  },
])(
  "lists the error that a download fails with as the obstacle for $title",
  async ({ vendor, product, apis, obstacle }) => {
    offerDeviceApis(...apis);

    const model = await findModel(vendor, product);

    expect(model.obstacle).toBe(obstacle);
    await expect(downloadDives(model).next()).rejects.toMatchObject({
      code: obstacle,
    });
  },
);

test("lists no obstacle for a model that only an experimental transport can reach", async () => {
  offerDeviceApis("serial");
  expect(listTransports()).toContainEqual({
    transport: "serial",
    browserSupport: true,
    librarySupport: "experimental",
  });

  expect(await findModel("Suunto", "Vyper")).not.toHaveProperty("obstacle");
});

test("fails clearly in a browser without JSPI", async () => {
  removeJspi();

  await expect(listModels()).rejects.toMatchObject({
    code: "unsupportedBrowser",
  });
});
