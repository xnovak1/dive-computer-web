import { expect, test } from "vitest";

import { listModels, setWasmUrl } from "../src/index.js";
import wasmUrl from "../src/wasm/libdivecomputer.wasm?url";

test("loads the .wasm file from the URL that the application provides", async () => {
  const file = await (await fetch(wasmUrl)).blob();
  const url = URL.createObjectURL(file);

  setWasmUrl(url);
  expect(await listModels()).not.toHaveLength(0);

  // Shows that it was not loaded from the default location.
  URL.revokeObjectURL(url);
  await expect(listModels()).rejects.toThrow();
});
