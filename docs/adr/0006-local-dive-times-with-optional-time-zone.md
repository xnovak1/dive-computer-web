# Return dive times as local time with an optional time zone

Many dive computers, including the Shearwater Peregrine, store only local time and no time zone. The library therefore returns the date and time fields with an optional time zone instead of a JavaScript `Date`, which would silently assume the time zone of the computer running the browser and show the wrong time for dives logged abroad.
