# Compare three bridges behind one interface, ship one

libdivecomputer blocks while it waits for bytes, but browser device APIs are asynchronous. We build three bridges around this (JSPI, Asyncify, and blocking in a web worker) behind one internal interface, because comparing them is a deliverable of the project in its own right. The public package ships only the winner as its default; JSPI is the expected winner, but the measurements decide.

The rule for picking the winner was fixed before measuring. A bridge must first pass every connection durability test and work on GasPlanner's current hosting. Among those left, the best on speed, CPU use and size wins, and a near tie goes to the simpler one.

## Consequences

- The worker bridge blocks with `SharedArrayBuffer` and `Atomics.wait`, so it needs a cross-origin isolated page (COOP and COEP headers). GasPlanner is hosted on GitHub Pages, which cannot set them, so this bridge is measured on our own demo page only.
- Web Bluetooth is not available inside workers, so the main thread has to relay Bluetooth traffic for the worker bridge.
- The package has no fallback bridge. A browser that cannot run the shipped bridge gets a clear error, because a second bridge would more than double the download.
