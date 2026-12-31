/** What went wrong, so that an application can explain it to the diver. */
export type DiveComputerErrorCode =
  /** The browser lacks something that this library needs. */
  | "unsupportedBrowser"
  /** This library cannot connect to the model, in any browser. */
  | "unsupportedTransport"
  /**
   * The diver closed the device picker without choosing a dive computer, or the
   * browser could not look for one, for example without a Bluetooth adapter.
   */
  | "noDiveComputerChosen"
  /**
   * The connection could not be opened. If the dive computer uses Bluetooth, the
   * diver may have to restart that on it before trying again.
   */
  | "connectionFailed"
  /**
   * The connection broke during the download. If the dive computer uses Bluetooth,
   * the diver may have to restart that on it before trying again, because it does
   * not know that the download has ended.
   */
  | "connectionLost"
  /** The dive computer stopped answering. */
  | "timeout"
  /** The dive computer answered in a way that libdivecomputer does not expect. */
  | "protocolError"
  /** The dive computer sent unreadable data, or the raw dive data is unreadable. */
  | "unreadableData"
  /** Another download has not ended yet. It goes on. */
  | "downloadRunning";

/**
 * An expected failure. A cancelled download rejects with the reason of its signal
 * instead, which is an `AbortError` by default.
 */
export class DiveComputerError extends Error {
  override readonly name = "DiveComputerError";
  readonly code: DiveComputerErrorCode;

  /** The message is for developers. The cause says what led to it, if known. */
  constructor(
    code: DiveComputerErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.code = code;
    // Until a stack trace is first read, Chrome keeps everything alive that the
    // functions in it can reach, such as the memory of libdivecomputer. An
    // application may keep the error for long without ever reading it.
    void this.stack;
    if (options?.cause instanceof Error) void options.cause.stack;
  }
}
