# dive-computer-web

> [!IMPORTANT]
> This library uses [libdivecomputer](https://github.com/libdivecomputer/libdivecomputer), an open source library for communicating with dive computers. It is compiled to WebAssembly and included in the package under its own [licence](#licence).

JS library for communicating with physical dive computers

## Installation

```bash
npm install dive-computer-web
```

The package has no dependencies, and contains types for TypeScript. It only works in [some browsers](#browser-support) and with [some dive computers](#models).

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

## Browser support

The library needs WebAssembly JavaScript Promise Integration (JSPI), and the device API for the [transport](#what-works-in-this-browser) of the model. These are the first versions that have both:

| Browser                                      | Bluetooth | Serial | USB HID | USB |
| -------------------------------------------- | --------- | ------ | ------- | --- |
| Chrome and Edge on a computer                | 137       | 137    | 137     | 137 |
| Opera on a computer                          | 121       | 121    | 121     | 121 |
| Chrome on Android                            | 137       | 148    | No      | 137 |
| Opera on Android                             | 90        | 99     | No      | 90  |
| Samsung Internet                             | 30        | 31     | No      | 30  |
| Firefox on a computer                        | No        | 153    | No      | No  |
| Firefox on Android, and Safari on any device | No        | No     | No      | No  |

- **The table follows [MDN's compatibility data](https://github.com/mdn/browser-compat-data)** of December 2026. A real download has only been tested in Chrome on Windows 10.
- **The page has to be loaded over HTTPS,** or from `localhost`.
- **On Linux,** Bluetooth is off by default in Chrome, Edge and Opera, and has to be turned on in the browser's flags.
- **No browser on an iPhone or iPad works** if it is built on Safari's engine, which has none of the device APIs.

To find out in code, see [what works in this browser](#what-works-in-this-browser).

## Models

**Verified:** the Shearwater Peregrine, over Bluetooth. It is the only model with a recording of a real download, which is replayed in the tests. A download takes about 20 seconds per dive in Chrome on Windows 10.

**Untested:** downloads from these models can be attempted, but may fail:

- **Bluetooth:** the other Shearwater models with Bluetooth Low Energy: Petrel 2 and 3, Perdix, Perdix AI, Perdix 2 and 3, Nerd 2, Teric, Tern, Tern TX and Peregrine TX.
- **Serial, experimental:** all models with this transport, such as the Suunto Vyper and the Mares Puck. See [below](#serial-models).
- **USB HID, experimental:** the Suunto and Scubapro models with this transport, such as the Suunto EON Steel and the Scubapro G2. It follows libdivecomputer's code, but has never been tested with a real dive computer. The browser's device picker shows every plugged-in dive computer of the chosen vendor with this transport. On Linux, the user also needs permission to use the device, usually through a udev rule. Without it, the download fails with `connectionFailed`.
- **USB, experimental:** the Atomic Aquatics Cobalt and Cobalt 2. It follows libdivecomputer's code, but has never been tested with a real dive computer. Both look the same to the browser, and `onDiveComputer` tells which one it is. On Linux, the user needs the same permission as for USB HID. On Windows, browsers can only open a USB device that uses the WinUSB driver.

A model with several transports uses Bluetooth if it can, then serial, then USB HID. For example, the Heinrichs Weikamp OSTC 4 uses serial, because its Bluetooth service is not known to this library yet.

**Not available:** models that only have another transport, such as infrared, or whose Bluetooth service is not known to this library yet. [`listModels`](#what-works-in-this-browser) has the complete list of models, and tells for each one whether it is verified and whether a download can be attempted.

If you have one of the untested models, a recording of a download helps to verify it. The [recording guide](docs/recording-guide.md) explains how to make one, and what personal data it contains.

### Serial models

The serial transport follows libdivecomputer's code, but has never been tested with a real dive computer.

- **The device picker shows every serial port** of the computer, because libdivecomputer does not know which cables belong to a model. The diver has to know which one it is.
- **`connectionFailed`** often means that another program is using the port. On Linux, it can also mean that the user may not use serial ports, which usually takes membership of the group `dialout` or `uucp`.
- **The serial settings can only be changed by opening the port again,** which is a limit of Web Serial. A few models need that during a download, such as the Suunto D9 and the Cressi Edy. DTR and RTS are then off for a moment, which can cut the power of the cable, and anything that arrives meanwhile is lost. The library then waits 100 ms, which is an estimate, and ignores what arrives by then, because a cable can send anything while it starts. If a download from such a model fails, this is the first thing to suspect.
- **The Cochran models will probably not work,** except for the Commander TM. They change the speed right after a command, and the answer starts while the port is closed or the library waits.
- **The page must stay visible during the download,** so ask the diver not to switch tabs or minimise the window. Browsers slow down the timers of a hidden page to about one per second, but some models need shorter waits. The answer of the Suunto Vyper, for example, is lost if RTS is not cleared within half a second after the command, and the download then fails with `timeout`.
- **What Web Serial does not have:** 5 or 6 data bits, 1.5 stop bits, mark and space parity, and XON/XOFF flow control. No driver in libdivecomputer uses them.

A [recording](docs/recording-guide.md) of a download helps a lot, also if the download fails.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to build and test the library, and how releases work.

## Licence

The code of this library is under the [MIT License](LICENSE). `libdivecomputer.wasm` contains [libdivecomputer](https://github.com/libdivecomputer/libdivecomputer), which is under the LGPL, version 2.1 or later. Its licence text, with a link to the exact source code, is next to it in the package as `libdivecomputer.LICENSE.txt`.

If you distribute the `.wasm` file with your application, include that text, and keep the file separate and not inlined into JavaScript, so that users can replace it ([ADR 0003](docs/adr/0003-mit-code-with-separate-lgpl-wasm.md)). To use your own build of libdivecomputer, build the `.wasm` file as described in [CONTRIBUTING.md](CONTRIBUTING.md#development) and replace the file with it.
