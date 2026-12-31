// Causes the same faults with every bridge, and saves how each one copes.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

import { chromium } from "playwright";
import { createServer } from "vite";

const LOAD_TIME_LIMIT = 60;

const { values: options } = parseArgs({
  options: {
    output: { type: "string", default: "comparison/durability.json" },
    // In seconds, for the download with the fault and the one after it together.
    "time-limit": { type: "string", default: "60" },
    // Another page only stands in for it in the test of this command.
    page: { type: "string", default: "/durability/index.html" },
  },
});
const timeLimit = Number(options["time-limit"]);
if (!(timeLimit > 0)) throw new Error("The time limit has to be a number");
const output = path.resolve(options.output);

process.chdir(path.join(import.meta.dirname, ".."));
const server = await createServer({
  // For the headers that the worker bridge needs.
  configFile: "demo/vite.config.ts",
  root: ".",
  logLevel: "warn",
  // Nothing may reload a page while it is being tested.
  server: { hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  await server.listen();
  const url = new URL(options.page, server.resolvedUrls.local[0]).href;
  const { bridges, faults, ...details } = await withPage(url, (page) =>
    page.call("describe"),
  );

  // Every bridge has its own browser, so they can run at the same time.
  const results = await Promise.all(
    bridges.map(async (bridge) => {
      const ofBridge = [];
      for (const { name: fault } of faults) {
        const result = await check(url, bridge, fault);
        console.log(formatResult(bridge, fault, result));
        ofBridge.push({ bridge, fault, ...result });
      }
      return ofBridge;
    }),
  );

  const report = {
    date: new Date().toISOString(),
    browser: await readBrowserVersion(),
    platform: process.platform,
    ...details,
    timeLimitSeconds: timeLimit,
    faults,
    results: results.flat(),
  };
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Saved the results to ${output}`);
  // A bridge that does not pass is a result, but one without a result is not.
  if (report.results.some(({ outcome }) => outcome === "notTested")) {
    console.error("Some faults could not be tested");
    process.exitCode = 1;
  }
} finally {
  await server.close();
}

/**
 * Every check gets its own browser, so that a bridge that hangs affects no other. If the
 * check itself fails, the bridge is not to blame, so it neither passes nor fails.
 */
async function check(url, bridge, fault) {
  try {
    return await withPage(url, (page) =>
      limitTime(page.call("check", bridge, fault), timeLimit, () => ({
        passed: false,
        outcome: "hung",
        problem: `It did not end within ${timeLimit} seconds`,
      })),
    );
  } catch (error) {
    return { outcome: "notTested", problem: error.message };
  }
}

function formatResult(bridge, fault, { passed, outcome, problem }) {
  const label = passed === undefined ? "????" : passed ? "pass" : "FAIL";
  const verdict = `${label}  ${bridge}, ${fault}: ${outcome}`;
  return problem ? `${verdict}. ${problem}` : verdict;
}

async function readBrowserVersion() {
  const browser = await chromium.launch();
  try {
    return `Chromium ${browser.version()}`;
  } finally {
    await browser.close();
  }
}

/**
 * Opens a page in a new browser until the action has ended. Playwright makes its own
 * pages look visible all the time, so this one is controlled without it.
 */
async function withPage(url, action) {
  const browser = await chromium.launch({
    // Playwright turns off what browsers do to hidden tabs, such as slowing down timers.
    ignoreDefaultArgs: [
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });
  try {
    const session = await browser.newBrowserCDPSession();
    const { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
      newWindow: true,
    });
    const target = await attach(session, targetId);

    target.on("Runtime.bindingCalled", ({ payload }) => {
      const windowState = payload === "hidden" ? "minimized" : "normal";
      // If this fails, the page notices that it did not change.
      session
        .send("Browser.getWindowForTarget", { targetId })
        .then(({ windowId }) =>
          session.send("Browser.setWindowBounds", {
            windowId,
            bounds: { windowState },
          }),
        )
        .catch(console.error);
    });
    await target.send("Runtime.enable");
    await target.send("Runtime.addBinding", { name: "requestVisibility" });
    await target.send("Page.enable");
    const loaded = new Promise((resolve) =>
      target.on("Page.loadEventFired", resolve),
    );
    await target.send("Page.navigate", { url });
    await limitTime(loaded, LOAD_TIME_LIMIT, () => {
      throw new Error(`${url} did not load`);
    });

    return await action({
      /** Calls a function of the page, and returns what it resolves to. */
      async call(name, ...args) {
        const { result, exceptionDetails } = await target.send(
          "Runtime.evaluate",
          {
            expression: `durability.${name}(...${JSON.stringify(args)})`,
            awaitPromise: true,
            returnByValue: true,
          },
        );
        if (exceptionDetails) {
          const { exception, text } = exceptionDetails;
          throw new Error(`The page failed: ${exception?.description ?? text}`);
        }
        return result.value;
      },
    });
  } finally {
    await browser.close();
  }
}

/** Attaches to a page through the session of its browser. */
async function attach(session, targetId) {
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId,
    flatten: false,
  });
  const requests = new Map();
  const listeners = new Map();
  let lastId = 0;
  session.on("Target.receivedMessageFromTarget", (event) => {
    if (event.sessionId !== sessionId) return;
    const { id, method, params, result, error } = JSON.parse(event.message);
    if (method) return listeners.get(method)?.(params);
    const { resolve, reject } = requests.get(id);
    requests.delete(id);
    if (error) reject(new Error(error.message));
    else resolve(result);
  });
  return {
    on: (event, listener) => listeners.set(event, listener),
    send(method, params = {}) {
      const id = ++lastId;
      return new Promise((resolve, reject) => {
        requests.set(id, { resolve, reject });
        const message = JSON.stringify({ id, method, params });
        session
          .send("Target.sendMessageToTarget", { sessionId, message })
          .catch(reject);
      });
    },
  };
}

/** Waits for a promise, but after so many seconds returns something else instead. */
async function limitTime(promise, seconds, getInstead) {
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(resolve, seconds * 1000);
  }).then(getInstead);
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}
