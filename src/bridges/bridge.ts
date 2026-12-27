import type { Dive } from "../download.js";
import type { LoadLibdivecomputer } from "../libdivecomputer.js";
import type { Model } from "../models.js";
import type { OpenTransport } from "../transport.js";

/**
 * A way of letting libdivecomputer, which waits for bytes, work with a browser
 * transport, which cannot wait (ADR 0001).
 */
export interface Bridge {
  /** Throws a clear error if the bridge cannot run in this browser. */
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
  prepare(model: Model): Promise<RunDownload>;
}

/**
 * Runs the prepared download, once. Settles when libdivecomputer has ended its
 * session with the dive computer, and leaves the transport open.
 */
export type RunDownload = (request: DownloadRequest) => Promise<void>;

/** A dive as the dive computer delivers it, before it is parsed. */
export type RawDive = Omit<Dive, "parsed">;

export interface DownloadRequest {
  transport: OpenTransport;
  /** Called for each dive as it arrives, newest first. */
  onDive(dive: RawDive): void;
  /** Checked regularly. Once true, the download stops early. */
  isCancelled(): boolean;
}
