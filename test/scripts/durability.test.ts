import { expect, test } from "vitest";

import { runCommand } from "./run-command.js";

interface Results {
  libdivecomputerCommit: string;
  recording: string;
  results: { bridge: string; fault: string }[];
}

/** Runs the command, and returns its exit code and the results that it saved. */
const runDurability = (...options: string[]) =>
  runCommand<Results>("scripts/durability.mjs", ...options);

test("every bridge passes every fault", { timeout: 120_000 }, async () => {
  const { results, ...details } = await runDurability();

  expect(details).toMatchObject({
    exitCode: 0,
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
  "a bridge that hangs or cannot be tested does not keep the others from their results",
  { timeout: 60_000 },
  async () => {
    const { exitCode, results } = await runDurability(
      ...["--page", "/test/scripts/broken-bridges.html"],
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
        bridge: "untestable",
        fault: "disconnect",
        outcome: "notTested",
        problem: expect.stringContaining("The tab stayed visible") as string,
      },
      {
        bridge: "working",
        fault: "disconnect",
        passed: true,
        outcome: "finished",
      },
    ]);
    expect(exitCode).toBe(1);
  },
);
