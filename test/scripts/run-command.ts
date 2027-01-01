import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import { onTestFinished } from "vitest";

/**
 * Runs a script that saves its results in a file, and returns them with its exit code.
 * The folder of the file does not exist before. Fails if the script saved nothing.
 */
export async function runCommand<Results>(
  script: string,
  ...options: string[]
): Promise<{ exitCode: number } & Results> {
  const dir = mkdtempSync(path.join(tmpdir(), "results-"));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const output = path.join(dir, "results", "results.json");
  const exitCode = await promisify(execFile)(process.execPath, [
    script,
    ...["--output", output],
    ...options,
  ]).then(
    () => 0,
    (error: { code: number }) => {
      // Its message contains what the script wrote to stderr.
      if (!existsSync(output)) throw error;
      return error.code;
    },
  );
  const saved = JSON.parse(readFileSync(output, "utf8")) as Results;
  return { exitCode, ...saved };
}
