# Compare three async approaches behind one interface, ship one

libdivecomputer blocks while it waits for bytes, but browser device APIs are asynchronous. We build all three known ways around this (JSPI, Asyncify, and blocking in a web worker) behind one internal interface, because comparing them is a deliverable of the project in its own right. The public package ships only the winner as its default; JSPI is the expected winner, but the measurements decide.

## Consequences

- The web worker approach blocks with `SharedArrayBuffer` and `Atomics.wait`, so it needs a cross-origin isolated page (COOP and COEP headers). GasPlanner is hosted on GitHub Pages, which cannot set them, so this approach is measured on our own demo page only.
- Web Bluetooth is not available inside workers, so the main thread has to relay Bluetooth traffic for the web worker approach.
