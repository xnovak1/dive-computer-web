import { asyncifyBridge } from "../src/bridges/asyncify.js";
import type { Bridge } from "../src/bridges/bridge.js";
import { jspiBridge } from "../src/bridges/jspi.js";
import { workerBridge } from "../src/bridges/worker.js";
import { downloadThrough } from "../src/download.js";
import {
  listModels,
  listTransports,
  type DiveComputerDetails,
  type DownloadOptions,
  type ListedModel,
  type Model,
  type Transport,
  type TransportSupport,
} from "../src/index.js";
import { record, type Recording } from "../src/recording.js";
import { chooseDiveComputer, findReachableTransports } from "../src/support.js";
import { createDiveItem } from "./dive-item.js";
import { describeError, ERROR_MESSAGES } from "./error-message.js";

const TRANSPORT_NAMES: Record<Transport, string> = {
  ble: "Bluetooth Low Energy",
  serial: "Serial",
  usbhid: "USB HID",
  usb: "USB",
};

const LIBRARY_SUPPORT: Record<TransportSupport["librarySupport"], string> = {
  full: "Supported for some models",
  experimental: "Experimental, never tested with a real dive computer",
  none: "Not supported yet",
};

const BRIDGES: Record<string, Bridge> = {
  JSPI: jspiBridge,
  Asyncify: asyncifyBridge,
  Worker: workerBridge,
};

const status = document.querySelector("#status")!;
const rows = document.querySelector("#models")!;
const transportSection = document.querySelector<HTMLElement>("#transports")!;
const downloadStatus = document.querySelector("#download-status")!;
const diveComputerText = document.querySelector("#dive-computer")!;
const runningDownload =
  document.querySelector<HTMLElement>("#running-download")!;
const progressBar = document.querySelector<HTMLProgressElement>("#progress")!;
const cancelButton = document.querySelector<HTMLButtonElement>("#cancel")!;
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
  transportSection
    .querySelector("tbody")!
    .append(...listTransports().map(createTransportRow));
  transportSection.hidden = false;
  const usableCount = models.filter(({ obstacle }) => !obstacle).length;
  status.textContent = `${models.length} models, ${usableCount} of which can be used in this browser`;
  if (usableCount === 0) {
    downloadStatus.textContent = ERROR_MESSAGES.unsupportedBrowser;
  }
} catch (error) {
  console.error(error);
  status.textContent = "Could not load the models.";
  downloadStatus.textContent = describeError(error);
}

function createRow(model: ListedModel): HTMLTableRowElement {
  const transports = model.transports.map((name) => TRANSPORT_NAMES[name]);
  const row = createTextRow([
    model.vendor,
    model.product,
    transports.join(", ") || "None available",
    describeStatus(model),
  ]);
  const downloadCell = row.insertCell();
  if (model.obstacle) {
    downloadCell.textContent = explainObstacle(model);
  } else {
    const button = document.createElement("button");
    button.textContent = "Download";
    button.ariaLabel = `Download from ${model.vendor} ${model.product}`;
    button.onclick = () => void download(model);
    downloadCell.append(button);
  }
  return row;
}

/** Models that cannot be attempted in any browser are not called untested. */
function describeStatus({ verified, obstacle }: ListedModel): string {
  if (verified) return "Verified";
  return obstacle === "unsupportedTransport" ? "" : "Untested";
}

/** Says why the model cannot be used in this browser. */
function explainObstacle(model: ListedModel): string {
  if (model.obstacle === "unsupportedTransport") {
    return "This library cannot connect to it, in any browser";
  }
  // The browser has none of these. Any of them would do.
  const missing = findReachableTransports(model).map(
    ({ deviceApiName }) => deviceApiName,
  );
  return `This browser lacks ${missing.join(" or ")}`;
}

function createTransportRow(support: TransportSupport): HTMLTableRowElement {
  return createTextRow([
    TRANSPORT_NAMES[support.transport],
    support.browserSupport ? "Supported" : "Not supported",
    LIBRARY_SUPPORT[support.librarySupport],
  ]);
}

function createTextRow(texts: string[]): HTMLTableRowElement {
  const row = document.createElement("tr");
  for (const text of texts) row.insertCell().textContent = text;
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
  diveComputerText.textContent = "";
  downloadStatus.textContent = `Connecting to the ${model.product}…`;
  const controller = new AbortController();
  cancelButton.onclick = () => {
    controller.abort();
    cancelButton.disabled = true;
    downloadStatus.textContent = "Cancelling…";
  };
  cancelButton.disabled = false;
  // Without a value, the bar only shows that something is going on.
  progressBar.removeAttribute("value");
  runningDownload.hidden = false;
  downloadStatus.scrollIntoView({ block: "center" });
  let count = 0;
  const options: DownloadOptions = {
    signal: controller.signal,
    onProgress: (fraction) => (progressBar.value = fraction),
    onDiveComputer: (details) =>
      (diveComputerText.textContent = describeDiveComputer(details, model)),
  };
  try {
    const bridge = BRIDGES[bridgeSelect.value]!;
    const dives = recordOption.checked
      ? downloadAndRecord(bridge, model, options)
      : downloadThrough(
          bridge,
          () => chooseDiveComputer(model),
          model,
          options,
        );
    for await (const dive of dives) {
      diveList.append(createDiveItem(dive));
      downloadStatus.textContent = `Downloading… ${formatCount(++count)} so far`;
    }
    downloadStatus.textContent = `Download complete: ${formatCount(count)}`;
  } catch (error) {
    if (controller.signal.aborted) {
      downloadStatus.textContent = `Download cancelled after ${formatCount(count)}`;
    } else {
      console.error(error);
      downloadStatus.textContent = `Download failed after ${formatCount(count)}. ${describeError(error)}`;
    }
  } finally {
    runningDownload.hidden = true;
    setControlsDisabled(false);
  }
}

function formatCount(dives: number): string {
  return dives === 1 ? "1 dive" : `${dives} dives`;
}

function describeDiveComputer(
  details: DiveComputerDetails,
  chosen: Model,
): string {
  const { model, serialNumber, firmware } = details;
  return [
    model ? `${model.vendor} ${model.product}` : "Unknown model",
    serialNumber !== undefined &&
      `serial number ${formatSerialNumber(serialNumber, model ?? chosen)}`,
    firmware !== undefined && `firmware ${firmware}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Shearwater shows its serial numbers in hexadecimal, unlike the others. */
function formatSerialNumber(serialNumber: number, { vendor }: Model): string {
  if (vendor !== "Shearwater") return String(serialNumber);
  return serialNumber.toString(16).toUpperCase().padStart(8, "0");
}

/** Downloads the dives, and offers the recording at the end. */
function downloadAndRecord(
  bridge: Bridge,
  model: Model,
  options: DownloadOptions,
) {
  const maxDives = maxDivesInput.value
    ? maxDivesInput.valueAsNumber
    : undefined;
  const choose = record(
    model,
    () => chooseDiveComputer(model),
    offerRecording,
    maxDives,
  );
  return downloadThrough(bridge, choose, model, {
    ...options,
    maxDives,
  });
}

/**
 * Also called after a failed or cancelled download, whose recording is just as
 * useful.
 */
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
