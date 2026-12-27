import { expect, test } from "vitest";

import { parseDive, type Model } from "../src/index.js";
import { createDive, PEREGRINE } from "./fakes/peregrine.js";
import {
  createShearwaterDive,
  PEREGRINE_DIVE,
} from "./fakes/shearwater-dive.js";

const START_TIME = Date.UTC(2026, 7, 26, 10, 15, 30) / 1000;
const START_TIME_FIELDS = {
  year: 2026,
  month: 8,
  day: 26,
  hour: 10,
  minute: 15,
  second: 30,
};
/** Shearwater's numbers for models and dive modes. */
const PERDIX_AI = 6;
const TECHNICAL = 1;
const CLOSED_CIRCUIT = 0;

function model(vendor: string, product: string): Model {
  return { vendor, product, transports: [] };
}

test("parses stored raw dive data without a dive computer", async () => {
  // Strict, so that values the Peregrine does not record have to be absent.
  expect(await parseDive(PEREGRINE, PEREGRINE_DIVE)).toStrictEqual({
    startTime: START_TIME_FIELDS,
    duration: 40,
    maxDepth: 18.3,
    diveMode: "openCircuit",
    gases: [{ oxygen: 0.32, helium: 0 }],
    tanks: [],
    samples: [
      { time: 10, depth: 0, temperature: 21, gasSwitch: 0 },
      { time: 20, depth: 9.6, temperature: 19 },
      { time: 30, depth: 18.3, temperature: 18 },
      { time: 40, depth: 5.1, temperature: 20 },
    ],
  });
});

test("parses gas switches and the pressure of each tank", async () => {
  const rawData = createShearwaterDive({
    model: PERDIX_AI,
    mode: TECHNICAL,
    startTime: START_TIME,
    duration: 30,
    maxDepth: 210,
    gases: [
      [18, 45],
      [50, 0],
    ],
    samples: [
      // 1450 and 1500 steps of 2 psi are 199.9 and 206.8 bar.
      { depth: 180, temperature: 8, gas: [18, 45], pressures: [1450, 1500] },
      { depth: 210, temperature: 7, gas: [18, 45], pressures: [1400] },
      { depth: 60, temperature: 9, gas: [50, 0], pressures: [1400, 1480] },
    ],
  });

  const dive = await parseDive(model("Shearwater", "Perdix AI"), rawData);

  expect(dive.gases).toStrictEqual([
    { oxygen: 0.18, helium: 0.45 },
    { oxygen: 0.5, helium: 0 },
  ]);
  expect(dive.samples.map(({ gasSwitch }) => gasSwitch)).toEqual([
    0,
    undefined,
    1,
  ]);
  // The tank size and which gas is in it are not recorded.
  expect(dive.tanks).toStrictEqual([
    { startPressure: bar(199.95), endPressure: bar(193.05) },
    { startPressure: bar(206.84), endPressure: bar(204.08) },
  ]);
  expect(dive.samples.map(({ pressures }) => pressures)).toStrictEqual([
    [
      { tank: 0, pressure: bar(199.95) },
      { tank: 1, pressure: bar(206.84) },
    ],
    [{ tank: 0, pressure: bar(193.05) }],
    [
      { tank: 0, pressure: bar(193.05) },
      { tank: 1, pressure: bar(204.08) },
    ],
  ]);
});

test("parses what a gas is for", async () => {
  const rawData = createShearwaterDive({
    model: PERDIX_AI,
    mode: CLOSED_CIRCUIT,
    startTime: START_TIME,
    duration: 10,
    maxDepth: 60,
    gases: [
      [50, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [21, 0],
    ],
    samples: [
      { depth: 60, temperature: 20, gas: [21, 0], closedCircuit: true },
    ],
  });

  const dive = await parseDive(model("Shearwater", "Perdix AI"), rawData);

  expect(dive.diveMode).toBe("closedCircuit");
  expect(dive.gases).toStrictEqual([
    { oxygen: 0.5, helium: 0 },
    { oxygen: 0.21, helium: 0, use: "diluent" },
  ]);
  expect(dive.samples[0]!.gasSwitch).toBe(1);
});

test("converts a dive recorded in feet and degrees Fahrenheit", async () => {
  const rawData = createShearwaterDive({
    imperial: true,
    startTime: START_TIME,
    duration: 10,
    maxDepth: 1000,
    gases: [[21, 0]],
    samples: [{ depth: 500, temperature: 50, gas: [21, 0] }],
  });

  const dive = await parseDive(PEREGRINE, rawData);

  expect(dive.maxDepth).toBeCloseTo(30.48);
  expect(dive.samples[0]!.depth).toBeCloseTo(15.24);
  expect(dive.samples[0]!.temperature).toBeCloseTo(10);
});

test("keeps a measured zero", async () => {
  const rawData = createShearwaterDive({
    startTime: START_TIME,
    duration: 10,
    maxDepth: 50,
    gases: [[21, 0]],
    samples: [{ depth: 0, temperature: 0, gas: [21, 0] }],
  });

  const { samples } = await parseDive(PEREGRINE, rawData);

  expect(samples).toStrictEqual([
    { time: 10, depth: 0, temperature: 0, gasSwitch: 0 },
  ]);
});

test("leaves out the parts of a tank that were not recorded", async () => {
  const rawData = new Uint8Array(60);
  rawData[0x13] = 120; // Volume in tenths of a litre
  rawData[0x18] = 200; // Pressure at the start in bar

  const dive = await parseDive(model("Mares", "Darwin Air"), rawData);

  expect(dive.tanks).toStrictEqual([
    { gas: 0, volume: 12, startPressure: 200 },
  ]);
});

test("leaves out the gas in a tank if no gases were recorded", async () => {
  const rawData = new Uint8Array(60);
  rawData[0x0c] = 1; // Gauge mode
  rawData[0x18] = 200; // Pressure at the start in bar

  const dive = await parseDive(model("Mares", "Darwin Air"), rawData);

  expect(dive.gases).toStrictEqual([]);
  expect(dive.tanks).toStrictEqual([{ startPressure: 200 }]);
});

test("lists a tank of which only the pressure during the dive was recorded", async () => {
  const rawData = new Uint8Array(0x4b);
  rawData[0x18] = 10; // Seconds between samples
  // Two values per sample, depth and pressure, both in hundredths.
  rawData.set([2, 0, 0x64, 1, 0x18, 0x68, 1, 0x18], 0x3a);
  rawData.set([0xff, 0xff], 0x45); // No events
  const sample = new DataView(rawData.buffer, 0x47);
  sample.setUint16(0, 1250, true);
  sample.setUint16(2, 20_000, true);

  const dive = await parseDive(model("Suunto", "D9"), rawData);

  expect(dive.samples).toStrictEqual([
    {
      time: 0,
      depth: 12.5,
      pressures: [{ tank: 0, pressure: 200 }],
      gasSwitch: 0,
    },
  ]);
  expect(dive.tanks).toStrictEqual([{}]);
});

test("leaves out a tank pressure of zero in a sample", async () => {
  const rawData = new Uint8Array(262);
  rawData[0x1a] = 10; // Seconds between samples
  rawData[0x2a] = 1; // Number of gases and tanks
  rawData[0x50] = 1; // Number of samples
  rawData[228 + 2] = 3; // The volume is in tenths of a litre
  rawData[228 + 4] = 21; // Percentage of oxygen
  rawData[228 + 8] = 120; // Volume
  rawData[228 + 12] = 1; // The main tank

  const dive = await parseDive(model("Atomic Aquatics", "Cobalt"), rawData);

  expect(dive.tanks).toStrictEqual([{ gas: 0, volume: 12 }]);
  expect(dive.samples).toHaveLength(1);
  expect(dive.samples[0]).not.toHaveProperty("pressures");
});

test("leaves out the mix of a gas that was not recorded", async () => {
  const rawData = new Uint8Array(82);

  const dive = await parseDive(model("Cressi", "Leonardo"), rawData);

  expect(dive.gases).toStrictEqual([{}]);
});

test("rejects unreadable raw dive data", async () => {
  const cutShort = PEREGRINE_DIVE.slice(0, 100);

  await expect(parseDive(PEREGRINE, cutShort)).rejects.toMatchObject({
    code: "unreadableData",
  });
  await expect(parseDive(PEREGRINE, new Uint8Array())).rejects.toMatchObject({
    code: "unreadableData",
  });
});

test("rejects raw dive data as unreadable whatever libdivecomputer calls it", async () => {
  // libdivecomputer runs out of memory with this one.
  const garbled = createDive("69000001", 3000);

  await expect(
    parseDive(model("Shearwater", "Predator"), garbled),
  ).rejects.toMatchObject({ code: "unreadableData" });
});

test("rejects an unknown model", async () => {
  await expect(
    parseDive(model("Shearwater", "Unknown"), PEREGRINE_DIVE),
  ).rejects.toThrow("Unknown model: Shearwater Unknown");
});

test("parses the time zone if the dive computer recorded it", async () => {
  const rawData = createShearwaterDive({
    model: 8,
    startTime: START_TIME,
    timeZone: { offsetMinutes: -210, daylightSaving: true },
    duration: 0,
    maxDepth: 0,
    gases: [],
    samples: [],
  });

  const { startTime } = await parseDive(model("Shearwater", "Teric"), rawData);

  expect(startTime).toStrictEqual({
    ...START_TIME_FIELDS,
    utcOffset: -2.5 * 60 * 60,
  });
});

test("gives the time in UTC, not in the browser's time zone, if only that was recorded", async () => {
  expect(new Date().getTimezoneOffset()).not.toBe(0);
  const rawData = new Uint8Array(92);
  // Half seconds since 2000.
  const time = (START_TIME - Date.UTC(2000, 0) / 1000) * 2;
  new DataView(rawData.buffer).setUint32(8, time, true);

  const { startTime } = await parseDive(model("Uwatec", "Smart Pro"), rawData);

  expect(startTime).toStrictEqual({
    ...START_TIME_FIELDS,
    utcOffset: 0,
  });
});

test("leaves out a start time that only the clock of the dive computer could tell", async () => {
  const rawData = new Uint8Array(40);
  rawData[5] = 0x45; // Minutes, in decimal digits
  new DataView(rawData.buffer).setUint32(11, 123_456_789, true);

  const dive = await parseDive(model("Uwatec", "Memomouse"), rawData);

  expect(dive.duration).toBe(45 * 60);
  expect(dive).not.toHaveProperty("startTime");
});

function bar(value: number) {
  return expect.closeTo(value, 2) as number;
}
