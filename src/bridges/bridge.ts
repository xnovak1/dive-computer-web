import type { Dive } from "../download.js";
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
   * Runs one download. Settles once libdivecomputer has ended its session with
   * the dive computer, and leaves the transport open.
   */
  download(request: DownloadRequest): Promise<void>;
}

export interface DownloadRequest {
  model: Pick<Model, "vendor" | "product">;
  transport: OpenTransport;
  /** Called for each dive as it arrives, newest first. */
  onDive(dive: Dive): void;
  /** Checked regularly. Once true, the download stops early. */
  isCancelled(): boolean;
}
