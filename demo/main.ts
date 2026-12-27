import { asyncifyBridge } from "../src/bridges/asyncify.js";
import type { Bridge } from "../src/bridges/bridge.js";
import { jspiBridge } from "../src/bridges/jspi.js";
import { downloadThrough } from "../src/download.js";
import { listModels, type Model, type Transport } from "../src/index.js";
import { record, type Recording } from "../src/recording.js";
import { chooseBluetooth } from "../src/transports/bluetooth.js";
import { createDiveItem } from "./dive-item.js";

const TRANSPORT_NAMES: Record<Transport, string> = {
  ble: "Bluetooth Low Energy",
  serial: "Serial",
  usbhid: "USB HID",
  usb: "USB",
};

const BRIDGES: Record<string, Bridge> = {
  JSPI: jspiBridge,
  Asyncify: asyncifyBridge,
};

const status = document.querySelector("#status")!;
const rows = document.querySelector("#models")!;
const downloadStatus = document.querySelector("#download-status")!;
const diveList = document.querySelector("#dives")!;
const recordOption = document.querySelector<HTMLInputElement>("#record")!;
const maxDivesInput = document.querySelector<HTMLInputElement>("#max-dives")!;
const bridgeSelect = document.querySelector<HTMLSelectElement>("#bridge")!;
const recordingSection = document.querySelector<HTMLElement>("#recording")!;
const recordingLink =
  document.querySelector<HTMLAnchorElement>("#save-recording")!;

bridgeSelect.append(...Object.keys(BRIDGES).map((name) => new Option(name)));
recordOption.onchange = () => setControlsDisabled(false);
// Browsers can restore the checkbox when the page is reloaded.
setControlsDisabled(false);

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
  const downloadCell = row.insertCell();
  if (model.transports.includes("ble")) {
    const button = document.createElement("button");
    button.textContent = "Download";
    button.ariaLabel = `Download from ${model.vendor} ${model.product}`;
    button.onclick = () => void download(model);
    downloadCell.append(button);
  }
  return row;
}

async function download(model: Model): Promise<void> {
  // A disabled input counts as valid.
  if (!maxDivesInput.reportValidity()) return;
  setControlsDisabled(true);
  // Each link keeps the raw dive data of its dive in memory until it is revoked.
  for (const link of diveList.querySelectorAll("a")) {
    URL.revokeObjectURL(link.href);
  }
  diveList.replaceChildren();
  recordingSection.hidden = true;
  downloadStatus.textContent = `Connecting to the ${model.product}…`;
  downloadStatus.scrollIntoView({ block: "center" });
  let count = 0;
  try {
    const bridge = BRIDGES[bridgeSelect.value]!;
    const dives = recordOption.checked
      ? downloadAndRecord(bridge, model)
      : downloadThrough(bridge, () => chooseBluetooth(model), model);
    for await (const dive of dives) {
      diveList.append(createDiveItem(dive));
      downloadStatus.textContent = `Downloading… ${++count} dives so far`;
    }
    downloadStatus.textContent = `Download complete: ${count} dives`;
  } catch (error) {
    console.error(error);
    downloadStatus.textContent = `Download failed after ${count} dives: ${String(error)}`;
  } finally {
    setControlsDisabled(false);
  }
}

/** Downloads the dives, and offers the recording at the end. */
function downloadAndRecord(bridge: Bridge, model: Model) {
  const maxDives = maxDivesInput.value
    ? maxDivesInput.valueAsNumber
    : undefined;
  const choose = record(
    model,
    () => chooseBluetooth(model),
    offerRecording,
    maxDives,
  );
  return downloadThrough(bridge, choose, model, maxDives);
}

/** Also called after a failed download, whose recording is just as useful. */
function offerRecording(recording: Recording): void {
  const { vendor, product } = recording.model;
  const day = recording.date.slice(0, 10);
  URL.revokeObjectURL(recordingLink.href);
  recordingLink.href = URL.createObjectURL(
    new Blob([JSON.stringify(recording, null, 2)], {
      type: "application/json",
    }),
  );
  recordingLink.download = `${vendor}-${product}-${day}.json`
    .toLowerCase()
    .replaceAll(" ", "-");
  recordingSection.hidden = false;
}

function setControlsDisabled(disabled: boolean): void {
  bridgeSelect.disabled = disabled;
  recordOption.disabled = disabled;
  maxDivesInput.disabled = disabled || !recordOption.checked;
  for (const button of rows.querySelectorAll("button")) {
    button.disabled = disabled;
  }
}
