import { expect, test } from "vitest";

import { listTransports } from "../src/index.js";
import {
  ALL_DEVICE_APIS,
  offerDeviceApis,
  removeJspi,
} from "./fakes/browser.js";

function supportedByBrowser() {
  return listTransports()
    .filter(({ browserSupport }) => browserSupport)
    .map(({ transport }) => transport);
}

test("reports every transport in a browser with all device APIs", () => {
  offerDeviceApis(...ALL_DEVICE_APIS);

  expect(supportedByBrowser()).toEqual(["ble", "serial", "usbhid", "usb"]);
});

test.each([
  { api: "bluetooth", transport: "ble" },
  { api: "serial", transport: "serial" },
  { api: "hid", transport: "usbhid" },
  { api: "usb", transport: "usb" },
] as const)(
  "reports only $transport in a browser with only navigator.$api",
  ({ api, transport }) => {
    offerDeviceApis(api);

    expect(supportedByBrowser()).toEqual([transport]);
  },
);

test("reports no transport in a browser without device APIs", () => {
  offerDeviceApis();

  expect(supportedByBrowser()).toEqual([]);
});

test("tells how far the library supports each transport", () => {
  expect(listTransports()).toMatchObject([
    { transport: "ble", librarySupport: "full" },
    { transport: "serial", librarySupport: "experimental" },
    { transport: "usbhid", librarySupport: "experimental" },
    { transport: "usb", librarySupport: "experimental" },
  ]);
});

test("fails clearly in a browser without JSPI, even with all device APIs", () => {
  offerDeviceApis(...ALL_DEVICE_APIS);
  removeJspi();

  expect(() => listTransports()).toThrow(
    expect.objectContaining({ code: "unsupportedBrowser" }) as Error,
  );
});
