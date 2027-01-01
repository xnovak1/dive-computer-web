# Compare three bridges behind one interface, ship one

libdivecomputer blocks while it waits for bytes, but browser device APIs are asynchronous. We build three bridges around this (JSPI, Asyncify, and blocking in a web worker) behind one internal interface, because comparing them is a deliverable of the project in its own right. The public package ships only the winner as its default; JSPI is the expected winner, but the measurements decide.

The rule for picking the winner was fixed before measuring. A bridge must first pass every connection durability test and work on GasPlanner's current hosting. Among those left, the best on speed, CPU use and size wins, and a near tie goes to the simpler one.

## What counts as a near tie

This was written down before the first complete benchmark run. Three measurements decide:

- **Speed:** the total time of a download at original timing.
- **CPU use:** the CPU time of the same download, including worker threads.
- **Size:** the `.wasm` file and the JavaScript together, gzipped.

Two bridges nearly tie on a measurement if their typical values differ by 10% or less of the smaller one, or if the ranges that hold the middle half of their runs overlap. The size has no such range, because it is always the same.

A bridge beats another one if it is clearly better on at least one of the three and clearly worse on none. Anything else is a near tie between the two, and the simpler one wins. From the simplest, the order is:

1. **JSPI** needs nothing but a feature of the browser.
2. **Asyncify** also rewrites the code of libdivecomputer, with settings that can break a driver.
3. **Worker** also needs a thread, messages, shared memory and special headers from the hosting.

Page freezes, memory and downloads at full speed are measured and reported, but do not decide.

### How often each download is repeated

A clear difference also has to be a statistically significant one. So the total time, the CPU time and the memory need a 95% confidence interval that reaches at most 4% to either side of the typical value. The intervals of two values that differ by more than 10% then cannot overlap. If one is wider, the benchmarks have to run again with more repeats before anything is decided. The longest page freeze is left out, because it depends on a single moment.

Each bridge downloads 30 times at original timing and 300 times at full speed. A pilot, whose numbers are not used, showed that about 18 are needed at original timing. The number is fixed in advance, because stopping as soon as the results look precise, or different, would favour results that only do so by chance.

### What changed after the first trials

The first version of this rule used the median for everything, and repeated each download until the results were precise. Three things changed after trials with a few downloads, but before the first complete run:

- **The typical value of the CPU time is the mean.** Chromium measures CPU time in steps of 10 ms, but a download at full speed only takes about 50 to 110 ms of it. These errors cancel out in a mean, but not in a median.
- **The number of repeats is fixed,** for the reason above.
- **The order from the simplest bridge on** was added, because the rule did not say which one that is.

The first complete run had 100 repeats at full speed. Everything that decides was precise, but the memory of the Asyncify bridge was not, because it varies between 8 and 16 MB. So its results were discarded, and everything was measured again with 300 repeats. Nothing else in the rule changed.

## Consequences

- The worker bridge blocks with `SharedArrayBuffer` and `Atomics.wait`, so it needs a cross-origin isolated page (COOP and COEP headers). GasPlanner is hosted on GitHub Pages, which cannot set them, so this bridge is measured on our own demo page only.
- Web Bluetooth is not available inside workers, so the main thread has to relay Bluetooth traffic for the worker bridge.
- The package has no fallback bridge. A browser that cannot run the shipped bridge gets a clear error, because a second bridge would more than double the download.
