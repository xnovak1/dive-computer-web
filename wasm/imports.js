// Forwards the functions that the C files in this folder import to the `imports`
// object that is passed to the module. Its types are DownloadImports and
// ParserImports in src/wasm/libdivecomputer.d.ts.
//
// The WebAssembly code waits for the promise that an `__async: "auto"` function
// returns, with JSPI as well as with Asyncify. The build for the worker bridge
// ignores that setting, because its functions only return when they are done.
addToLibrary({
  dcw_configure__async: "auto",
  dcw_configure: (baudRate, dataBits, parity, stopBits, flowControl) =>
    Module["imports"].configure(
      baudRate,
      dataBits,
      parity,
      stopBits,
      flowControl,
    ),
  dcw_set_break__async: "auto",
  dcw_set_break: (value) => Module["imports"].setBreak(value),
  dcw_set_dtr__async: "auto",
  dcw_set_dtr: (value) => Module["imports"].setDtr(value),
  dcw_set_rts__async: "auto",
  dcw_set_rts: (value) => Module["imports"].setRts(value),
  dcw_poll__async: "auto",
  dcw_poll: (timeout) => Module["imports"].poll(timeout),
  dcw_set_timeout: (timeout) => Module["imports"].setTimeout(timeout),
  dcw_read__async: "auto",
  dcw_read: (data, size, actualOut) =>
    Module["imports"].read(data, size, actualOut),
  dcw_write__async: "auto",
  dcw_write: (data, size) => Module["imports"].write(data, size),
  dcw_control_write__async: "auto",
  dcw_control_write: (request, size) =>
    Module["imports"].controlWrite(request, size),
  dcw_sleep__async: "auto",
  dcw_sleep: (milliseconds) => Module["imports"].sleep(milliseconds),
  dcw_purge__async: "auto",
  dcw_purge: (direction) => Module["imports"].purge(direction),
  dcw_on_dive: (data, size, id, idSize) =>
    Module["imports"].onDive(data, size, id, idSize),
  dcw_on_progress: (fraction) => Module["imports"].onProgress(fraction),
  dcw_find_dive_to_stop_at: (model, firmware, serial, idOut, maxIdSize) =>
    Module["imports"].findDiveToStopAt(
      model,
      firmware,
      serial,
      idOut,
      maxIdSize,
    ),
  dcw_is_cancelled: () => Module["imports"].isCancelled(),
  dcw_on_start_time: (year, month, day, hour, minute, second, timezone) =>
    Module["imports"].onStartTime(
      { year, month, day, hour, minute, second },
      timezone,
    ),
  dcw_on_value: (type, value) => Module["imports"].onValue(type, value),
  dcw_on_gas: (oxygen, helium, usage) =>
    Module["imports"].onGas(oxygen, helium, usage),
  dcw_on_tank: (
    gas,
    volume,
    workingPressure,
    startPressure,
    endPressure,
    usage,
  ) =>
    Module["imports"].onTank(
      gas,
      volume,
      workingPressure,
      startPressure,
      endPressure,
      usage,
    ),
  dcw_on_sample: (type, value, tank) =>
    Module["imports"].onSample(type, value, tank),
});
