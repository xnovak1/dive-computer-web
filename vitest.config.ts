import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import type { BrowserCommand } from "vitest/node";

import { ISOLATION_HEADERS } from "./demo/isolation-headers.js";

/** Tells how many web workers the page of the test has, blocked or not. */
const countWorkers: BrowserCommand<[]> = ({ page }) => page.workers().length;

export default defineConfig({
  test: {
    projects: [
      {
        server: { headers: ISOLATION_HEADERS },
        test: {
          name: "browser",
          include: ["test/*.test.ts"],
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            // Far from UTC, where CI runs, to show when something wrongly uses the
            // time zone of the browser (ADR 0006).
            provider: playwright({
              contextOptions: { timezoneId: "Asia/Kathmandu" },
            }),
            instances: [{ browser: "chromium" }],
            commands: { countWorkers },
          },
        },
      },
      {
        test: {
          name: "scripts",
          include: ["test/scripts/*.test.ts"],
          environment: "node",
          // After the browser tests, because some of them check how long a replay takes,
          // and these commands keep the processor busy with browsers of their own.
          sequence: { groupOrder: 1 },
        },
      },
      {
        test: {
          name: "package",
          include: ["test/package/*.test.ts"],
          environment: "node",
          // Installing and building an Angular application takes a while.
          testTimeout: 120_000,
          hookTimeout: 300_000,
        },
      },
    ],
  },
});
