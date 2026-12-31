import { DiveComputerError, type DiveComputerErrorCode } from "./errors.js";
import { assertBrowserSupport } from "./libdivecomputer.js";
import type { Model, Transport } from "./models.js";
import type { ChosenDiveComputer } from "./transport.js";
import { findBluetoothService } from "./transports/bluetooth-services.js";
import { chooseBluetooth } from "./transports/bluetooth.js";
import { chooseSerial } from "./transports/serial.js";
import { findUsbHidIds, findUsbIds } from "./transports/usb-ids.js";
import { chooseUsb } from "./transports/usb.js";
import { chooseUsbHid } from "./transports/usbhid.js";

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

type TransportDetails = {
  /** What error messages call the transport and its device API. */
  name: string;
  deviceApiName: string;
  deviceApi: DeviceApi;
} & (
  | { librarySupport: "none" }
  | {
      librarySupport: "full" | "experimental";
      /**
       * Whether the library knows how to reach the model, which has this transport. If
       * absent, it always does.
       */
      canReach?: (model: Model) => boolean;
      /**
       * Lets the diver choose a dive computer in the browser's device picker. Only
       * called for a model that can be reached, in a browser with the device API.
       * Must not await anything before it opens the picker, because browsers only
       * show that shortly after a user action.
       */
      choose: (model: Model) => Promise<ChosenDiveComputer>;
    }
);

/** Everything that depends on the transport, the preferred transport first. */
const TRANSPORT_DETAILS: Readonly<Record<Transport, TransportDetails>> = {
  ble: {
    name: "Bluetooth",
    deviceApiName: "Web Bluetooth",
    deviceApi: "bluetooth",
    librarySupport: "full",
    canReach: (model) => findBluetoothService(model) !== undefined,
    choose: chooseBluetooth,
  },
  serial: {
    name: "serial",
    deviceApiName: "Web Serial",
    deviceApi: "serial",
    librarySupport: "experimental",
    choose: chooseSerial,
  },
  usbhid: {
    name: "USB HID",
    deviceApiName: "WebHID",
    deviceApi: "hid",
    librarySupport: "experimental",
    canReach: (model) => findUsbHidIds(model) !== undefined,
    choose: chooseUsbHid,
  },
  usb: {
    name: "USB",
    deviceApiName: "WebUSB",
    deviceApi: "usb",
    librarySupport: "experimental",
    canReach: (model) => findUsbIds(model) !== undefined,
    choose: chooseUsb,
  },
};

const TRANSPORTS = Object.keys(TRANSPORT_DETAILS) as Transport[];

/**
 * Lists every transport, and whether it works in the current browser. Throws a
 * `DiveComputerError` if the browser cannot run this library at all, whatever the
 * transport.
 */
export function listTransports(): TransportSupport[] {
  assertBrowserSupport();
  return TRANSPORTS.map((transport) => ({
    transport,
    browserSupport: hasDeviceApi(TRANSPORT_DETAILS[transport]),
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
  return selectTransport(model).obstacle;
}

/**
 * Lets the diver choose a dive computer, over the preferred transport of those
 * that work for the model in the current browser. Fails with the obstacle if none
 * does. Must be called during a user action.
 */
export async function chooseDiveComputer(
  model: Model,
): Promise<ChosenDiveComputer> {
  const selection = selectTransport(model);
  if (selection.obstacle) {
    throw new DiveComputerError(selection.obstacle, selection.message);
  }
  return selection.choose(model);
}

type Selection =
  | {
      obstacle?: undefined;
      choose: (model: Model) => Promise<ChosenDiveComputer>;
    }
  | { obstacle: Obstacle; message: string };

/**
 * Finds the transports over which this library can reach the model, the preferred one
 * first. Each also needs a browser with its device API.
 */
export function findReachableTransports(model: Model) {
  return listAvailableTransports().filter(
    ({ transport, canReach }) =>
      model.transports.includes(transport) && (canReach?.(model) ?? true),
  );
}

function listAvailableTransports() {
  return TRANSPORTS.map((transport) => ({
    transport,
    ...TRANSPORT_DETAILS[transport],
  })).filter((details) => details.librarySupport !== "none");
}

/** Selects the transport for a download from the model, or tells why there is none. */
function selectTransport(model: Model): Selection {
  const reachable = findReachableTransports(model);
  if (reachable.length === 0) {
    const names = listAvailableTransports()
      .map(({ name }) => name)
      .join(" or ");
    return {
      obstacle: "unsupportedTransport",
      message: `${names} is not available for the ${model.vendor} ${model.product}`,
    };
  }
  const selected = reachable.find(hasDeviceApi);
  if (!selected) {
    const names = reachable
      .map(({ deviceApiName }) => deviceApiName)
      .join(" or ");
    return {
      obstacle: "unsupportedBrowser",
      message: `This browser does not support ${names}, or the page was not loaded over HTTPS`,
    };
  }
  return { choose: selected.choose };
}

/** Whether the current browser has the device API that the transport needs. */
function hasDeviceApi({ deviceApi }: Pick<TransportDetails, "deviceApi">) {
  return Boolean(Reflect.get(navigator, deviceApi));
}
