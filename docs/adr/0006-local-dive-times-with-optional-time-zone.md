# Return dive times as local time with an optional time zone

Many dive computers, including the Shearwater Peregrine, store only local time and no time zone. The library therefore returns the date and time fields with an optional time zone instead of a JavaScript `Date`, which would silently assume the time zone of the computer running the browser and show the wrong time for dives logged abroad.

## Consequences

- A few models record the time in UTC and not the local time. libdivecomputer would convert it to the time zone of the computer running the browser, so our build keeps it in UTC and the library returns it with a time zone offset of zero.
- Some old models only count the time since they were switched on. The raw dive data alone does not say when such a dive was, so its start time is absent.
