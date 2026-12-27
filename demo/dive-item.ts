import type {
  Dive,
  DiveMode,
  DiveTime,
  Gas,
  ParsedDive,
  Sample,
  Tank,
} from "../src/index.js";

const DIVE_MODE_NAMES: Record<DiveMode, string> = {
  freedive: "Freedive",
  gauge: "Gauge",
  openCircuit: "Open circuit",
  closedCircuit: "Closed circuit rebreather",
  semiClosedCircuit: "Semi-closed circuit rebreather",
};

/** Shows a dive in parsed form, with a link to save its raw dive data. */
export function createDiveItem({ id, rawData, parsed }: Dive): HTMLLIElement {
  const item = document.createElement("li");
  item.append(
    parsed ? createDetails(parsed) : "This dive could not be read. ",
    createRawDataLink(id, rawData),
  );
  return item;
}

function createRawDataLink(id: string, rawData: Uint8Array): HTMLElement {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([rawData.slice()]));
  link.download = `${id}.bin`;
  link.textContent = `Save the raw dive data (${rawData.length} bytes)`;
  return link;
}

function createDetails(dive: ParsedDive): HTMLDetailsElement {
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = join([
    dive.startTime ? formatTime(dive.startTime) : "Unknown start time",
    withUnit(dive.maxDepth, "m"),
    dive.duration !== undefined && formatDuration(dive.duration),
  ]);
  details.append(summary);
  // A logbook can hold too many samples to add them all to the page.
  details.addEventListener(
    "toggle",
    () => details.append(createValueList(dive), createSampleTable(dive)),
    { once: true },
  );
  return details;
}

/** Lists what the dive computer recorded, and leaves out the rest. */
function createValueList(dive: ParsedDive): HTMLDListElement {
  const values: [name: string, value: string | undefined][] = [
    ["Dive mode", dive.diveMode && DIVE_MODE_NAMES[dive.diveMode]],
    ["Average depth", withUnit(dive.averageDepth, "m")],
    ["Surface temperature", withUnit(dive.surfaceTemperature, "°C")],
    ["Minimum temperature", withUnit(dive.minTemperature, "°C")],
    ["Maximum temperature", withUnit(dive.maxTemperature, "°C")],
    ...dive.gases.map((gas, index): [string, string] => [
      `Gas ${index + 1}`,
      describeGas(gas),
    ]),
    ...dive.tanks.map((tank, index): [string, string] => [
      `Tank ${index + 1}`,
      describeTank(tank),
    ]),
  ];
  const list = document.createElement("dl");
  for (const [name, value] of values) {
    if (value === undefined) continue;
    const term = document.createElement("dt");
    term.textContent = name;
    const description = document.createElement("dd");
    description.textContent = value;
    list.append(term, description);
  }
  return list;
}

function createSampleTable({ samples }: ParsedDive): HTMLTableElement {
  const table = document.createElement("table");
  table.createCaption().textContent = `${samples.length} samples`;
  const header = table.createTHead().insertRow();
  for (const name of ["Time", "Depth", "Temperature", "Gas", "Pressure"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = name;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const sample of samples) {
    const row = body.insertRow();
    for (const text of describeSample(sample)) {
      row.insertCell().textContent = text ?? "";
    }
  }
  return table;
}

function describeSample(sample: Sample): (string | undefined)[] {
  return [
    formatDuration(sample.time),
    withUnit(sample.depth, "m"),
    withUnit(sample.temperature, "°C"),
    sample.gasSwitch === undefined
      ? undefined
      : `Switch to gas ${sample.gasSwitch + 1}`,
    sample.pressures
      ?.map(
        ({ tank, pressure }) =>
          `Tank ${tank + 1}: ${withUnit(pressure, "bar")}`,
      )
      .join(", "),
  ];
}

function describeGas({ oxygen, helium, use }: Gas): string {
  return join([
    oxygen === undefined ? "Unknown mix" : `${formatPercent(oxygen)} oxygen`,
    helium !== undefined && helium > 0 && `${formatPercent(helium)} helium`,
    use,
  ]);
}

function describeTank(tank: Tank): string {
  const { gas, volume, workingPressure, startPressure, endPressure } = tank;
  return join([
    gas !== undefined && `gas ${gas + 1}`,
    withUnit(volume, "l"),
    workingPressure !== undefined &&
      `made for ${withUnit(workingPressure, "bar")}`,
    startPressure !== undefined && `start ${withUnit(startPressure, "bar")}`,
    endPressure !== undefined && `end ${withUnit(endPressure, "bar")}`,
    tank.use,
  ]);
}

function join(parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(", ");
}

/** Shows the time as the dive computer did, whatever the browser's time zone. */
function formatTime(time: DiveTime): string {
  const date = [time.year, time.month, time.day].map(pad).join("-");
  const clock = [time.hour, time.minute, time.second].map(pad).join(":");
  if (time.utcOffset === undefined) return `${date} ${clock}`;
  const minutes = Math.abs(time.utcOffset) / 60;
  const sign = time.utcOffset < 0 ? "-" : "+";
  const offset = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  return `${date} ${clock} (UTC${sign}${offset})`;
}

function formatDuration(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${pad(Math.floor(seconds % 60))} min`;
}

function formatPercent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

function withUnit(value: number | undefined, unit: string) {
  return value === undefined ? undefined : `${value.toFixed(1)} ${unit}`;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
