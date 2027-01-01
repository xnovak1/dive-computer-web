// Measures what a download costs with every bridge, and saves the raw numbers.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

import { chromium } from "playwright";
import { build, preview } from "vite";

import { limitTime } from "./limit-time.mjs";
import { measureSizes } from "./measure-sizes.mjs";
import { summarize } from "./statistics.mjs";

/** How long a run may take in addition to the recording, in seconds. */
const TIME_LIMIT = 60;
/** What is measured in a run. */
const MEASUREMENTS = {
  totalTime: { statistic: "median", mustBePrecise: true },
  // Chromium's clock for it only moves every 10 ms or so. That is as often too much as
  // too little, so it cancels out in a mean, but not in a median.
  cpuTime: { statistic: "mean", mustBePrecise: true },
  // Depends on a single moment of the download, and so differs too much.
  longestFreeze: { statistic: "median", mustBePrecise: false },
  memory: { statistic: "median", mustBePrecise: true },
};
/** How long a new page is left alone, so that its start is not measured. */
const SETTLE_MS = 500;
/**
 * How long the download is held while its memory is measured. Chromium reads it right
 * away, but only answers seconds after a blocked worker is released.
 */
const MEMORY_PAUSE_MS = 500;

const { values: options } = parseArgs({
  options: {
    output: { type: "string", default: "comparison/benchmark.json" },
    recording: {
      type: "string",
      default: path.join(
        import.meta.dirname,
        "../test/recordings/shearwater-peregrine-2026-12-27.json",
      ),
    },
    // How many times each bridge downloads for each measurement, at original timing and
    // at full speed, which varies more. ADR 0001 tells why.
    repeats: { type: "string", default: "30" },
    "full-speed-repeats": { type: "string", default: "300" },
    // How far a 95% confidence interval may reach from the typical value, in percent.
    precision: { type: "string", default: "4" },
    // Another page only stands in for it in the test of this command.
    page: { type: "string", default: "benchmark/index.html" },
  },
});
const repeats = {
  original: readNumber("repeats"),
  full: readNumber("full-speed-repeats"),
};
const precision = readNumber("precision");
const output = path.resolve(options.output);
const recordingPath = path.resolve(options.recording);
const recording = JSON.parse(readFileSync(recordingPath, "utf8"));

process.chdir(path.join(import.meta.dirname, ".."));
const buildDir = mkdtempSync(path.join(os.tmpdir(), "benchmark-"));
let server;
try {
  const sizes = await measureSizes();
  // Built like for an application, because a development server loads files differently.
  await build({
    configFile: "demo/vite.config.ts",
    root: ".",
    logLevel: "warn",
    worker: { format: "es" },
    build: {
      outDir: buildDir,
      emptyOutDir: false,
      target: "esnext",
      rollupOptions: { input: options.page },
    },
  });
  server = await preview({
    configFile: "demo/vite.config.ts",
    root: ".",
    logLevel: "warn",
    build: { outDir: buildDir },
  });
  const url = new URL(options.page, server.resolvedUrls.local[0]).href;
  const { bridges, libdivecomputerCommit, browser } = await withPage(
    url,
    async ({ page, browser }) => ({
      ...(await page.evaluate(() => globalThis.benchmark.describe())),
      browser: `Chromium ${browser.version()}`,
    }),
  );

  const runs = [];
  const summary = [];
  for (const { speed, measure } of [
    { speed: "original", measure: measureTimes },
    { speed: "full", measure: measureTimes },
    // These need downloads of their own, because tracing takes CPU time, and measuring
    // the memory interrupts the download.
    { speed: "original", measure: measureFreeze },
    { speed: "full", measure: measureFreeze },
    { speed: "full", measure: measureMemory },
  ]) {
    const results = await repeat(bridges, speed, async (bridge) => ({
      bridge,
      speed,
      ...(await withPage(url, (opened) => measure(opened, bridge, speed))),
    }));
    runs.push(...results.runs);
    summary.push(...results.summary);
    results.summary.forEach((entry) => console.log(formatSummary(entry)));
  }
  const isPrecise = arePrecise(summary);

  const report = {
    date: new Date().toISOString(),
    browser,
    machine: describeMachine(),
    libdivecomputerCommit,
    recording: path.basename(recordingPath),
    settings: {
      repeats: repeats.original,
      fullSpeedRepeats: repeats.full,
      precisionPercent: precision,
    },
    // Whether every typical value that has to be precise is.
    isPrecise,
    sizes,
    summary,
    runs,
  };
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Saved the results to ${output}`);
  if (!isPrecise) {
    console.error(
      "Some results are not precise. Close other programs, or raise --repeats and --full-speed-repeats",
    );
    process.exitCode = 1;
  }
} finally {
  await server?.close();
  rmSync(buildDir, { recursive: true, force: true, maxRetries: 5 });
}

function readNumber(name) {
  const value = Number(options[name]);
  if (!(value > 0)) throw new Error(`--${name} has to be a positive number`);
  return value;
}

/**
 * Downloads with every bridge in turn, one download at a time. The number of rounds is
 * fixed, because stopping as soon as the results look precise would favour results that
 * only do so by chance.
 */
async function repeat(bridges, speed, measure) {
  const runs = [];
  for (let round = 0; round < repeats[speed]; round++) {
    // Each round starts with another bridge, so that none always has the same place.
    const first = round % bridges.length;
    for (const bridge of [
      ...bridges.slice(first),
      ...bridges.slice(0, first),
    ]) {
      runs.push(await measure(bridge));
    }
    console.log(`Round ${round + 1} of ${repeats[speed]} at ${speed} speed`);
  }
  return { runs, summary: summarizeRuns(runs, bridges, speed) };
}

function summarizeRuns(runs, bridges, speed) {
  return bridges.flatMap((bridge) => {
    const ofBridge = runs.filter((run) => run.bridge === bridge);
    const measurements = Object.keys(MEASUREMENTS).filter(
      (measurement) => measurement in ofBridge[0],
    );
    return measurements.map((measurement) => ({
      bridge,
      speed,
      measurement,
      ...summarize(
        ofBridge.map((run) => run[measurement]),
        MEASUREMENTS[measurement].statistic,
        precision,
      ),
    }));
  });
}

function arePrecise(summary) {
  return summary.every(
    ({ measurement, isPrecise }) =>
      isPrecise || !MEASUREMENTS[measurement].mustBePrecise,
  );
}

function formatSummary(entry) {
  const { bridge, speed, measurement, runs, typicalValue, confidenceInterval } =
    entry;
  const format = (value) =>
    measurement === "memory"
      ? `${(value / 1e6).toFixed(1)} MB`
      : `${value.toFixed(1)} ms`;
  const interval = confidenceInterval
    ? `${format(confidenceInterval.low)} to ${format(confidenceInterval.high)}`
    : "unknown";
  return `${bridge}, ${speed} speed, ${measurement}: ${format(typicalValue)} (95% confidence interval: ${interval}, ${runs} runs)`;
}

/** Leaves out the name of the computer, because the results are published. */
function describeMachine() {
  const processors = os.cpus();
  return {
    operatingSystem: `${os.type()} ${os.release()}`,
    architecture: os.arch(),
    processor: processors[0]?.model.trim() ?? "unknown",
    logicalProcessors: processors.length,
    memory: os.totalmem(),
  };
}

/** Measures how long a download takes, and how busy it keeps the computer. */
async function measureTimes(opened, bridge, speed) {
  const { pageSession } = opened;
  await pageSession.send("Performance.enable");
  const cpuTimeBefore = await readCpuTime(pageSession);
  const totalTime = await download(opened, bridge, speed);
  const cpuTime = (await readCpuTime(pageSession)) - cpuTimeBefore;
  return {
    totalTime: roundToTenths(totalTime),
    cpuTime: roundToTenths(cpuTime),
  };
}

/** Returns the CPU time that all threads of the page have used, workers included. */
async function readCpuTime(pageSession) {
  const { metrics } = await pageSession.send("Performance.getMetrics");
  return metrics.find(({ name }) => name === "ProcessTime").value * 1000;
}

async function measureFreeze(opened, bridge, speed) {
  const stopTracing = await startTracing(opened.browserSession, ["toplevel"]);
  await download(opened, bridge, speed);
  // A task is only in the trace once it has ended, and the download may end in the middle
  // of one. This runs in a later task.
  await opened.page.evaluate(
    () => new Promise((resolve) => setTimeout(resolve)),
  );
  return {
    longestFreeze: roundToTenths(findLongestFreeze(await stopTracing())),
  };
}

/**
 * Returns the length of the longest task that the main thread of the page ran during
 * the download. The page cannot react to anything while a task runs.
 */
function findLongestFreeze(events) {
  const start = findMark(events, "download-start");
  const end = findMark(events, "download-end");
  const durations = events
    .filter(
      ({ ph, pid, tid }) =>
        ph === "X" && pid === start.pid && tid === start.tid,
    )
    .map(({ ts, dur }) => Math.min(ts + dur, end.ts) - Math.max(ts, start.ts))
    .filter((duration) => duration > 0);
  if (durations.length === 0) {
    throw new Error("The trace has no task of the download");
  }
  return Math.max(...durations) / 1000;
}

function findMark(events, name) {
  const mark = events.find((event) => event.name === name);
  if (!mark) throw new Error(`The trace has no ${name}`);
  return mark;
}

/**
 * Measures how much more memory the page uses at the end of a download than before it,
 * while everything that the download needs is still there.
 */
async function measureMemory(opened, bridge, speed) {
  const { page, pageSession, browserSession } = opened;
  const stopTracing = await startTracing(browserSession, [
    "disabled-by-default-memory-infra",
  ]);
  const requestDump = async () => {
    await pageSession.send("HeapProfiler.collectGarbage");
    await browserSession.send("Tracing.requestMemoryDump", {
      levelOfDetail: "background",
    });
  };
  await requestDump();
  let secondDump;
  await page.exposeFunction("measureMemory", async () => {
    secondDump = requestDump();
    await page.waitForTimeout(MEMORY_PAUSE_MS);
  });
  await download(opened, bridge, speed);
  await secondDump;

  const events = await stopTracing();
  const { pid } = findMark(events, "download-start");
  const footprints = events
    .filter((event) => event.pid === pid && event.args.dumps?.process_totals)
    .sort((a, b) => a.ts - b.ts)
    .map(({ args }) =>
      Number.parseInt(args.dumps.process_totals.private_footprint_bytes, 16),
    );
  if (footprints.length !== 2) {
    throw new Error(`The trace has ${footprints.length} memory dumps, not 2`);
  }
  return { memory: footprints[1] - footprints[0] };
}

/** Runs a download, and returns how long it took in milliseconds. */
async function download({ page, recordingHandle }, bridge, speed) {
  const timeLimit = recording.operations.at(-1).end / 1000 + TIME_LIMIT;
  return limitTime(
    page.evaluate(
      async ([bridge, recording, speed]) => {
        const { benchmark, measureMemory, performance } = globalThis;
        performance.mark("download-start");
        const start = performance.now();
        await benchmark.download(bridge, recording, speed, measureMemory);
        const totalTime = performance.now() - start;
        performance.mark("download-end");
        return totalTime;
      },
      [bridge, recordingHandle, speed],
    ),
    timeLimit,
    () => {
      throw new Error(`${bridge} did not end within ${timeLimit} seconds`);
    },
  );
}

/** Returns a function that ends the trace and returns its events. */
async function startTracing(browserSession, categories) {
  const events = [];
  browserSession.on("Tracing.dataCollected", ({ value }) => {
    for (const event of value) events.push(event);
  });
  await browserSession.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: {
      includedCategories: ["blink.user_timing", ...categories],
      excludedCategories: ["*"],
      // Without the ones that Chromium would add at regular intervals.
      memoryDumpConfig: { triggers: [] },
    },
  });
  return async () => {
    const complete = new Promise((resolve) =>
      browserSession.once("Tracing.tracingComplete", resolve),
    );
    await browserSession.send("Tracing.end");
    await complete;
    return events;
  };
}

/** Opens the page in a new browser, so that no run can affect a later one. */
async function withPage(url, action) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(url);
    // Handed over in advance, so that this is not measured.
    const recordingHandle = await page.evaluateHandle(
      (data) => data,
      recording,
    );
    await page.waitForTimeout(SETTLE_MS);
    return await action({
      browser,
      page,
      recordingHandle,
      pageSession: await page.context().newCDPSession(page),
      browserSession: await browser.newBrowserCDPSession(),
    });
  } finally {
    await browser.close();
  }
}

/** Rounds milliseconds, because more digits would only be noise. */
function roundToTenths(milliseconds) {
  return Math.round(milliseconds * 10) / 10;
}
