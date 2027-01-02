# dive-computer-web

> [!IMPORTANT]
> This library uses [libdivecomputer](https://github.com/libdivecomputer/libdivecomputer), an open source library for communicating with dive computers. It is compiled to WebAssembly and included in the package under its own [licence](#licence).

JS library for communicating with physical dive computers

## Usage

```ts
import { downloadDives, listModels } from "dive-computer-web";

const models = await listModels();
const model = models.find(({ product }) => product === "Peregrine");

button.onclick = async () => {
  for await (const dive of downloadDives(model)) {
    console.log(dive.id, dive.parsed?.startTime, dive.parsed?.maxDepth);
  }
};
```

The library loads a `.wasm` file, which [some bundlers](#the-wasm-file) need a setting for, such as Angular's.

`downloadDives` opens the browser's device picker, so call it and start the loop in a click handler. Dives arrive newest first. If a download fails, the dives it already delivered are still good, but older ones may be missing.

### Progress and cancelling

```ts
const controller = new AbortController();
cancelButton.onclick = () => controller.abort();

try {
  for await (const dive of downloadDives(model, {
    signal: controller.signal,
    onProgress: (fraction) => (progressBar.value = fraction),
    onDiveComputer: ({ model, serialNumber, firmware }) => {
      // …
    },
  })) {
    // …
  }
} catch (error) {
  if (!controller.signal.aborted) throw error;
}
```

- **Progress** is an estimate from 0 to 1. On the Peregrine it moves about once per dive.
- **The dive computer** tells its serial number, firmware and model before the first dive. The model can differ from the one that was chosen. A value that is not known is absent.
- **Cancelling** also interrupts waiting for the dive computer. The loop still gets the dives that have arrived by then, and rejects with the reason of the signal. While the dive computer is connecting, a cancel only takes effect once that has ended, which takes 30 seconds at most.

### Downloading only new dives

Store the download marker of a complete download, and pass it to the next one. This example is for a diver with a single dive computer:

```ts
const stored = localStorage.getItem("marker");

for await (const dive of downloadDives(model, {
  marker: stored ? JSON.parse(stored) : undefined,
  onComplete: (marker) =>
    localStorage.setItem("marker", JSON.stringify(marker)),
})) {
  await storeDive(dive);
}
```

- **The library stores nothing itself**, neither dives nor markers. A marker can be stored as JSON, and must not be changed.
- **Only a complete download yields a marker**, also if it found no new dives. `onComplete` is not called if the download failed or was cancelled, or if the loop was left early, because the next download would then skip older dives for good. Keep the previous marker in that case. The next download delivers some dives again, which `dive.id` can tell.
- **The marker comes last**, when the loop has handled every dive. So store each dive inside the loop, as above.
- **A marker belongs to one dive computer**, given by its model and serial number. With any other, it is ignored: the download fetches all dives, and yields a marker for that dive computer.
- **With several dive computers**, store one marker for each, and let the diver say which one they are about to connect. The marker has to be passed in before the serial number is known.
- **All dives are also fetched** if the dive computer does not tell its serial number, or no longer has the dive that the marker stands for. The same can happen if the diver chose another model than last time, because some models cannot be told apart.

### Errors

An expected failure is a `DiveComputerError`, whose `code` says what to tell the diver:

```ts
import { DiveComputerError } from "dive-computer-web";

try {
  // The loop from above.
} catch (error) {
  if (error instanceof DiveComputerError && error.code === "connectionLost") {
    // …
  }
}
```

| Code                   | What went wrong                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unsupportedBrowser`   | The browser lacks JSPI, or the device API for the model, such as Web Bluetooth. Device APIs are also missing when the page was not loaded over HTTPS. |
| `unsupportedTransport` | This library cannot connect to the model yet, in any browser.                                                                                         |
| `noDiveComputerChosen` | The diver closed the device picker, or the browser could not look for dive computers. Only the message of the `cause` says which.                     |
| `connectionFailed`     | The connection could not be opened.                                                                                                                   |
| `connectionLost`       | The connection broke during the download.                                                                                                             |
| `timeout`              | The dive computer stopped answering.                                                                                                                  |
| `protocolError`        | The dive computer answered in an unexpected way, for example because it is another model.                                                             |
| `unreadableData`       | The dive computer sent unreadable data, or `parseDive` got unreadable raw dive data. One unreadable dive does not make a whole download fail.         |
| `downloadRunning`      | Another download is still running, which goes on. Only one can run at a time.                                                                         |

- **Cancelling** is not in the list, because it rejects with the reason of the signal, which is an `AbortError` by default.
- **Any other error** is unexpected, for example when the `.wasm` file could not be loaded.
- **Trying again** needs no page reload: call `downloadDives` again in a click handler. After `connectionLost` and `connectionFailed`, tell the diver to turn Bluetooth on the dive computer off and on again if it cannot be reached, or to unplug its cable and plug it in again. When the connection breaks, the Peregrine does not notice that the download has ended, and it has refused a new connection after that. Trying again after a lost connection has not been tested with a real dive computer yet.

### Parsed dives

`dive.parsed` holds the start time, duration, depths, temperatures, dive mode, gases, tanks and samples of a dive.

- **Units:** metres, seconds, degrees Celsius, bar and litres. Gases are fractions from 0 to 1.
- **Missing values:** a value that the dive computer did not record is absent, never zero.
- **Times:** the start time is the local time of the dive, as separate fields and not as a `Date`. `utcOffset` is only there if the dive computer recorded its time zone, which the Peregrine does not. A few models only record UTC. Their times are in UTC, with a `utcOffset` of 0.

Store `dive.rawData` and the model to parse a dive again later, without the dive computer:

```ts
import { parseDive } from "dive-computer-web";

const parsed = await parseDive(model, rawData);
```

If the raw dive data is unreadable, `dive.parsed` is absent and `parseDive` rejects with a [`DiveComputerError`](#errors).

### What works in this browser

`listModels` tells for each model whether a download can work, so that a diver only gets to choose from those:

```ts
const models = await listModels();
const usable = models.filter((model) => !model.obstacle);
```

- **`obstacle`** is the code of the [error](#errors) that a download would fail with: `unsupportedBrowser` if another browser could do it, or `unsupportedTransport` if none can. It is absent if a download can be attempted.
- **`verified`** tells whether a recording of a real download from the model is replayed in the tests. Any other model without an `obstacle` is untested, so a download from it may fail.

`listTransports` tells which transports work:

```ts
import { listTransports } from "dive-computer-web";

for (const { transport, browserSupport, librarySupport } of listTransports()) {
  // …
}
```

- **`browserSupport`** is `true` if the current browser has the device API for the transport. It does not tell whether Bluetooth is turned on.
- **`librarySupport`** is the same in every browser: `"full"`, `"experimental"` if the transport has never been tested with a real dive computer, or `"none"` if it is not available yet.

| Transport | What it is           | Device API    | `librarySupport` |
| --------- | -------------------- | ------------- | ---------------- |
| `ble`     | Bluetooth Low Energy | Web Bluetooth | `"full"`         |
| `serial`  | Serial               | Web Serial    | `"experimental"` |
| `usbhid`  | USB HID              | WebHID        | `"experimental"` |
| `usb`     | USB                  | WebUSB        | `"experimental"` |

In a browser without JSPI nothing works, whatever its device APIs. `listModels` and `listTransports` then fail with `unsupportedBrowser`, like a download.

### Models

So far it can attempt models over these transports:

- **Bluetooth:** Shearwater models only.
- **Serial, experimental:** all models with this transport, such as the Suunto Vyper and the Mares Puck. See [below](#serial-models).
- **USB HID, experimental:** the Suunto and Scubapro models with this transport, such as the Suunto EON Steel and the Scubapro G2. It follows libdivecomputer's code, but has never been tested with a real dive computer. The browser's device picker shows every plugged-in dive computer of the chosen vendor with this transport. On Linux, the user also needs permission to use the device, usually through a udev rule. Without it, the download fails with `connectionFailed`.
- **USB, experimental:** the Atomic Aquatics Cobalt and Cobalt 2. It follows libdivecomputer's code, but has never been tested with a real dive computer. Both look the same to the browser, and `onDiveComputer` tells which one it is. On Linux, the user needs the same permission as for USB HID. On Windows, browsers can only open a USB device that uses the WinUSB driver.

It needs a browser with the device API for the transport and WebAssembly JavaScript Promise Integration (JSPI), such as desktop Chrome. The Shearwater Peregrine is the only verified model: a recording of a real download is replayed in the tests. It takes about 20 seconds per dive in Chrome on Windows 10. The other models it can attempt are untested.

A model with several transports uses Bluetooth if it can, then serial, then USB HID. For example, the Heinrichs Weikamp OSTC 4 uses serial, because its Bluetooth service is not known to this library yet.

#### Serial models

The serial transport follows libdivecomputer's code, but has never been tested with a real dive computer.

- **The device picker shows every serial port** of the computer, because libdivecomputer does not know which cables belong to a model. The diver has to know which one it is.
- **`connectionFailed`** often means that another program is using the port. On Linux, it can also mean that the user may not use serial ports, which usually takes membership of the group `dialout` or `uucp`.
- **The serial settings can only be changed by opening the port again,** which is a limit of Web Serial. A few models need that during a download, such as the Suunto D9 and the Cressi Edy. DTR and RTS are then off for a moment, which can cut the power of the cable, and anything that arrives meanwhile is lost. The library then waits 100 ms, which is an estimate, and ignores what arrives by then, because a cable can send anything while it starts. If a download from such a model fails, this is the first thing to suspect.
- **The Cochran models will probably not work,** except for the Commander TM. They change the speed right after a command, and the answer starts while the port is closed or the library waits.
- **The page must stay visible during the download,** so ask the diver not to switch tabs or minimise the window. Browsers slow down the timers of a hidden page to about one per second, but some models need shorter waits. The answer of the Suunto Vyper, for example, is lost if RTS is not cleared within half a second after the command, and the download then fails with `timeout`.
- **What Web Serial does not have:** 5 or 6 data bits, 1.5 stop bits, mark and space parity, and XON/XOFF flow control. No driver in libdivecomputer uses them.

A [recording](#recordings) of a download helps a lot, also if the download fails.

### The `.wasm` file

The library loads `libdivecomputer.wasm` from next to the JavaScript that contains the library. Vite puts it there without any setup. Other bundlers may not, and then every function that needs the file fails, because it could not be loaded. No special headers are needed, so plain static hosting such as GitHub Pages works.

If the file is somewhere else, say where before calling anything else. A relative URL is relative to the page, or to its `<base href>` if it has one, as in Angular applications:

```ts
import { setWasmUrl } from "dive-computer-web";

setWasmUrl("assets/libdivecomputer.wasm");
```

The file has to come from the same version of the package as the JavaScript.

#### Angular

Angular's application builder (`@angular/build:application`) does not copy the file by itself. Add it to the `assets` of the `build` target in `angular.json`, together with its [licence](#licence):

```json
"assets": [
  {
    "glob": "libdivecomputer.{wasm,LICENSE.txt}",
    "input": "node_modules/dive-computer-web/dist/wasm",
    "output": "/"
  }
]
```

This is tested with Angular 22, in development and production builds and with `ng serve`. Two things to know:

- **Angular does not add a hash to the name of the file,** unlike to the JavaScript. If your hosting lets browsers cache files for long, an update of this library can meet an old `.wasm` file. To avoid that, put the version into `output`, such as `/dive-computer-web-1.2.3`, and call `setWasmUrl("dive-computer-web-1.2.3/libdivecomputer.wasm")`, without a slash at the start.
- **Angular's service worker only caches the files that it is told to.** To make the file available offline and update it together with the JavaScript, add `/libdivecomputer.wasm`, or its path if you changed `output`, to the `files` of the asset group in `ngsw-config.json` that has the JavaScript.

## Licence

The code of this library is under the [MIT License](LICENSE). `libdivecomputer.wasm` contains [libdivecomputer](https://github.com/libdivecomputer/libdivecomputer), which is under the LGPL, version 2.1 or later. Its licence text, with a link to the exact source code, is next to it in the package as `libdivecomputer.LICENSE.txt`.

If you distribute the `.wasm` file with your application, include that text, and keep the file separate and not inlined into JavaScript, so that users can replace it ([ADR 0003](docs/adr/0003-mit-code-with-separate-lgpl-wasm.md)). To use your own build of libdivecomputer, build the `.wasm` file as described [below](#development) and replace the file with it.

## Development

You need Node.js 22.13 or newer and Git. On Linux and macOS you also need Python 3.10 or newer, and on Linux `xz`. On Windows the build downloads its own Python, and all commands work in PowerShell.

```bash
git clone --recurse-submodules https://github.com/xnovak1/dive-computer-web.git
cd dive-computer-web
npm ci
npm run build:wasm
```

`npm run build:wasm` compiles [libdivecomputer](https://github.com/libdivecomputer/libdivecomputer) to one `.wasm` file for each [bridge](#bridges) in `src/wasm`. The first run installs the Emscripten version pinned in `.emscripten-version` into `.git/emsdk`, which takes about 1.6 GB and is shared by all worktrees. Versions that are no longer used can be deleted there by hand.

When a pull changes the pinned libdivecomputer commit, update the submodule before building again, because `git pull` leaves it on the old commit:

```bash
git submodule update
npm run build:wasm
```

| Command                | What it does                                                           |
| ---------------------- | ---------------------------------------------------------------------- |
| `npm run demo`         | Serves the demo page                                                   |
| `npm test`             | Runs the tests, mostly in Chromium (`npx playwright install chromium`) |
| `npm run test:package` | [Tests the package](#the-package) in an Angular application            |
| `npm run lint`         | Runs ESLint                                                            |
| `npm run format`       | Formats the code with Prettier                                         |
| `npm run typecheck`    | Checks the types                                                       |
| `npm run build`        | Builds the `.wasm` files and the package in `dist`                     |
| `npm run durability`   | Checks how every bridge copes with [faults](#durability)               |
| `npm run benchmark`    | [Measures](#benchmarks) what a download costs with every bridge        |

### The package

`npm run test:package` packs the library like `npm publish` would, installs it in a copy of the small Angular application in `test/package/angular-app`, and opens that in Chromium. It uses the existing `.wasm` files, so run `npm run build:wasm` first. Angular 22 needs Node.js 22.22.3 or newer.

Its `angular.json` has the setup that the [Angular section](#angular) describes, so change both together. The application uses the same builder and compiler settings as [GasPlanner](https://github.com/jirkapok/GasPlanner), which this library is made for. `npm pack` makes a file that can be installed in any other application, after `npm run build`.

### Updating libdivecomputer

Every Monday, the "Update libdivecomputer" workflow checks whether libdivecomputer's main branch has new commits. If it has, it opens a pull request that updates the pinned commit and lists the new commits and the added or removed models. To check at any other time, start the workflow by hand on the Actions page.

- **Merging:** review the pull request and merge it by hand. Its title starts with `fix:`, or with `feat:` if models were added, so that the merge leads to a new version once publishing is on.
- **If the test of the USB IDs fails,** libdivecomputer knows other USB HID or USB devices than before. Copy the change to `src/transports/usb-ids.ts`.
- **While it is open,** the next run updates it instead of opening another one. Commits that you pushed to its branch are kept, but changes to its title and description are not. It also merges `main` into the branch, unless a workflow file changed there, which a workflow may not be allowed to push. In that case, use "Update branch" on the pull request.
- **If you close it without merging,** the next run opens a new one, starting from `main`. That also helps when a run fails because `main` cannot be merged into the branch.
- **CI** runs on the branch, started by the job itself, because GitHub does not start it for pull requests from a workflow. GitHub may also offer to approve waiting workflows, which is not needed for CI.
- **Setup:** the repository setting "Allow GitHub Actions to create and approve pull requests" must be on. It is under Settings, Actions, General.
- **If nothing happens in the repository for 60 days,** GitHub turns the schedule off. It can be turned on again on the Actions page.

### Bridges

libdivecomputer waits for bytes, but browser transports cannot wait. A bridge solves this, and several are built to compare them ([ADR 0001](docs/adr/0001-compare-three-bridges-ship-one.md)). Each has its own build of libdivecomputer, made from the same compiled sources. The demo page can switch between them, but still needs JSPI to list the models and to make recordings.

| Bridge   | Build in `src/wasm`             | In the package |
| -------- | ------------------------------- | -------------- |
| JSPI     | `libdivecomputer.wasm`          | Yes            |
| Asyncify | `libdivecomputer-asyncify.wasm` | No             |
| Worker   | `libdivecomputer-worker.wasm`   | No             |

The JSPI bridge lets the browser suspend the WebAssembly code. The Asyncify bridge needs no such browser feature, because Emscripten rewrites the code so that it can save its call stack, return to the browser and continue later. That makes the code larger and slower, depending on these settings in `scripts/build-wasm.mjs`:

- **`ASYNCIFY`** rewrites every function that may be running while libdivecomputer waits. The `.wasm` file grows from 345 KB to 584 KB, or from 148 KB to 205 KB gzipped.
- **`ASYNCIFY_IGNORE_INDIRECT`** is off, which is the default. Turning it on would keep the file at 345 KB, but downloads would fail: libdivecomputer calls its drivers and the transport through function pointers, and those functions would not be rewritten. This also means that functions that never wait, such as parsers, are rewritten, because Emscripten cannot tell them apart.
- **`ASYNCIFY_ONLY`, `ASYNCIFY_REMOVE` and `ASYNCIFY_ADD`** are not used. They could make the file smaller by listing functions by hand, but one mistake breaks a driver, and only the Peregrine's can be tested.
- **`ASYNCIFY_STACK_SIZE`** is 64 KB instead of the default 4 KB. It limits the saved call stack, and has no effect on the file size. Replays of the recordings in `test/recordings` need less than 400 bytes, but other drivers may need more. When the space runs out, the download usually hangs, with an error only in the console.
- **`-Os`** is used for every build. With `-O3`, the Asyncify build grows by another 1%.

The worker bridge needs no suspending at all, because libdivecomputer may block inside a web worker. Its `.wasm` file is as small as that of the JSPI bridge, but the bridge has other costs:

- **The page has to be cross-origin isolated**, because browsers only share memory between threads on such a page. That takes the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, which `npm run demo` and the tests send. Without them, a download with this bridge fails with an error that names them.
- **The page does everything that involves the transport**, because Web Bluetooth does not exist in workers. For each read, write and sleep, for everything that only serial or USB has, and each time libdivecomputer discards old input or checks for a cancel, the worker sends it a message and blocks until the answer is in the shared memory. A read usually takes two of these round trips, because such a check comes before it.
- **Each download starts its own worker**, which ends with the download, also after a cancel or a failure. If the page itself fails because of a bug, Chrome takes 2 seconds to end a blocked worker.
- **The build is loaded twice**, in the worker for the download and in the page for parsing the dives.

### Durability

`npm run durability` causes the same faults with every bridge and saves how each one copes in `comparison/durability.json`. It takes about 20 seconds, needs the same Chromium as the tests, and also runs as one of them.

| Fault        | What happens in the middle of a dive                            |
| ------------ | --------------------------------------------------------------- |
| `disconnect` | The connection is lost                                          |
| `lateData`   | A packet arrives 2 seconds late, but before the read times out  |
| `lostData`   | The last packet of a reply never arrives, so the read times out |
| `hiddenTab`  | The tab is hidden until the download has ended                  |
| `cancel`     | The download is cancelled while a read is waiting               |

- **A bridge passes** if the download delivers every dive or fails with a clear error, which is a `DiveComputerError` that fits the fault, or the reason of the signal after a cancel. A cancel must not hide any other error. With `lateData` and `hiddenTab` the connection still works, so the download has to finish. After that, a download without a fault has to work on the same page.
- **A bridge that hangs fails** after 60 seconds, which `npm run durability -- --time-limit 30` changes. Every check has its own browser, so not even a blocked page holds up the others. If a fault could not be caused, for example because the tab stayed visible, the outcome is `notTested`, and the command fails after saving the results.
- **Every bridge gets exactly the same fault,** because it is written into the recording of the real Peregrine, always at the same read. The replay fails if a bridge reacts differently from what libdivecomputer does in that case. It runs at full speed, except for 20 operations from the fault on.
- **The tab is really hidden,** by minimising its window, so the browser slows down its timers to about one per second. The replay uses such timers, too, so its packets arrive later than those of a real dive computer would. The tab is only hidden for a few seconds. Chrome slows down timers even more after 5 minutes, which is not tested.

### Benchmarks

`npm run benchmark` measures what a download costs with every bridge, and saves the raw numbers in `comparison/benchmark.json`. It takes about two and a half hours. It needs the `.wasm` files and the same Chromium as the tests. Close other programs, plug in a laptop, and leave the computer alone meanwhile.

For a quick look without reliable numbers, run this. The command then fails, because the results are not precise, but still saves them:

```bash
npm run benchmark -- --repeats 1 --full-speed-repeats 1 --output build/benchmark.json
```

| Measurement     | What it is                                                                             |
| --------------- | -------------------------------------------------------------------------------------- |
| `totalTime`     | From the start of the download until its end, in milliseconds                          |
| `cpuTime`       | CPU time of the page during the download, in milliseconds                              |
| `longestFreeze` | The longest time that the page could not react to anything, in milliseconds            |
| `memory`        | How much more memory the page uses at the end of the download than before it, in bytes |
| `sizes`         | Size of the `.wasm` file and of the JavaScript, in bytes, both raw and gzipped         |

What they include, and what to know about them:

- **Replays:** every bridge downloads the same recording of the real Peregrine, once at original timing, which takes 34 seconds, and once at full speed, where the dive computer answers immediately. `speed` tells which. Use `--recording` for another one, for example a longer one that is not in the repository. Only its file name is saved.
- **Total time** includes loading and compiling the `.wasm` file from a server on the same computer, parsing the dives and closing the connection, which alone takes half a second at original timing. It does not include the device picker and connecting, which a replay does not have.
- **CPU time** comes from Chrome's developer tools protocol. It counts all threads of the page's process, so also web workers, compiling and garbage collection. It moves in steps of 10 ms on Linux, and may be coarser on other systems, so a single value says little about a download at full speed. Chromium's finer clocks for single threads are not used, because they miss some of the work, and more with one bridge than with another.
- **The longest freeze** is the longest task on the main thread in a trace of the browser. From about 50 ms on, a page feels slow. It is measured in downloads of its own, because tracing takes CPU time.
- **Memory** is the private memory of the page's process, so also that of web workers and WebAssembly. It is measured in downloads of its own, at full speed, because they are held for half a second right before the last read or write. All dives have arrived by then, and the bridge still has everything it needs. The page collects its garbage before both readings, but a worker cannot, because it is blocked.
- **The sizes** are those of the package if it shipped that bridge. The whole public API is built and minified by Vite. Each file is compressed on its own with gzip level 9. The JavaScript of the worker bridge includes the script of its worker.
- **Every download gets its own browser**, so that nothing is left over from an earlier one. The page is built, as for an application. Only one download runs at a time, and the bridges take turns, so that a computer that slows down affects all of them.

#### How many times each download is repeated

One download says little, because other programs, compiling in the background and garbage collection change every number. So for each measurement, each bridge downloads 30 times at original timing and 300 times at full speed, where the numbers vary more.

- **`typicalValue`** is the median, which a few disturbed runs hardly change. For the CPU time it is the mean, because the steps of its clock cancel out in a mean, but not in a median. `statistic` tells which one it is.
- **The spread** is given by `middleHalf`, which leaves out the lowest and the highest quarter of the runs, and by `range`, from the lowest to the highest.
- **`confidenceInterval`** tells how far the typical value can be trusted: with 95% confidence, the true one lies in it. For a median it follows from the order of the values alone, and does not assume that they are normally distributed, because such measurements usually are not. For a mean it comes from Student's t-distribution. It is absent if there are fewer than 6 runs.
- **`isPrecise`** is true if this interval reaches at most 4% to either side of the typical value. If two bridges then differ by more than 10%, their intervals cannot overlap, so the difference is statistically significant.
- **If a total time, CPU time or memory is not precise,** `isPrecise` at the top of the file is false, and the command fails after saving the results. Run it again with more repeats. The longest freeze does not have to be precise, because it depends on a single moment.
- **The number of repeats is fixed in advance.** Repeating until the results look precise, or until a difference shows up, would favour results that only do so by chance.
- **If a download fails or hangs,** the command stops and saves nothing, so an earlier file stays as it is. That only happens if a bridge is broken, which `npm test` finds faster.

`--repeats`, `--full-speed-repeats` and `--precision`, in percent, change these limits. The file contains the ones that were used, and every single run in `runs`, in the order in which they ran. It also has the version of the browser, the libdivecomputer commit and details of the computer, but not its name.

What counts as a near tie between two bridges, and which one is simpler, was decided before the first complete run, in [ADR 0001](docs/adr/0001-compare-three-bridges-ship-one.md#what-counts-as-a-near-tie).

### Recordings

The demo page can record a download and save it as a JSON file, also when the download fails or is cancelled after connecting. The recording contains the serial number of the dive computer and real dives, so think before you share one. It also contains what had arrived when a read failed, the settings and signals of a serial port, and the control requests to a USB device.

To keep a recording short, limit it to the newest dives. Some dive computers, such as the Peregrine, send their whole list of dives first. The recording then still shows the date, start and end time and maximum depth of older dives, possibly including deleted ones, but not their profiles.

In tests, a recording can stand in for the dive computer:

```ts
import { downloadThrough } from "../src/download.js";
import { replay } from "../src/replay.js";

for await (const dive of downloadThrough(
  bridge,
  replay(recording, "full"), // or "original" for the original timing
  recording.model,
  { maxDives: recording.maxDives }, // only there if the recording was limited
)) {
  // …
}
```

`downloadThrough` is what `downloadDives` runs internally, with the bridge and the dive computer left open. The replay fails as soon as the library does something that is not in the recording, such as sending different bytes. That error only reaches a loop that runs to the end, not one that is left early or cancelled. The replay of a cancelled download has to be cancelled at the same point. Replay tests run with every bridge in `test/bridges.ts`.

The recordings in `test/recordings` are replayed by `test/recordings.test.ts`. Next to each one is a `.dives.json` file with the dives it has to deliver, raw and parsed. To add a recording:

1. Save it there without changing it.
2. Add its model to `VERIFIED_MODELS` in `src/models.ts`, if it is not there yet.
3. Run `npm test`, which writes the `.dives.json` file.
4. Compare the values in that file with what the dive computer shows, and commit all changes.

After an intended change to the parsed form, `npm test -- -u` writes the files again. `fake-peregrine.json` was made with the fake in `test/fakes/peregrine.ts`, not with a real dive computer. Recordings whose name starts with `fake-` do not make a model verified.
