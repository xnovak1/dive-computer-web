import { TransportError } from "../transport.js";

/**
 * How long connecting may take. Browsers may never give up themselves, and no
 * other download can start until this one has ended.
 */
const CONNECT_TIMEOUT_MS = 30_000;

/**
 * Waits for a connection, but not for too long. The browser may still connect later,
 * when nobody is waiting any more, so `close` is called with what it opened then.
 */
export async function limitConnecting<Connection>(
  connecting: Promise<Connection>,
  close: (connection: Connection) => Promise<void>,
): Promise<Connection> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new TransportError("timeout"));
      connecting.then(close).catch(() => {});
    }, CONNECT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([connecting, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
