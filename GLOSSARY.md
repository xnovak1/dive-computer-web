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

### Communication

**Transport**:
A way of exchanging bytes with a **Dive computer**: Bluetooth Low Energy, serial, USB HID or USB.
_Avoid_: Connection, protocol, channel

**Recording**:
The complete, timed history of one real exchange over a **Transport**, including timeouts and disconnects.
_Avoid_: Log, trace, dump, fixture

**Replay**:
Running a download against a **Recording** in place of a real **Dive computer**.
_Avoid_: Simulation, emulation, mock

### Dives

**Dive**:
One dive as recorded by a **Dive computer**, available both as **Raw dive data** and in parsed form.
_Avoid_: Log, session

**Raw dive data**:
The original bytes of one **Dive**, exactly as the **Dive computer** delivered them.
_Avoid_: Binary, blob
