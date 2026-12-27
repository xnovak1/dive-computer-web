import { DiveComputerError } from "./errors.js";
import {
  DC_STATUS,
  describeStatus,
  findDescriptor,
  loadLibdivecomputer,
  type LoadLibdivecomputer,
} from "./libdivecomputer.js";
import type { Model } from "./models.js";

/**
 * One dive as recorded by a dive computer, in parsed form. A value that the dive
 * computer did not record is absent.
 *
 * All units are metric: metres, seconds, degrees Celsius, bar and litres.
 */
export interface ParsedDive {
  /**
   * When the dive started. Also absent for the few models that only count the
   * time since they were switched on, such as the Reefnet Sensus.
   */
  startTime?: DiveTime;
  /** In seconds. */
  duration?: number;
  /** In metres. */
  maxDepth?: number;
  /** In metres. */
  averageDepth?: number;
  /** The temperature at the surface, in degrees Celsius. */
  surfaceTemperature?: number;
  /** In degrees Celsius. */
  minTemperature?: number;
  /** In degrees Celsius. */
  maxTemperature?: number;
  diveMode?: DiveMode;
  /** The gases set up on the dive computer. Empty if it did not record any. */
  gases: Gas[];
  /** Empty if the dive computer did not record any. */
  tanks: Tank[];
  /** What was measured during the dive, in order of time. */
  samples: Sample[];
}

/**
 * The local date and time of the dive, or the time in UTC for the few models that
 * only record that. This is not a `Date`, because most dive computers do not
 * record their time zone (ADR 0006).
 */
export interface DiveTime {
  year: number;
  /** From 1 for January to 12 for December. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /**
   * The time zone, in seconds east of UTC. Absent if the dive computer did not
   * record it. It is 0 for models that only record the time in UTC.
   */
  utcOffset?: number;
}

export type DiveMode =
  | "freedive"
  | "gauge"
  | "openCircuit"
  /** With a closed circuit rebreather. */
  | "closedCircuit"
  /** With a semi-closed circuit rebreather. */
  | "semiClosedCircuit";

/** What a gas or tank is for, if it is not simply for breathing. */
export type GasUse = "oxygen" | "diluent" | "sidemount";

/** A breathing gas. What is not oxygen or helium is nitrogen. */
export interface Gas {
  /** The fraction of oxygen, from 0 to 1. */
  oxygen?: number;
  /** The fraction of helium, from 0 to 1. */
  helium?: number;
  use?: GasUse;
}

export interface Tank {
  /** The index in `gases` of the gas in this tank. */
  gas?: number;
  /** How much water fits into the tank, in litres. */
  volume?: number;
  /** The pressure the tank is made for, in bar. */
  workingPressure?: number;
  /** The pressure at the start of the dive, in bar. */
  startPressure?: number;
  /** The pressure at the end of the dive, in bar. */
  endPressure?: number;
  use?: GasUse;
}

/** What the dive computer measured at one moment of the dive. */
export interface Sample {
  /** The time since the start of the dive, in seconds. */
  time: number;
  /** In metres. */
  depth?: number;
  /** In degrees Celsius. */
  temperature?: number;
  /** The pressures of the tanks that were measured at this moment. */
  pressures?: TankPressure[];
  /**
   * The index in `gases` of the gas the diver switched to at this moment. The
   * gas at the start of the dive counts as a switch too.
   */
  gasSwitch?: number;
}

export interface TankPressure {
  /** The index in `tanks`. */
  tank: number;
  /** In bar. */
  pressure: number;
}

/** Parses the raw dive data of one dive. Throws if it is unreadable. */
export type ParseRawData = (rawData: Uint8Array) => ParsedDive;

/** The value of dc_datetime_t.timezone if there is none. */
const DC_TIMEZONE_NONE = -(2 ** 31);

/** The values of dc_field_type_t that wasm/parse.c passes to onValue. */
const DC_FIELD = {
  DIVETIME: 0,
  MAXDEPTH: 1,
  AVGDEPTH: 2,
  TEMPERATURE_SURFACE: 7,
  TEMPERATURE_MINIMUM: 8,
  TEMPERATURE_MAXIMUM: 9,
  DIVEMODE: 12,
} as const;

/** Where the fields that are a single number go. */
const NUMBER_FIELDS = {
  [DC_FIELD.DIVETIME]: "duration",
  [DC_FIELD.MAXDEPTH]: "maxDepth",
  [DC_FIELD.AVGDEPTH]: "averageDepth",
  [DC_FIELD.TEMPERATURE_SURFACE]: "surfaceTemperature",
  [DC_FIELD.TEMPERATURE_MINIMUM]: "minTemperature",
  [DC_FIELD.TEMPERATURE_MAXIMUM]: "maxTemperature",
} as const;

/** The values of dc_sample_type_t that this library uses. */
const DC_SAMPLE = {
  TIME: 0,
  DEPTH: 1,
  PRESSURE: 2,
  TEMPERATURE: 3,
  GASMIX: 13,
} as const;

/** In the order of dc_divemode_t. */
const DIVE_MODES: readonly DiveMode[] = [
  "freedive",
  "gauge",
  "openCircuit",
  "closedCircuit",
  "semiClosedCircuit",
];

/** In the order of dc_usage_t. */
const GAS_USES: readonly (GasUse | undefined)[] = [
  undefined,
  "oxygen",
  "diluent",
  "sidemount",
];

/**
 * Parses stored raw dive data again, without a dive computer. The model has to be
 * the one that the dive was downloaded with.
 *
 * Rejects with a `DiveComputerError` if the raw dive data is unreadable.
 */
export async function parseDive(
  model: Model,
  rawData: Uint8Array,
): Promise<ParsedDive> {
  const parse = await prepareParser(model, loadLibdivecomputer);
  return parse(rawData);
}

/** Loads everything that is needed to parse any number of dives from the model. */
export async function prepareParser(
  model: Model,
  load: LoadLibdivecomputer,
): Promise<ParseRawData> {
  // Replaced for each dive, before libdivecomputer runs.
  let dive!: ParsedDive;

  const lib = await load({
    onStartTime(time, timezone) {
      dive.startTime = time;
      if (timezone !== DC_TIMEZONE_NONE) dive.startTime.utcOffset = timezone;
    },
    onValue(type, value) {
      if (type === DC_FIELD.DIVEMODE) dive.diveMode = DIVE_MODES[value]!;
      else dive[NUMBER_FIELDS[type as keyof typeof NUMBER_FIELDS]] = value;
    },
    // libdivecomputer sets the parts of a gas or tank that the dive computer did
    // not record to zero. Without oxygen, the whole mix was not recorded.
    onGas(oxygen, helium, usage) {
      const gas: Gas = oxygen > 0 ? { oxygen, helium } : {};
      const use = GAS_USES[usage];
      if (use) gas.use = use;
      dive.gases.push(gas);
    },
    onTank(gas, volume, workingPressure, startPressure, endPressure, usage) {
      const tank: Tank = {};
      // Can also be DC_GASMIX_UNKNOWN, or a gas that was not recorded.
      if (gas in dive.gases) tank.gas = gas;
      if (volume > 0) tank.volume = volume;
      if (workingPressure > 0) tank.workingPressure = workingPressure;
      if (startPressure > 0) tank.startPressure = startPressure;
      if (endPressure > 0) tank.endPressure = endPressure;
      const use = GAS_USES[usage];
      if (use) tank.use = use;
      dive.tanks.push(tank);
    },
    onSample(type, value, tank) {
      if (type === DC_SAMPLE.TIME) {
        dive.samples.push({ time: value / 1000 });
        return;
      }
      // libdivecomputer always starts with the time of a sample.
      const sample = dive.samples.at(-1)!;
      if (type === DC_SAMPLE.DEPTH) sample.depth = value;
      if (type === DC_SAMPLE.TEMPERATURE) sample.temperature = value;
      if (type === DC_SAMPLE.GASMIX) sample.gasSwitch = value;
      // As in a tank, zero means that the pressure was not recorded.
      if (type === DC_SAMPLE.PRESSURE && value > 0 && tank >= 0) {
        // Some parsers only know the tanks from the pressures during the dive.
        while (dive.tanks.length <= tank) dive.tanks.push({});
        (sample.pressures ??= []).push({ tank, pressure: value });
      }
    },
  });
  const descriptor = findDescriptor(lib, model);

  return (rawData) => {
    dive = { gases: [], tanks: [], samples: [] };
    const data = lib._malloc(rawData.length);
    try {
      lib.HEAPU8.set(rawData, data);
      const status = lib._dcw_parse(descriptor, data, rawData.length);
      // Garbled data can also make a parser fail with a misleading status, such
      // as that it is out of memory.
      if (status !== DC_STATUS.SUCCESS) {
        throw new DiveComputerError(
          "unreadableData",
          `The raw dive data is unreadable (${describeStatus(status)})`,
        );
      }
    } finally {
      lib._free(data);
    }
    return dive;
  };
}
