import type { Model } from "../models.js";

/** What Web Bluetooth has to know about a dive computer before connecting. */
export interface BluetoothService {
  service: string;
  /** The characteristic that takes the messages to the dive computer. */
  write: string;
  /** The characteristic that sends the replies. */
  notify: string;
  /** What the names of matching devices start with. */
  namePrefixes: readonly string[];
}

/** The Bluetooth services by vendor. libdivecomputer does not contain them. */
const SERVICES: Readonly<Record<string, BluetoothService>> = {
  // Confirmed on a real Peregrine. The names are from libdivecomputer's
  // dc_filter_shearwater.
  Shearwater: {
    service: "fe25c237-0ece-443c-b0aa-e02033e7029d",
    write: "27b7570b-359e-45a3-91bb-cf7e70049bd2",
    notify: "27b7570b-359e-45a3-91bb-cf7e70049bd2",
    namePrefixes: ["Petrel", "NERD", "Perdix", "Teric", "Peregrine", "Tern"],
  },
};

/** Returns undefined if the model cannot be reached over Bluetooth. */
export function findBluetoothService(
  model: Model,
): BluetoothService | undefined {
  return model.transports.includes("ble") ? SERVICES[model.vendor] : undefined;
}
