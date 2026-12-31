import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import { expect, onTestFinished, test } from "vitest";

interface Results {
  libdivecomputerCommit: string;
  recording: string;
  results: { bridge: string; fault: string }[];
}

/** Runs the command, and returns the results that it saved. */
async function runDurability(...options: string[]): Promise<Results> {
  const dir = mkdtempSync(path.join(tmpdir(), "durability-"));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const output = path.join(dir, "results", "durability.json");
  await promisify(execFile)(process.execPath, [
    "scripts/durability.mjs",
    ...["--output", output],
    ...options,
  ]);
  return JSON.parse(readFileSync(output, "utf8")) as Results;
}

test("every bridge passes every fault", { timeout: 120_000 }, async () => {
  const { results, ...details } = await runDurability();

  expect(details).toMatchObject({
    libdivecomputerCommit: expect.stringMatching(/^[0-9a-f]{40}$/) as string,
    recording: "shearwater-peregrine-2026-12-27.json",
  });
  expect(results).toEqual(
    ["JSPI", "Asyncify", "worker"].flatMap((bridge) => [
      { bridge, fault: "disconnect", passed: true, outcome: "connectionLost" },
      { bridge, fault: "lateData", passed: true, outcome: "finished" },
      { bridge, fault: "lostData", passed: true, outcome: "timeout" },
      { bridge, fault: "hiddenTab", passed: true, outcome: "finished" },
      { bridge, fault: "cancel", passed: true, outcome: "cancelled" },
    ]),
  );
});

test(
  "a bridge that hangs fails after a set time, and does not block the run",
  { timeout: 60_000 },
  async () => {
    const { results } = await runDurability(
      ...["--page", "/test/scripts/hanging-bridges.html"],
      ...["--time-limit", "2"],
    );

    const hung = {
      fault: "disconnect",
      passed: false,
      outcome: "hung",
      problem: "It did not end within 2 seconds",
    };
    expect(results).toEqual([
      { bridge: "waiting", ...hung },
      { bridge: "blocking", ...hung },
      {
        bridge: "working",
        fault: "disconnect",
        passed: true,
        outcome: "finished",
      },
    ]);
  },
);
