import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import { expect, onTestFinished, test } from "vitest";

const RECORDING = "test/recordings/fake-peregrine.json";
const MEGABYTE = 2 ** 20;

interface Summary {
  bridge: string;
  speed: string;
  measurement: string;
  runs: number;
  statistic: string;
  typicalValue: number;
  confidenceInterval?: Range;
  isPrecise: boolean;
  middleHalf: Range;
  range: Range;
}

interface Range {
  low: number;
  high: number;
}

interface Size {
  raw: number;
  gzipped: number;
}

interface Results {
  date: string;
  browser: string;
  machine: Record<string, unknown>;
  settings: Record<string, number>;
  libdivecomputerCommit: string;
  recording: string;
  sizes: { bridge: string; wasm: Size; javaScript: Size }[];
  isPrecise: boolean;
  summary: Summary[];
  runs: Record<string, number | string>[];
}

/** Runs the command, and returns its exit code and the results that it saved. */
async function runBenchmark(...options: string[]) {
  const dir = mkdtempSync(path.join(tmpdir(), "benchmark-"));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const output = path.join(dir, "results", "benchmark.json");
  const exitCode = await promisify(execFile)(process.execPath, [
    "scripts/benchmark.mjs",
    ...["--output", output],
    ...["--recording", RECORDING],
    ...options,
  ]).then(
    () => 0,
    (error: { code: number }) => error.code,
  );
  const saved = JSON.parse(readFileSync(output, "utf8")) as Results;
  return { exitCode, ...saved };
}

/** Returns the summary of a measurement, for each bridge and speed. */
function findTypicalValues({ summary }: Results, measurement: string) {
  return Object.fromEntries(
    summary
      .filter((entry) => entry.measurement === measurement)
      .map(({ bridge, speed, typicalValue }) => [
        `${bridge}, ${speed}`,
        typicalValue,
      ]),
  );
}

function between(low: number, high: number) {
  return expect.toSatisfy(
    (value: number) => value >= low && value <= high,
    `between ${low} and ${high}`,
  ) as number;
}

// They run at the same time, because each one mostly waits for its browser.
test.concurrent(
  "costs that are known in advance are measured until they are precise, also in a worker",
  { timeout: 240_000 },
  async () => {
    const results = await runBenchmark(
      ...["--page", "test/scripts/known-costs.html"],
      ...["--repeats", "2", "--precision", "50"],
    );

    // Both are busy for 300 ms, and wait for another 300 ms at original timing.
    expect(findTypicalValues(results, "totalTime")).toEqual({
      "busyPage, original": between(600, 1200),
      "busyPage, full": between(300, 900),
      "busyWorker, original": between(600, 1200),
      "busyWorker, full": between(300, 900),
    });
    expect(findTypicalValues(results, "cpuTime")).toEqual({
      "busyPage, original": between(280, 500),
      "busyPage, full": between(280, 500),
      "busyWorker, original": between(280, 500),
      "busyWorker, full": between(280, 500),
    });
    expect(findTypicalValues(results, "longestFreeze")).toEqual({
      "busyPage, original": between(300, 600),
      "busyPage, full": between(300, 600),
      "busyWorker, original": between(0, 150),
      "busyWorker, full": between(0, 150),
    });
    expect(findTypicalValues(results, "memory")).toEqual({
      "busyPage, full": between(20 * MEGABYTE, 25 * MEGABYTE),
      "busyWorker, full": between(40 * MEGABYTE, 50 * MEGABYTE),
    });

    // Six runs are the fewest with a 95% confidence interval for the median. It then
    // reaches from the lowest to the highest value.
    expect(results).toMatchObject({ exitCode: 0, isPrecise: true });
    for (const entry of results.summary) {
      expect(entry.runs).toBe(6);
      if (entry.measurement !== "cpuTime") {
        expect(entry.statistic).toBe("median");
        expect(entry.confidenceInterval).toEqual(entry.range);
      }
    }
    // The CPU time has a mean instead. 2.571 is from a table of the t-distribution.
    const cpuTimes = results.runs
      .filter(({ bridge, speed }) => bridge === "busyPage" && speed === "full")
      .flatMap(({ cpuTime }) =>
        cpuTime === undefined ? [] : [Number(cpuTime)],
      );
    const mean = cpuTimes.reduce((total, value) => total + value) / 6;
    const variance =
      cpuTimes.reduce((total, value) => total + (value - mean) ** 2, 0) / 5;
    const margin = 2.571 * Math.sqrt(variance / 6);
    expect(
      results.summary.find(
        ({ bridge, speed, measurement }) =>
          bridge === "busyPage" &&
          speed === "full" &&
          measurement === "cpuTime",
      ),
    ).toMatchObject({
      statistic: "mean",
      typicalValue: expect.closeTo(mean) as number,
      confidenceInterval: {
        low: expect.closeTo(mean - margin, 0) as number,
        high: expect.closeTo(mean + margin, 0) as number,
      },
    });
  },
);

test.concurrent(
  "every bridge is measured, and too few runs are reported as not precise",
  { timeout: 240_000 },
  async () => {
    const { exitCode, summary, runs, sizes, ...details } = await runBenchmark(
      ...["--repeats", "2", "--max-repeats", "2"],
    );

    expect(details).toEqual({
      date: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as string,
      browser: expect.stringMatching(/^Chromium \d+\./) as string,
      machine: {
        operatingSystem: expect.any(String) as string,
        architecture: process.arch,
        processor: expect.any(String) as string,
        logicalProcessors: expect.any(Number) as number,
        memory: expect.any(Number) as number,
      },
      libdivecomputerCommit: expect.stringMatching(/^[0-9a-f]{40}$/) as string,
      recording: "fake-peregrine.json",
      settings: { minRepeats: 2, maxRepeats: 2, precisionPercent: 4 },
      isPrecise: false,
    });
    expect(exitCode).toBe(1);

    const bridges = ["JSPI", "Asyncify", "worker"];
    // Each round starts with another bridge, so that none always has the same place.
    const order = [...bridges, "Asyncify", "worker", "JSPI"];
    const timed = {
      totalTime: expect.any(Number) as number,
      cpuTime: expect.any(Number) as number,
      longestFreeze: expect.any(Number) as number,
    };
    expect(runs).toEqual([
      ...order.map((bridge) => ({ bridge, speed: "original", ...timed })),
      ...order.map((bridge) => ({ bridge, speed: "full", ...timed })),
      ...order.map((bridge) => ({
        bridge,
        speed: "full",
        memory: expect.any(Number) as number,
      })),
    ]);
    // The recording takes 430 ms. Nothing makes a replay at full speed wait.
    for (const { speed, totalTime } of runs) {
      if (speed === "original") expect(totalTime).toBeGreaterThan(430);
    }
    expect(summary).toHaveLength(bridges.length * 7);

    // The files that npm run build:wasm made.
    expect(sizes.map(({ bridge, wasm }) => [bridge, wasm.raw])).toEqual(
      ["", "-asyncify", "-worker"].map((suffix, index) => [
        bridges[index],
        statSync(`src/wasm/libdivecomputer${suffix}.wasm`).size,
      ]),
    );
    for (const { wasm, javaScript } of sizes) {
      expect(wasm.gzipped).toBeLessThan(wasm.raw);
      expect(javaScript.gzipped).toBeLessThan(javaScript.raw);
      // Without the other bridges, whose code would make it larger than this.
      expect(javaScript.raw).toEqual(between(20_000, 80_000));
    }
  },
);
