/// <reference types="vite/client" />
import type { Recording } from "../src/recording.js";

const PATH = "../test/recordings/shearwater-peregrine-2026-12-27.json";

const RECORDINGS = import.meta.glob<Recording>(
  "../test/recordings/shearwater-peregrine-2026-12-27.json",
  { eager: true, import: "default" },
);
const EXPECTED_DIVES = import.meta.glob<ExpectedDive[]>(
  "../test/recordings/shearwater-peregrine-2026-12-27.dives.json",
  { eager: true, import: "default" },
);

/** A dive that a complete download has to deliver. */
export interface ExpectedDive {
  id: string;
  /** In hexadecimal. */
  rawData: string;
}

/** The recording that every fault is injected into. It contains one long dive. */
export const RECORDING = RECORDINGS[PATH]!;
export const RECORDING_NAME = PATH.slice(PATH.lastIndexOf("/") + 1);

export const DIVES = EXPECTED_DIVES[PATH.replace(/\.json$/, ".dives.json")]!;

/**
 * The operation of the recording at which every fault happens. It reads the last packet
 * of a reply, about halfway through the dive.
 */
export const FAULT_POSITION = 257;
