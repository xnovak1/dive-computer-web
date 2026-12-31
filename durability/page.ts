// The part of the durability tests that runs in the browser. The command in
// scripts/durability.mjs opens this page anew for every bridge and fault.
import { readLibdivecomputerCommit } from "../src/libdivecomputer.js";
import { BRIDGES } from "../test/bridges.js";
import { checkFault, type FaultResult } from "./check-fault.js";
import { FAULTS } from "./faults.js";
import { RECORDING_NAME } from "./recording.js";

/** What the command calls. */
interface DurabilityPage {
  describe(): Promise<{
    libdivecomputerCommit: string;
    recording: string;
    bridges: string[];
    faults: { name: string; description: string }[];
  }>;
  /** Never settles if the bridge hangs. */
  check(bridge: string, fault: string): Promise<FaultResult>;
}

declare global {
  var durability: DurabilityPage;
  /** Provided by the command. Hides or shows this tab, some time later. */
  var requestVisibility: (state: DocumentVisibilityState) => void;
}

const VISIBILITY_TIMEOUT_MS = 10_000;

globalThis.durability = {
  describe: async () => ({
    libdivecomputerCommit: await readLibdivecomputerCommit(),
    recording: RECORDING_NAME,
    bridges: BRIDGES.map(({ name }) => name),
    faults: FAULTS.map(({ name, description }) => ({ name, description })),
  }),
  check: (bridgeName, faultName) =>
    checkFault(
      BRIDGES.find(({ name }) => name === bridgeName)!.bridge,
      FAULTS.find(({ name }) => name === faultName)!,
      { setHidden },
    ),
};

function setHidden(hidden: boolean): Promise<void> {
  const state = hidden ? "hidden" : "visible";
  return new Promise((resolve, reject) => {
    if (document.visibilityState === state) return resolve();
    const timer = setTimeout(
      () => reject(new Error(`The browser did not make the tab ${state}`)),
      VISIBILITY_TIMEOUT_MS,
    );
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== state) return;
      clearTimeout(timer);
      resolve();
    });
    requestVisibility(state);
  });
}
