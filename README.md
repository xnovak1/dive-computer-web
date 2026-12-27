# dive-computer-web

JS library for communicating with physical dive computers

## Development

You need Node.js 22.13 or newer and Git. On Linux and macOS you also need Python 3.10 or newer, and on Linux `xz`. On Windows the build downloads its own Python, and all commands work in PowerShell.

```bash
git clone --recurse-submodules https://github.com/xnovak1/dive-computer-web.git
cd dive-computer-web
npm ci
npm run build:wasm
```

`npm run build:wasm` compiles [libdivecomputer](https://github.com/libdivecomputer/libdivecomputer) to `src/wasm/libdivecomputer.wasm`. The first run installs the Emscripten version pinned in `.emscripten-version` into `.emsdk`, which takes about 1.6 GB. Git worktrees share the `.emsdk` of the main checkout.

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
