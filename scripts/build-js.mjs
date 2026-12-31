// Compiles the TypeScript sources of the package to dist and copies the build of
// libdivecomputer for its bridge there, with its licence.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

process.chdir(path.join(import.meta.dirname, ".."));

rmSync("dist", { recursive: true, force: true, maxRetries: 5 });
const { status } = spawnSync(
  process.execPath,
  ["node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json"],
  { stdio: "inherit" },
);
if (status !== 0) {
  process.exit(status ?? 1);
}

mkdirSync("dist/wasm", { recursive: true });
for (const extension of ["d.ts", "js", "wasm", "LICENSE.txt"]) {
  const file = `wasm/libdivecomputer.${extension}`;
  copyFileSync(`src/${file}`, `dist/${file}`);
}
