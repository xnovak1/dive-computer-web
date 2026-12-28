/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";

import { downloadThrough } from "../src/download.js";
import { toHex } from "../src/hex.js";
import {
  listModels,
  type Dive,
  type DiveComputerDetails,
  type Model,
} from "../src/index.js";
import type { Recording } from "../src/recording.js";
import { replay } from "../src/replay.js";
import { BRIDGES } from "./bridges.js";

const RECORDINGS = Object.entries(
  import.meta.glob<Recording>(
    ["./recordings/*.json", "!./recordings/*.dives.json"],
    { eager: true, import: "default" },
  ),
).map(([path, recording]) => ({ path, recording }));

describe.each(BRIDGES)("with the $name bridge", ({ bridge }) => {
  test.each(RECORDINGS)(
    "a replay of $path recognises the model and delivers the dives stored next to it",
    async ({ path, recording }) => {
      const dives: Dive[] = [];
      let details: DiveComputerDetails | undefined;
      for await (const dive of downloadThrough(
        bridge,
        replay(recording),
        recording.model,
        {
          maxDives: recording.maxDives,
          onDiveComputer: (diveComputer) => (details = diveComputer),
        },
      )) {
        dives.push(dive);
      }

      expect(details?.model).toEqual(recording.model);
      // Vitest writes the file if it is missing, but never in CI.
      await expect(toJson(dives)).toMatchFileSnapshot(
        path.replace(/\.json$/, ".dives.json"),
      );
    },
  );
});

test("exactly the models with a recording from a real dive computer are verified", async () => {
  const recorded = RECORDINGS.filter(
    ({ path }) => !path.startsWith("./recordings/fake-"),
  ).map(({ recording }) => nameOf(recording.model));
  const verified = (await listModels()).filter((model) => model.verified);

  expect(new Set(verified.map(nameOf))).toEqual(new Set(recorded));
});

function nameOf({ vendor, product }: Model): string {
  return `${vendor} ${product}`;
}

/** Writes the raw dive data in hexadecimal. */
function toJson(dives: Dive[]): string {
  const replacer = (_key: string, value: unknown) =>
    value instanceof Uint8Array ? toHex(value) : value;
  return `${JSON.stringify(dives, replacer, 2)}\n`;
}
