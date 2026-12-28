import { DiveComputerError, type DiveComputerErrorCode } from "../src/index.js";

/** What went wrong and what the diver can do about it. */
export const ERROR_MESSAGES: Record<DiveComputerErrorCode, string> = {
  unsupportedBrowser:
    "This browser lacks Web Bluetooth or JSPI, which are needed to connect to a dive computer. Use a recent version of Chrome on a desktop computer.",
  unsupportedTransport:
    "This model cannot be reached over Bluetooth yet. Choose another model.",
  noDiveComputerChosen:
    "No dive computer was chosen. If yours was not in the list, check that Bluetooth is turned on, on the dive computer as well as on this computer.",
  connectionFailed:
    "Could not connect to the dive computer. Turn Bluetooth on the dive computer off and on again, then try again.",
  connectionLost:
    "The connection to the dive computer was lost. Keep it close to this computer. Before you try again, you may have to turn Bluetooth on the dive computer off and on again.",
  timeout:
    "The dive computer stopped answering. Check that it is still in Bluetooth mode and close to this computer, then try again.",
  protocolError:
    "The dive computer sent something unexpected. Check that you chose the right model, then try again.",
  unreadableData:
    "The dive computer sent data that cannot be read. Check that you chose the right model, then try again.",
  downloadRunning:
    "Another download is still running. Wait until it has ended, or cancel it.",
};

/** Explains an error to the diver. */
export function describeError(error: unknown): string {
  return error instanceof DiveComputerError
    ? ERROR_MESSAGES[error.code]
    : `Something unexpected went wrong: ${String(error)}`;
}
