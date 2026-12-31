/// <reference types="vite/client" />
import type { Recording } from "../src/recording.js";

const RECORDINGS = import.meta.glob<Recording>(
  "../test/recordings/shearwater-peregrine-2026-12-27.json",
  { eager: true, import: "default" },
);
const DIVES_OF_RECORDINGS = import.meta.glob<ExpectedDive[]>(
  "../test/recordings/shearwater-peregrine-2026-12-27.dives.json",
  { eager: true, import: "default" },
);

/** A dive that a download has to deliver unless it fails. */
export interface ExpectedDive {
  id: string;
  /** In hexadecimal. */
  rawData: string;
}

const [[path, recording]] = Object.entries(RECORDINGS) as [[string, Recording]];

/** The recording that every fault is injected into. It contains one long dive. */
export const RECORDING = recording;
export const RECORDING_NAME = path.slice(path.lastIndexOf("/") + 1);

export const DIVES = Object.values(DIVES_OF_RECORDINGS)[0]!;

/**
 * The operation of the recording at which every fault happens. It reads the last packet
 * of a reply, about halfway through the dive.
 */
export const FAULT_POSITION = 257;
