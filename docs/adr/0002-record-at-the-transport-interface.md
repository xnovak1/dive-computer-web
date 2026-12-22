# Record and replay at the transport interface

Recordings capture reads, writes, timeouts and disconnects at the library's own transport interface, not at the browser API or inside libdivecomputer. One recording from a real dive computer can then test every async approach in CI without hardware.

## Consequences

The code that talks to Web Bluetooth, Web Serial, WebHID and WebUSB sits below this interface, so replays do not cover it. It needs manual checks against real hardware.
