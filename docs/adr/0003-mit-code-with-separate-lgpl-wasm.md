# MIT for our code, with LGPL libdivecomputer in a separate WebAssembly file

libdivecomputer is LGPL-2.1 and GasPlanner, the main consumer, is MIT. Our own code is MIT, and the compiled libdivecomputer ships as a separate, replaceable `.wasm` file with its licence text and a link to the exact source. It must never be inlined into the JavaScript (for example as base64), even though that would make the package easier to load, because users would lose the ability to replace it.
