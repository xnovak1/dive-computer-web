import type { DiveComputerDetails } from "../dive-computer-details.js";
import type { Dive } from "../download.js";
import type { LoadLibdivecomputer } from "../libdivecomputer.js";
import type { Model } from "../models.js";
import type { OpenTransport } from "../transport.js";

/**
 * A way of letting libdivecomputer, which waits for bytes, work with a browser
 * transport, which cannot wait (ADR 0001).
 */
export interface Bridge {
  /** Throws a clear error if the bridge cannot run in this browser or page. */
  assertSupported(): void;
  /**
   * Loads the WebAssembly build made for this bridge. A download also parses the
   * dives with it, so that it does not depend on the build of another bridge.
   */
  loadLibdivecomputer: LoadLibdivecomputer;
  /**
   * Loads everything one download from the model needs. This comes before
   * connecting, because a dive computer that is disconnected without
   * libdivecomputer's closing message may refuse to connect again.
   */
  prepare(model: Model): Promise<PreparedDownload>;
}

/** Has to be either run or discarded, once. */
export interface PreparedDownload {
  /**
   * Settles when libdivecomputer has ended its session with the dive computer,
   * and leaves the transport open.
   */
  run(request: DownloadRequest): Promise<void>;
  /** Releases what was loaded, if the download cannot run after all. */
  discard(): void;
}

/** A dive as the dive computer delivers it, before it is parsed. */
export type RawDive = Omit<Dive, "parsed">;

export interface DownloadRequest {
  transport: OpenTransport;
  /** Called for each dive as it arrives, newest first. */
  onDive(dive: RawDive): void;
  /** Called often, with how much of the download is done, from 0 to 1. */
  onProgress(fraction: number): void;
  /**
   * Called once the dive computer has told what it is. Returns the id of the dive
   * to stop at, which is not delivered, or undefined to download every dive.
   */
  findDiveToStopAt(details: DiveComputerDetails): string | undefined;
  /** Checked regularly. Once true, the download stops early. */
  isCancelled(): boolean;
}
