import { DiveComputerError } from "../errors.js";

/**
 * Runs what opens the browser's device picker, at once. Fails with
 * `noDiveComputerChosen` if the diver chooses nothing.
 */
export async function openPicker<Device>(
  request: () => Promise<Device | undefined>,
): Promise<Device> {
  let device: Device | undefined;
  let cause: unknown;
  try {
    device = await request();
  } catch (error) {
    // Browsers also use this name when Bluetooth is not available. Only the
    // message of the cause tells which it was.
    if (!(error instanceof DOMException && error.name === "NotFoundError")) {
      throw error;
    }
    cause = error;
  }
  // WebHID does not fail when the picker is closed, but returns nothing.
  if (device) return device;
  throw new DiveComputerError(
    "noDiveComputerChosen",
    "No dive computer was chosen",
    cause ? { cause } : undefined,
  );
}
