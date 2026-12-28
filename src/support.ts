import type { DiveComputerErrorCode } from "./errors.js";
import { assertBrowserSupport } from "./libdivecomputer.js";
import type { Model, Transport } from "./models.js";
import { findBluetoothService } from "./transports/bluetooth-services.js";

/** Whether a transport works, in this browser and in this library. */
export interface TransportSupport {
  transport: Transport;
  /**
   * Whether the current browser has the device API that the transport needs. No
   * browser has one on a page that was not loaded over HTTPS.
   */
  browserSupport: boolean;
  /**
   * How far this library supports the transport, in any browser. `"experimental"`
   * means that it has never been tested with a real dive computer, and `"none"`
   * that it is not available yet. Even with full support, some models cannot be
   * reached: see `obstacle` in `listModels`.
   */
  librarySupport: "full" | "experimental" | "none";
}

/** The properties of `navigator` that hold the device APIs. */
export type DeviceApi = "bluetooth" | "serial" | "hid" | "usb";

interface TransportDetails {
  deviceApi: DeviceApi;
  librarySupport: TransportSupport["librarySupport"];
}

const TRANSPORT_DETAILS: Readonly<Record<Transport, TransportDetails>> = {
  ble: { deviceApi: "bluetooth", librarySupport: "full" },
  serial: { deviceApi: "serial", librarySupport: "none" },
  usbhid: { deviceApi: "hid", librarySupport: "none" },
  usb: { deviceApi: "usb", librarySupport: "none" },
};

/**
 * Lists every transport, and whether it works in the current browser. Throws a
 * `DiveComputerError` if the browser cannot run this library at all, whatever the
 * transport.
 */
export function listTransports(): TransportSupport[] {
  assertBrowserSupport();
  return (Object.keys(TRANSPORT_DETAILS) as Transport[]).map((transport) => ({
    transport,
    browserSupport: hasDeviceApi(transport),
    librarySupport: TRANSPORT_DETAILS[transport].librarySupport,
  }));
}

/** The errors that rule out a download before it starts. */
export type Obstacle = Extract<
  DiveComputerErrorCode,
  "unsupportedBrowser" | "unsupportedTransport"
>;

/**
 * Returns the error that a download from the model would fail with in the current
 * browser, or undefined if it can be attempted.
 */
export function findObstacle(model: Model): Obstacle | undefined {
  const usable = model.transports.filter((transport) =>
    canConnect(model, transport),
  );
  if (usable.length === 0) return "unsupportedTransport";
  return usable.some(hasDeviceApi) ? undefined : "unsupportedBrowser";
}

/** Whether this library can connect to the model over the transport, in any browser. */
function canConnect(model: Model, transport: Transport): boolean {
  if (TRANSPORT_DETAILS[transport].librarySupport === "none") return false;
  return transport !== "ble" || findBluetoothService(model) !== undefined;
}

/** Whether the current browser has the device API that the transport needs. */
export function hasDeviceApi(transport: Transport): boolean {
  return Boolean(
    Reflect.get(navigator, TRANSPORT_DETAILS[transport].deviceApi),
  );
}
