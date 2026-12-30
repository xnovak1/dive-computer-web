import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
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
          },
        },
      },
      {
        test: {
          name: "scripts",
          include: ["test/scripts/*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
});
