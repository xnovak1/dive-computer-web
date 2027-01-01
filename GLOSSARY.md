# Dive Computer Web

A browser library that connects to physical dive computers and downloads the dives stored on them.

## Language

### Devices

**Dive computer**:
A physical device worn by a diver that records **Dives**.
_Avoid_: Device (ambiguous with USB or Bluetooth devices), watch

**Model**:
A specific vendor and product of **Dive computer**, such as the Shearwater Peregrine.
_Avoid_: Descriptor, type

**Verified model**:
A **Model** for which a **Recording** from real hardware exists and replays successfully.
_Avoid_: Supported model

**Untested model**:
A **Model** the library can attempt to download from, but for which no **Recording** exists.
_Avoid_: Unsupported model

**Obstacle**:
Why no **Download** from a **Model** can work in the current browser: either the browser or this library cannot connect to it.
_Avoid_: Problem, limitation

### Communication

**Transport**:
A way of exchanging bytes with a **Dive computer**: Bluetooth Low Energy, serial, USB HID or USB.
_Avoid_: Connection, protocol, channel

**Experimental transport**:
A **Transport** that the library offers, but that has never been tested with a real **Dive computer**.
_Avoid_: Beta transport, untested transport

**Recording**:
The complete, timed history of one real exchange over a **Transport**, including timeouts and disconnects.
_Avoid_: Log, trace, dump, fixture

**Replay**:
Running a **Download** against a **Recording** in place of a real **Dive computer**.
_Avoid_: Simulation, emulation, mock

**Fault**:
Something that disturbs a **Download**, such as a lost connection, a hidden tab or a cancel, caused on purpose in a **Replay** to see how a **Bridge** copes.
_Avoid_: Failure (what a **Download** can end with), error

**Benchmark**:
Measuring what a **Download** costs with each **Bridge**, such as its time and memory, in **Replays** of the same **Recording**.
_Avoid_: Performance test, profiling

**Near tie**:
A difference between two **Bridges** that is too small to decide which one is better, as defined in ADR 0001.
_Avoid_: Draw, equal

**Bridge**:
A way of letting libdivecomputer, which waits for bytes, work with a browser **Transport**, which cannot wait. There are three: the JSPI bridge, the Asyncify bridge and the worker bridge.
_Avoid_: Approach, strategy, backend

### Dives

**Logbook**:
All **Dives** currently stored on one **Dive computer**.
_Avoid_: Dive log, history

**Dive**:
One dive as recorded by a **Dive computer**, available both as **Raw dive data** and in parsed form.
_Avoid_: Log, session

**Raw dive data**:
The original bytes of one **Dive**, exactly as the **Dive computer** delivered them.
_Avoid_: Binary, blob

**Parsed dive**:
The values of one **Dive**, such as depths and gases, read from its **Raw dive data**.
_Avoid_: Decoded dive, dive details

**Gas**:
A breathing gas mix set up on the **Dive computer**, given by its fractions of oxygen and helium.
_Avoid_: Gasmix

**Tank**:
A container of **Gas** that the diver carried, with its size and pressures as far as they were recorded.
_Avoid_: Cylinder, bottle

**Dive mode**:
How the **Dive computer** was set to be used: freediving, as a gauge, or with open circuit, closed circuit or semi-closed circuit breathing.
_Avoid_: Dive type

**Sample**:
What the **Dive computer** measured at one moment of a **Dive**.
_Avoid_: Data point, waypoint

### Downloading

**Download**:
Fetching **Dives** from a **Logbook**, newest first, until the **Download marker** or the end of the **Logbook** is reached.
_Avoid_: Sync, import

**Complete download**:
A **Download** that reached its **Download marker** or the end of the **Logbook** without being cancelled or interrupted.
_Avoid_: Successful download, finished download

**Download marker**:
Identifies the newest **Dive** of the last **Complete download** from one **Dive computer**, so that the next **Download** knows where to stop.
_Avoid_: Fingerprint, cursor, last dive
