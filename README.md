# dive-computer-web

JS library for communicating with physical dive computers

## Usage

```ts
import { downloadDives, listModels } from "dive-computer-web";

const models = await listModels();
const model = models.find(({ product }) => product === "Peregrine");

button.onclick = async () => {
  for await (const dive of downloadDives(model)) {
    console.log(dive.id, dive.rawData);
  }
};
```

`downloadDives` opens the browser's device picker, so call it and start the loop in a click handler. Dives arrive newest first. If a download fails, the dives it already delivered are still good, but older ones may be missing.

So far it can only attempt Shearwater models over Bluetooth, all of them untested models, and needs a browser with Web Bluetooth and WebAssembly JavaScript Promise Integration (JSPI), such as desktop Chrome. Dives have been downloaded from a real Shearwater Peregrine, at about 20 seconds per dive in Chrome on Windows 10.

## Development

You need Node.js 22.13 or newer and Git. On Linux and macOS you also need Python 3.10 or newer, and on Linux `xz`. On Windows the build downloads its own Python, and all commands work in PowerShell.

```bash
git clone --recurse-submodules https://github.com/xnovak1/dive-computer-web.git
cd dive-computer-web
npm ci
npm run build:wasm
```

`npm run build:wasm` compiles [libdivecomputer](https://github.com/libdivecomputer/libdivecomputer) to `src/wasm/libdivecomputer.wasm`. The first run installs the Emscripten version pinned in `.emscripten-version` into `.git/emsdk`, which takes about 1.6 GB and is shared by all worktrees. Versions that are no longer used can be deleted there by hand.

When a pull changes the pinned libdivecomputer commit, update the submodule before building again, because `git pull` leaves it on the old commit:

```bash
git submodule update
npm run build:wasm
```

| Command             | What it does                                                   |
| ------------------- | -------------------------------------------------------------- |
| `npm run demo`      | Serves the demo page                                           |
| `npm test`          | Runs the tests in Chromium (`npx playwright install chromium`) |
| `npm run lint`      | Runs ESLint                                                    |
| `npm run format`    | Formats the code with Prettier                                 |
| `npm run typecheck` | Checks the types                                               |
| `npm run build`     | Builds the `.wasm` file and the package in `dist`              |

### Recordings

The demo page can record a download and save it as a JSON file, also when the download fails after connecting. The recording contains the serial number of the dive computer and real dives, so think before you share one.

In tests, a recording can stand in for the dive computer:

```ts
import { downloadThrough } from "../src/download.js";
import { replay } from "../src/replay.js";

for await (const dive of downloadThrough(
  bridge,
  replay(recording, "full"), // or "original" for the original timing
  recording.model,
)) {
  // …
}
```

`downloadThrough` is what `downloadDives` runs internally, with the bridge and the dive computer left open. The replay fails as soon as the library does something that is not in the recording, such as sending different bytes. That error only reaches a loop that runs to the end, not one that is left early. Replay tests run with every bridge in `test/bridges.ts`.
