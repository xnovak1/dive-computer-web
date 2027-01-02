# Contributing

You can help without writing code: [record a download](docs/recording-guide.md) from your dive computer. The rest of this page is for changing the library.

## Development

You need Node.js 22.14 or newer and Git. On Linux and macOS you also need Python 3.10 or newer, and on Linux `xz`. On Windows the build downloads its own Python, and all commands work in PowerShell.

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

Its `angular.json` has the setup that the [Angular section](README.md#angular) describes, so change both together. The application uses the same builder and compiler settings as [GasPlanner](https://github.com/jirkapok/GasPlanner), which this library is made for. `npm pack` makes a file that can be installed in any other application, after `npm run build`.

### Pull request titles

Pull requests are squashed, and the title becomes the commit message on `main`. semantic-release works out the next version and the release notes from it, so it has to follow [Conventional Commits](https://www.conventionalcommits.org):

| Title                                                                              | While the version is 0.x   |
| ---------------------------------------------------------------------------------- | -------------------------- |
| `feat: …`                                                                          | Raises the minor number    |
| `fix: …`, `perf: …` or `revert: …`                                                 | Raises the patch number    |
| A `!` before the colon, such as `feat!: …`, for a breaking change                  | Raises the minor number    |
| `docs: …`, `style: …`, `chore: …`, `refactor: …`, `test: …`, `build: …` or `ci: …` | Releases nothing by itself |

A scope is allowed, such as `fix(serial): …`. GitHub suggests `Revert "…"` for a revert, which has to be changed to `revert: …`.

The "Pull request title" workflow checks the title, and runs again when it is edited. Don't make it a required check: GitHub does not start it for the [weekly pull request](#updating-libdivecomputer), which could then not be merged.

### Changing the Bluetooth code

A merge to `main` is published at once when publishing is on, and no test can replace a real dive computer. So when a pull request changes the Bluetooth transport, its service table or a helper that it uses, a workflow comments on it with the [Peregrine checklist](docs/peregrine-checklist.md). Go through it before merging. Nothing blocks the merge if you don't.

### Releases

The release job in `.github/workflows/ci.yml` runs on `main` after all checks have passed. semantic-release works out the version from the titles since the last version tag, creates the tag, publishes the build that was just tested to npm, and creates a GitHub release with the notes. The version in `package.json` stays 0.0.0, because `main` only accepts pull requests.

- **Publishing is off** unless the repository variable `PUBLISH_RELEASES` is `true`. Without it, the job is a dry run: its log shows the next version and the release notes. It does not log in to npm, so it cannot tell whether that would work.
- **The job fails without the tag of an earlier version,** because semantic-release would then choose 1.0.0. The tag `v0.0.0` on the first commit is where it starts.
- **Going to 1.0.0** is a change to `release.config.js`: remove the rule that makes a breaking change raise the minor number. The next breaking change then releases 1.0.0.
- **No npm token is stored.** npm trusts the workflow file `ci.yml` of this repository instead, so don't rename it.

To switch publishing on for the first time:

1. Publish 0.0.0 by hand with `npm run build` and `npm publish`, because the settings of a package only exist once it does.
2. On npmjs.com, open the settings of the package and add a trusted publisher: GitHub Actions, user `xnovak1`, repository `dive-computer-web`, workflow `ci.yml`, no environment. Under "Allowed actions", allow `npm publish`. It expires if nothing is published with it within 2 days.
3. On GitHub, under Settings, Secrets and variables, Actions, Variables, add `PUBLISH_RELEASES` with the value `true`.
4. Merge a pull request, or start the CI workflow by hand on `main`.

If the job fails after it has pushed the tag, but before the version is on npm, delete the tag on GitHub and run the job again. Otherwise it takes the version for released.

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

The demo page can record a download and save it as a JSON file, also when the download fails or is cancelled after connecting. The recording contains the serial number of the dive computer and real dives, so think before you share one. The [recording guide](docs/recording-guide.md) lists everything personal in it. It also contains what had arrived when a read failed, the settings and signals of a serial port, and the control requests to a USB device.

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
