// Compiles libdivecomputer to WebAssembly, once for each bridge, with the
// Emscripten version pinned in .emscripten-version. The first run installs it
// into emsdk/<version> in the .git folder, where all worktrees share it.
//
// The sources are compiled directly, because the autotools build fails on the
// POSIX serial driver.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

process.chdir(path.join(import.meta.dirname, ".."));

const isWindows = process.platform === "win32";
const emscriptenVersion = readFileSync(".emscripten-version", "utf8").trim();
const sourceDir = "libdivecomputer";
const buildDir = "build";
const outputDir = "src/wasm";
const emsdkDir = await findEmsdkDir();
/** Separates the version from the process ID in the name of a running installation. */
const INSTALLING = ".installing-";

if (!existsSync(`${sourceDir}/configure.ac`)) {
  await run("git", ["submodule", "update", "--init", sourceDir]);
}
if (!existsSync(emsdkDir)) {
  await installEmscripten();
}

removeDir(buildDir);
mkdirSync(`${buildDir}/include/libdivecomputer`, { recursive: true });
mkdirSync(`${buildDir}/objects`);
const revision = await readRevision();
const versionSuffix = writeVersionHeaders();

const compileFlags = [
  "-Os",
  "-DHAVE_CONFIG_H",
  ...(versionSuffix ? ["-DHAVE_VERSION_SUFFIX"] : []),
  "-Iwasm",
  `-I${buildDir}/include`,
  `-I${sourceDir}/include`,
];
// Emscripten's limits.h also defines PAGESIZE, so some files warn about redefining
// it. That is harmless as long as libdivecomputer's own definition comes last.
const sources = [
  "wasm/download.c",
  "wasm/parse.c",
  ...readdirSync(`${sourceDir}/src`)
    .filter((file) => file.endsWith(".c"))
    .filter((file) => !["serial_posix.c", "serial_win32.c"].includes(file))
    .sort()
    .map((file) => `${sourceDir}/src/${file}`),
];
const objects = sources.map(
  (file) => `${buildDir}/objects/${path.basename(file, ".c")}.o`,
);
const jobs = sources.map(
  (file, index) => () =>
    emcc([...compileFlags, "-c", file, "-o", objects[index]]),
);
await runInParallel(jobs);

const exportedFunctions = [
  "_dc_descriptor_iterator_new",
  "_dc_iterator_next",
  "_dc_descriptor_get_vendor",
  "_dc_descriptor_get_product",
  "_dc_descriptor_get_transports",
  "_dc_descriptor_get_type",
  "_dc_descriptor_get_model",
  "_dc_descriptor_filter",
  "_dcw_download",
  "_dcw_libdivecomputer_commit",
  "_dcw_parse",
  "_malloc",
  "_free",
];
const runtimeMethods = [
  "HEAPU8",
  "UTF8ToString",
  "ccall",
  "getValue",
  "setValue",
  "stackAlloc",
];

// Each bridge gets its own build, made from the same objects. CONTRIBUTING.md explains
// the Asyncify settings.
await runInParallel([
  () => link("libdivecomputer", ["-sJSPI", "-sJSPI_EXPORTS=dcw_download"]),
  () =>
    link("libdivecomputer-asyncify", [
      "-sASYNCIFY",
      "-sASYNCIFY_STACK_SIZE=65536",
    ]),
  // The page also loads this build, to parse dives.
  () => link("libdivecomputer-worker", ["-sENVIRONMENT=web,worker"]),
]);

writeLicence();

/**
 * Links a build for one bridge. The .wasm file stays separate from the JavaScript
 * (ADR 0003). The types of the exports are in src/wasm/libdivecomputer.d.ts.
 */
function link(name, bridgeFlags) {
  return emcc([
    ...objects,
    "-Os",
    "-sSTRICT",
    "-sMODULARIZE",
    "-sEXPORT_ES6",
    "-sENVIRONMENT=web",
    "-sSINGLE_FILE=0",
    "-sALLOW_MEMORY_GROWTH",
    // Lets the application provide the URL of the .wasm file.
    "-sINCOMING_MODULE_JS_API=locateFile",
    // Last, because they can replace the settings above.
    ...bridgeFlags,
    "--js-library=wasm/imports.js",
    `-sEXPORTED_FUNCTIONS=${exportedFunctions.join(",")}`,
    `-sEXPORTED_RUNTIME_METHODS=${runtimeMethods.join(",")}`,
    "-o",
    `${outputDir}/${name}.js`,
  ]);
}

/**
 * Returns the folder of the pinned Emscripten version. It only ever holds a
 * complete installation, and is never changed or removed, because a build in
 * another worktree may be using it.
 */
async function findEmsdkDir() {
  const gitDir = await run("git", ["rev-parse", "--git-common-dir"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  return path.resolve(gitDir.trim(), "emsdk", emscriptenVersion);
}

/** Installs into a folder of its own first, so that builds can run in parallel. */
async function installEmscripten() {
  removeAbandonedInstallations();
  const dir = `${emsdkDir}${INSTALLING}${process.pid}`;
  try {
    await run("git", [
      ...["-c", "advice.detachedHead=false", "clone", "--quiet"],
      ...["--depth", "1", "--branch", emscriptenVersion],
      "https://github.com/emscripten-core/emsdk",
      dir,
    ]);
    if (isWindows) {
      await installWindowsPython(dir);
    }
    for (const command of ["install", "activate"]) {
      await runEmscriptenTool(dir, "emsdk", [command, emscriptenVersion]);
    }
    await moveIntoPlace(dir);
  } finally {
    removeDir(dir);
  }
}

async function moveIntoPlace(dir) {
  for (let attempt = 1; ; attempt++) {
    try {
      renameSync(dir, emsdkDir);
      return;
    } catch (error) {
      // Another build finished the same installation first.
      if (existsSync(emsdkDir)) return;
      // On Windows, a virus scanner can hold on to new files for a moment.
      if (attempt === 20) throw error;
      await sleep(500);
    }
  }
}

/** Removes what builds left behind that were stopped while installing. */
function removeAbandonedInstallations() {
  const parent = path.dirname(emsdkDir);
  if (!existsSync(parent)) return;
  for (const name of readdirSync(parent)) {
    const [, pid] = name.split(INSTALLING);
    if (pid && !isRunning(Number(pid))) {
      removeDir(path.join(parent, name));
    }
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

/**
 * Installs the Python that emsdk bundles for Windows. emsdk would download it
 * too, but emsdk itself needs a recent Python to start.
 */
async function installWindowsPython(emsdk) {
  const { archive, dir, name } = windowsPython(emsdk);
  const url = `https://storage.googleapis.com/webassembly/emscripten-releases-builds/deps/${archive}`;
  console.log(`Downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download ${url}: HTTP ${response.status}`);
  }
  const archivePath = `${emsdk}/${archive}`;
  writeFileSync(archivePath, Buffer.from(await response.arrayBuffer()));
  mkdirSync(dir, { recursive: true });
  // The full path avoids Git's tar, which cannot extract zip files.
  await run(path.join(process.env.SystemRoot, "System32", "tar.exe"), [
    ...["-xf", archivePath, "-C", dir],
  ]);
  rmSync(archivePath);
  // Tells emsdk that this Python is installed. Otherwise it would try to
  // overwrite the Python it is running on.
  writeFileSync(`${dir}/.emsdk_version`, `${name}\n`);
}

function windowsPython(emsdk) {
  const manifest = JSON.parse(
    readFileSync(`${emsdk}/emsdk_manifest.json`, "utf8"),
  );
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  const python = manifest.tools.find(
    (tool) => tool.id === "python" && tool.arch === arch && tool.url_windows,
  );
  return {
    name: `python-${python.version}-${python.bitness}bit`,
    archive: python.url_windows,
    dir: `${emsdk}/python/${python.version}_${python.bitness}bit`,
  };
}

/** Returns the libdivecomputer commit that is checked out. */
async function readRevision() {
  const output = await run("git", ["-C", sourceDir, "rev-parse", "HEAD"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  return output.trim();
}

/** Writes the licence that has to accompany the .wasm file (ADR 0003). */
function writeLicence() {
  const notice = `libdivecomputer.wasm contains libdivecomputer, a library by Jef Driesen and others.
It is licensed under the GNU Lesser General Public License, version 2.1 or later,
whose text is below.

It was built from the unchanged files of this source code:
https://github.com/libdivecomputer/libdivecomputer/tree/${revision}

The settings for the build are in the folder "wasm" of dive-computer-web. Its config.h
keeps times in UTC that libdivecomputer would convert to local time. The .wasm file
also contains the C code in that folder, which is licensed under the MIT License. The
same repository has the build script, and explains how to use your own build:
https://github.com/xnovak1/dive-computer-web

--------------------------------------------------------------------------------

`;
  writeFileSync(
    `${outputDir}/libdivecomputer.LICENSE.txt`,
    notice + readFileSync(`${sourceDir}/COPYING`, "utf8"),
  );
}

/** Writes the version headers that configure and make would generate. */
function writeVersionHeaders() {
  const configure = readFileSync(`${sourceDir}/configure.ac`, "utf8");
  const versionPart = (name) =>
    configure.match(
      new RegExp(
        `^m4_define\\(\\[dc_version_${name}\\],\\[(.*)\\]\\)\\r?$`,
        "m",
      ),
    )?.[1] ?? "";
  const major = versionPart("major");
  const minor = versionPart("minor");
  const micro = versionPart("micro");
  const suffix = versionPart("suffix");
  const version = `${major}.${minor}.${micro}${suffix && `-${suffix}`}`;

  const template = readFileSync(
    `${sourceDir}/include/libdivecomputer/version.h.in`,
    "utf8",
  );
  writeFileSync(
    `${buildDir}/include/libdivecomputer/version.h`,
    template
      .replaceAll("@DC_VERSION@", version)
      .replaceAll("@DC_VERSION_MAJOR@", major)
      .replaceAll("@DC_VERSION_MINOR@", minor)
      .replaceAll("@DC_VERSION_MICRO@", micro),
  );

  writeFileSync(
    `${buildDir}/include/revision.h`,
    `#define DC_VERSION_REVISION "${revision}"\n`,
  );
  return suffix;
}

function emcc(args) {
  return runEmscriptenTool(emsdkDir, "upstream/emscripten/emcc", args);
}

/**
 * Runs an Emscripten tool. On Windows its launcher is a batch file, which Node.js
 * can only start through a shell, so the Python script behind it is run directly.
 */
function runEmscriptenTool(emsdk, tool, args) {
  return isWindows
    ? run(`${windowsPython(emsdk).dir}/python.exe`, [
        "-E",
        `${emsdk}/${tool}.py`,
        ...args,
      ])
    : run(`${emsdk}/${tool}`, args);
}

/** Runs one job per CPU at a time. A failure stops new jobs from starting. */
async function runInParallel(jobs) {
  const queue = [...jobs];
  const errors = [];
  const worker = async () => {
    while (queue.length > 0 && errors.length === 0) {
      await queue
        .shift()()
        .catch((error) => errors.push(error));
    }
  };
  await Promise.all(Array.from({ length: availableParallelism() }, worker));
  if (errors.length > 0) {
    throw errors[0];
  }
}

/** Runs a command and resolves to its output, if stdout is piped. */
function run(command, args, options = { stdio: "inherit" }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let output = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`${command} ${args.join(" ")} exited with ${code}`));
      }
    });
  });
}

function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
