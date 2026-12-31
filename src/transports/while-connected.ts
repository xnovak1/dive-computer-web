import { TransportError } from "../transport.js";

/** Runs an action that needs the connection. If that is or gets lost, the error says so. */
export async function whileConnected(
  isConnected: () => boolean,
  action: () => Promise<void>,
): Promise<void> {
  if (!isConnected()) throw new TransportError("disconnected");
  try {
    await action();
  } catch (error) {
    if (isConnected()) throw error;
    throw new TransportError("disconnected", { cause: error });
  }
}
