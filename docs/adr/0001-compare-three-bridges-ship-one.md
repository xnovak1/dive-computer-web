# Compare three bridges behind one interface, ship one

libdivecomputer blocks while it waits for bytes, but browser device APIs are asynchronous. We build three bridges around this (JSPI, Asyncify, and blocking in a web worker) behind one internal interface, because comparing them is a deliverable of the project in its own right. The public package ships only the winner as its default; JSPI is the expected winner, but the measurements decide.

The rule for picking the winner was fixed before measuring. A bridge must first pass every connection durability test and work on GasPlanner's current hosting. Among those left, the best on speed, CPU use and size wins, and a near tie goes to the simpler one.

## What counts as a near tie

This was written down before the first complete benchmark run. Three measurements decide:

- **Speed:** the total time of a download at original timing.
- **CPU use:** the CPU time of the same download, including worker threads.
- **Size:** the `.wasm` file and the JavaScript together, gzipped.

Two bridges nearly tie on a measurement if their typical values differ by 10% or less of the smaller one, or if the ranges that hold the middle half of their runs overlap. The size has no such range, because it is always the same.

The typical value is the median, but the mean for the CPU time. This is the only change since a trial with a single download per bridge and speed, and was made before the first complete run. The trial showed that Chromium measures CPU time in steps of 10 ms, while a download at full speed only needs about 50 to 110 ms. These errors cancel out in a mean, but not in a median.

Every download is repeated at least 30 times per bridge, and then until the 95% confidence interval of the typical value reaches at most 4% to either side of it, or after 100 times. This goes for the total time, the CPU time and the memory, but not for the longest page freeze, which depends on a single moment. The intervals of two typical values that differ by more than 10% then cannot overlap, so a clear difference is also a statistically significant one. A value that is still not precise after 100 times is marked as such, and does not decide. When to stop only depends on how precise the values are, never on whether the bridges differ, because stopping at the first significant difference would find one where there is none.

A bridge beats another one if it is clearly better on at least one of the three and clearly worse on none. Anything else is a near tie between the two, and the simpler one wins. Page freezes, memory and downloads at full speed are measured and reported, but do not decide.

## Consequences

- The worker bridge blocks with `SharedArrayBuffer` and `Atomics.wait`, so it needs a cross-origin isolated page (COOP and COEP headers). GasPlanner is hosted on GitHub Pages, which cannot set them, so this bridge is measured on our own demo page only.
- Web Bluetooth is not available inside workers, so the main thread has to relay Bluetooth traffic for the worker bridge.
- The package has no fallback bridge. A browser that cannot run the shipped bridge gets a clear error, because a second bridge would more than double the download.
