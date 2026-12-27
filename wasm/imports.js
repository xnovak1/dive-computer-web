// Forwards the functions that wasm/download.c imports to the `imports` object
// that the bridge passes to the module. Its type is LibdivecomputerImports in
// src/wasm/libdivecomputer.d.ts.
addToLibrary({
  dcw_set_timeout: (timeout) => Module["imports"].setTimeout(timeout),
  dcw_read__async: true,
  dcw_read: (data, size, actualOut) =>
    Module["imports"].read(data, size, actualOut),
  dcw_write__async: true,
  dcw_write: (data, size) => Module["imports"].write(data, size),
  dcw_sleep__async: true,
  dcw_sleep: (milliseconds) => Module["imports"].sleep(milliseconds),
  dcw_purge: (direction) => Module["imports"].purge(direction),
  dcw_on_dive: (data, size, id, idSize) =>
    Module["imports"].onDive(data, size, id, idSize),
  dcw_is_cancelled: () => Module["imports"].isCancelled(),
});
