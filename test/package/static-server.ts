import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

/**
 * Serves a folder the way plain static hosting such as GitHub Pages does, without
 * any special headers.
 */
export async function serveFolder(folder: string) {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, "http://localhost");
    const file = path.join(
      folder,
      pathname.endsWith("/") ? `${pathname}index.html` : pathname,
    );
    if (!existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    const type = CONTENT_TYPES[path.extname(file)];
    response.writeHead(200, type ? { "Content-Type": type } : {});
    createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "localhost", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}/`,
    close: () => server.close(),
  };
}
