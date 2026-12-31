import type { ChooseDiveComputer } from "../src/transport.js";

/**
 * Calls the action right before one of the reads and writes of a download, which waits
 * for it. The position counts them from 0. The action gets the timeout that reads have
 * at that time.
 */
export function beforeOperation(
  choose: ChooseDiveComputer,
  position: number,
  action: (timeout: number) => Promise<void>,
): ChooseDiveComputer {
  return async () => {
    const chosen = await choose();
    return {
      async connect() {
        const transport = await chosen.connect();
        const read = transport.read.bind(transport);
        const write = transport.write.bind(transport);
        const setTimeout = transport.setTimeout.bind(transport);
        let next = 0;
        let timeout = -1;
        return Object.assign(transport, {
          async read(size: number) {
            if (next++ === position) await action(timeout);
            return read(size);
          },
          async write(data: Uint8Array<ArrayBuffer>) {
            if (next++ === position) await action(timeout);
            return write(data);
          },
          setTimeout(milliseconds: number) {
            timeout = milliseconds;
            setTimeout(milliseconds);
          },
        });
      },
    };
  };
}
