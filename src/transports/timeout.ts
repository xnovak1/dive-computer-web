import { TransportError } from "../transport.js";

/**
 * How long connecting may take. Browsers may never give up themselves, and no
 * other download can start until this one has ended.
 */
const CONNECT_TIMEOUT_MS = 30_000;

/**
 * Waits for a connection, but not for too long. The browser may still connect later,
 * when nobody is waiting any more, so `close` is called with what it opened then.
 * `giveUp` is called at once after every failure, to end an attempt that goes on.
 */
export async function limitConnecting<Connection>(
  connecting: Promise<Connection>,
  close: (connection: Connection) => Promise<void>,
  giveUp?: () => void,
): Promise<Connection> {
  try {
    return await withTimeout(connecting, CONNECT_TIMEOUT_MS);
  } catch (error) {
    connecting.then(close).catch(() => {});
    giveUp?.();
    throw error;
  }
}

/** Waits for the action at most this long, or forever if the time is negative. */
export async function withTimeout<T>(
  action: Promise<T>,
  milliseconds: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    if (milliseconds < 0) return;
    timer = setTimeout(
      () => reject(new TransportError("timeout")),
      milliseconds,
    );
  });
  try {
    return await Promise.race([action, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
