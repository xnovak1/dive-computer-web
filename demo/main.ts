import {
  downloadDives,
  listModels,
  type Dive,
  type Model,
  type Transport,
} from "../src/index.js";

const TRANSPORT_NAMES: Record<Transport, string> = {
  ble: "Bluetooth Low Energy",
  serial: "Serial",
  usbhid: "USB HID",
  usb: "USB",
};

const status = document.querySelector("#status")!;
const rows = document.querySelector("#models")!;
const downloadStatus = document.querySelector("#download-status")!;
const diveList = document.querySelector("#dives")!;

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
  setButtonsDisabled(true);
  diveList.replaceChildren();
  downloadStatus.textContent = `Connecting to the ${model.product}…`;
  downloadStatus.scrollIntoView({ block: "center" });
  let count = 0;
  try {
    for await (const dive of downloadDives(model)) {
      diveList.append(createDiveItem(dive));
      downloadStatus.textContent = `Downloading… ${++count} dives so far`;
    }
    downloadStatus.textContent = `Download complete: ${count} dives`;
  } catch (error) {
    console.error(error);
    downloadStatus.textContent = `Download failed after ${count} dives: ${String(error)}`;
  } finally {
    setButtonsDisabled(false);
  }
}

function setButtonsDisabled(disabled: boolean): void {
  for (const button of rows.querySelectorAll("button")) {
    button.disabled = disabled;
  }
}

/** Shows a dive with a link to save its raw dive data. */
function createDiveItem({ id, rawData }: Dive): HTMLLIElement {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([rawData.slice()]));
  link.download = `${id}.bin`;
  link.textContent = id;
  item.append(link, ` (${rawData.length} bytes)`);
  return item;
}
