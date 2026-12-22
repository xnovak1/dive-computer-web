# Give the app a download marker only after a complete download

libdivecomputer downloads dives newest first and stops at the last known dive. If an app remembered the newest dive after an interrupted download, every older dive that had not arrived yet would be skipped for good. So the library delivers each dive as it arrives, but hands over the download marker only when the download is complete.

## Consequences

Retrying an interrupted download fetches some dives a second time, so apps must expect to receive a dive they already have.
