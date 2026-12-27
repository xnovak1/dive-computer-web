import { expect, test } from "vitest";

import { asyncifyBridge } from "../src/bridges/asyncify.js";
import { downloadThrough } from "../src/download.js";
import type { Dive } from "../src/index.js";
import { chooseBluetooth } from "../src/transports/bluetooth.js";
import { removeJspi } from "./fakes/browser.js";
import { FakePeregrine, PEREGRINE } from "./fakes/peregrine.js";
import { PEREGRINE_DIVE } from "./fakes/shearwater-dive.js";

test("downloads and parses dives in a browser without JSPI", async () => {
  new FakePeregrine([PEREGRINE_DIVE]).bluetooth.install();
  removeJspi();

  const dives: Dive[] = [];
  for await (const dive of downloadThrough(
    asyncifyBridge,
    () => chooseBluetooth(PEREGRINE),
    PEREGRINE,
  )) {
    dives.push(dive);
  }

  expect(dives).toMatchObject([
    { rawData: PEREGRINE_DIVE, parsed: { maxDepth: 18.3 } },
  ]);
});
