import { listModels, type Model, type Transport } from "../src/index.js";

const TRANSPORT_NAMES: Record<Transport, string> = {
  ble: "Bluetooth Low Energy",
  serial: "Serial",
  usbhid: "USB HID",
  usb: "USB",
};

const status = document.querySelector("#status")!;
const rows = document.querySelector("#models")!;

try {
  const models = await listModels();
  rows.append(...models.map(createRow));
  status.textContent = `${models.length} models`;
} catch (error) {
  status.textContent = `Could not load the models: ${String(error)}`;
}

function createRow(model: Model): HTMLTableRowElement {
  const row = document.createElement("tr");
  const transports = model.transports.map((name) => TRANSPORT_NAMES[name]);
  for (const text of [
    model.vendor,
    model.product,
    transports.join(", ") || "None available",
  ]) {
    row.insertCell().textContent = text;
  }
  return row;
}
