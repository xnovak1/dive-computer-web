import { DiveComputerError } from "../errors.js";

/**
 * Runs what opens the browser's device picker, at once. Fails with
 * `noDiveComputerChosen` if the diver chooses nothing.
 */
export async function openPicker<Device>(
  request: () => Promise<Device>,
): Promise<Device> {
  try {
    return await request();
  } catch (error) {
    // Browsers also use this name when Bluetooth is not available. Only the
    // message of the cause tells which it was.
    if (error instanceof DOMException && error.name === "NotFoundError") {
      throw new DiveComputerError(
        "noDiveComputerChosen",
        "No dive computer was chosen",
        { cause: error },
      );
    }
    throw error;
  }
}
