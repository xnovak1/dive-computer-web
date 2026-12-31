import path from "node:path";
import { gzipSync } from "node:zlib";

import { build } from "vite";

const root = path.join(import.meta.dirname, "..");

/** The bridge that src/download.ts uses, and so is in the package now. */
const SHIPPED_BRIDGE = "JSPI";

/** What the package would contain for each bridge, all in the src folder. */
const PACKAGES = [
  {
    bridge: "JSPI",
    module: "bridges/jspi.ts",
    exportName: "jspiBridge",
    libdivecomputer: "wasm/libdivecomputer.js",
  },
  {
    bridge: "Asyncify",
    module: "bridges/asyncify.ts",
    exportName: "asyncifyBridge",
    libdivecomputer: "wasm/libdivecomputer-asyncify.js",
  },
  {
    bridge: "worker",
    module: "bridges/worker.ts",
    exportName: "workerBridge",
    libdivecomputer: "wasm/libdivecomputer-worker.js",
  },
];

/**
 * Builds the package once for each bridge, as if it was the one that ships, and returns
 * the sizes of the files that an application would then load, in bytes.
 */
export function measureSizes() {
  return Promise.all(
    PACKAGES.map(async (content) => {
      const files = await bundle(content);
      return {
        bridge: content.bridge,
        wasm: addSizes(files, ".wasm"),
        javaScript: addSizes(files, ".js"),
      };
    }),
  );
}

async function bundle(content) {
  const plugins = () => [replaceShippedBridge(content)];
  const { output } = await build({
    configFile: false,
    root,
    logLevel: "warn",
    plugins: plugins(),
    // The worker is bundled on its own.
    worker: { format: "es", plugins },
    build: {
      write: false,
      target: "esnext",
      rollupOptions: {
        input: path.join(root, "src/index.ts"),
        // An application uses these, so they must not be left out as unused.
        preserveEntrySignatures: "strict",
      },
    },
  });
  const modules = output.flatMap((file) => Object.keys(file.modules ?? {}));
  const bridges = PACKAGES.filter(({ module }) =>
    modules.includes(inSource(module)),
  ).map(({ bridge }) => bridge);
  if (bridges.join() !== content.bridge) {
    throw new Error(
      `The build for ${content.bridge} contains the bridges: ${bridges.join()}`,
    );
  }
  return output;
}

/** Puts a bridge and its build in the place of the ones that are in the package. */
function replaceShippedBridge({ module, exportName, libdivecomputer }) {
  const shipped = PACKAGES.find(({ bridge }) => bridge === SHIPPED_BRIDGE);
  const REPLACEMENT = "\0bridge";
  return {
    name: "replace-shipped-bridge",
    enforce: "pre",
    async resolveId(source, importer) {
      if (module === shipped.module || !importer) return null;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (resolved?.id === inSource(shipped.module)) return REPLACEMENT;
      if (resolved?.id === inSource(shipped.libdivecomputer)) {
        return inSource(libdivecomputer);
      }
      return resolved;
    },
    load(id) {
      if (id !== REPLACEMENT) return null;
      const file = JSON.stringify(inSource(module));
      return `export { ${exportName} as ${shipped.exportName} } from ${file};`;
    },
  };
}

/** Returns the path of a file in the src folder, as Vite writes it. */
function inSource(file) {
  return path.join(root, "src", file).replaceAll("\\", "/");
}

/** Adds up the files of one kind. Each one is compressed on its own, as by a server. */
function addSizes(files, extension) {
  const contents = files
    .filter(({ fileName }) => fileName.endsWith(extension))
    .map((file) => file.code ?? file.source);
  if (contents.length === 0) throw new Error(`There is no ${extension} file`);
  const add = (measure) =>
    contents.reduce((total, content) => total + measure(content), 0);
  return {
    raw: add((content) => Buffer.byteLength(content)),
    gzipped: add((content) => gzipSync(content, { level: 9 }).length),
  };
}
