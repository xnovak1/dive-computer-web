// Installs the packed library in a small Angular application, as a user would.
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";

import { serveFolder } from "./static-server.js";

/** Outside the repository, so that nothing resolves to its node_modules. */
let dir: string;
let app: string;
/** The paths of the files in the package. */
let packedFiles: string[];
let browser: Browser;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "dive-computer-web-package-"));
  app = path.join(dir, "angular-app");
  const [packed] = JSON.parse(
    npm(process.cwd(), "pack", "--json", "--pack-destination", dir),
  ) as [{ filename: string; files: { path: string }[] }];
  packedFiles = packed.files.map((file) => file.path);

  cpSync(path.resolve("test/package/angular-app"), app, {
    recursive: true,
    // Left behind if someone ran the application in place.
    filter: (source) => !/node_modules|\.angular|dist$/.test(source),
  });
  npm(app, "ci", "--no-audit", "--no-fund");
  npm(app, "install", "--no-save", path.join(dir, packed.filename));

  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test("the package contains only what users need", () => {
  const isCode = (file: string) => /^dist\/.+\.(js|d\.ts)$/.test(file);

  expect(packedFiles.filter((file) => !isCode(file)).sort()).toEqual([
    "LICENSE",
    "README.md",
    "dist/wasm/libdivecomputer.LICENSE.txt",
    "dist/wasm/libdivecomputer.wasm",
    "package.json",
  ]);
  // The other bridges and the recordings are only for this repository.
  expect(
    packedFiles.filter((file) => /asyncify|worker|record|replay/.test(file)),
  ).toEqual([]);
});

test("the licence of the .wasm file links to the source that it was built from", () => {
  const folder = path.join(app, "node_modules/dive-computer-web/dist/wasm");
  const licence = readFileSync(
    path.join(folder, "libdivecomputer.LICENSE.txt"),
    "utf8",
  );
  expect(licence).toContain(
    readFileSync("libdivecomputer/COPYING", "utf8").trim(),
  );

  const commit =
    /github\.com\/libdivecomputer\/libdivecomputer\/tree\/([0-9a-f]{40})\s/.exec(
      licence,
    )?.[1];
  expect(commit).toBeDefined();
  // libdivecomputer's own version function returns the commit, so the file contains it.
  const wasm = readFileSync(path.join(folder, "libdivecomputer.wasm"));
  expect(wasm.includes(commit!)).toBe(true);
});

test.each(["development", "production"])(
  "an Angular %s build lists the models on plain static hosting, and has the licence",
  async (configuration) => {
    const folder = buildApp(configuration);

    expect(await listModelsAt(await serve(folder))).toContain(
      "Shearwater Peregrine",
    );
    // An application that distributes the .wasm file has to include its licence.
    expect(readdirSync(folder)).toContain("libdivecomputer.LICENSE.txt");
  },
);

test("the application can provide the URL of the .wasm file", async () => {
  const folder = buildApp("production");
  mkdirSync(path.join(folder, "elsewhere"));
  renameSync(
    path.join(folder, "libdivecomputer.wasm"),
    path.join(folder, "elsewhere/renamed.wasm"),
  );
  const url = await serve(folder);

  expect(
    await listModelsAt(`${url}?wasm-url=elsewhere/renamed.wasm`),
  ).toContain("Shearwater Peregrine");
});

test("the Angular development server lists the models", async () => {
  const url = await startDevelopmentServer();

  expect(await listModelsAt(url)).toContain("Shearwater Peregrine");
});

function npm(cwd: string, ...args: string[]): string {
  // The path of npm itself, because Windows cannot start npm.cmd without a shell.
  const { npm_execpath: npmPath } = process.env;
  if (!npmPath) throw new Error("Run this test with npm run test:package");
  return execFileSync(process.execPath, [npmPath, ...args], {
    cwd,
    encoding: "utf8",
  });
}

const ANGULAR_CLI = "node_modules/@angular/cli/bin/ng.js";

/** Returns the folder with the built application. */
function buildApp(configuration: string): string {
  execFileSync(
    process.execPath,
    [ANGULAR_CLI, "build", "--configuration", configuration],
    { cwd: app },
  );
  return path.join(app, "dist", configuration);
}

/** Serves a folder until the end of the test, and returns the URL. */
async function serve(folder: string): Promise<string> {
  const server = await serveFolder(folder);
  onTestFinished(() => void server.close());
  return server.url;
}

/** Runs `ng serve` until the end of the test, and returns the URL. */
function startDevelopmentServer(): Promise<string> {
  const server = spawn(
    process.execPath,
    [ANGULAR_CLI, "serve", "--port", "0"],
    { cwd: app, env: { ...process.env, NO_COLOR: "1" } },
  );
  onTestFinished(() => void server.kill());
  return new Promise((resolve, reject) => {
    let output = "";
    const onOutput = (chunk: Buffer) => {
      output += chunk.toString();
      const url = /http:\/\/localhost:\d+\//.exec(output)?.[0];
      if (url) resolve(url);
    };
    server.stdout.on("data", onOutput);
    server.stderr.on("data", onOutput);
    server.on("error", reject);
    server.on("exit", () => reject(new Error(`ng serve failed:\n${output}`)));
  });
}

/** Opens the application, and returns the models that it shows. */
async function listModelsAt(url: string): Promise<string[]> {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  const response = await page.goto(url);
  expect(response!.status()).toBe(200);
  await page.locator("li, [role=alert]:not(:empty)").first().waitFor();
  // Shows what went wrong instead of only that there are no models.
  expect(await page.getByRole("alert").textContent()).toBe("");
  return page.getByRole("listitem").allTextContents();
}
