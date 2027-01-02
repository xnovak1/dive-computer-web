# Contributing a recording

A recording is a file with everything that your dive computer and the browser sent each other during one download. The tests replay it in place of the dive computer, so your model stays tested without anyone else owning one. With a recording of a download that works, a model counts as verified. A recording of a download that fails is just as welcome, because it shows what went wrong.

## What personal data it contains

Recordings become part of this public repository. Anyone can read them, and nothing can be taken back for good, because copies and the history of the repository remain. A recording contains:

- **The serial number** of your dive computer.
- **Your real dives,** with their dates and times, depths, temperatures, gases and everything else that your dive computer stores about them.
- **Positions of your dives,** if your model records them.
- **Traces of older or deleted dives,** even if you limit the recording to the newest ones. Some models, such as the Shearwater Peregrine, send their whole list of dives first. It shows the date, start and end time and maximum depth of each.
- **The browser's user agent,** which tells your browser, its version and your operating system.

The file is not encrypted, but most of it is in the format of the dive computer, so you cannot easily check what is in it. Please don't change the file either, because the tests would then fail. If you don't want to share something in this list, don't send the recording.

## Making a recording

You need a [browser that supports your model](../README.md#browser-support), such as Chrome on a computer.

1. Build the library as described in [CONTRIBUTING.md](../CONTRIBUTING.md#development), up to `npm run build:wasm`.
2. Run `npm run demo`, and open the address that it shows.
3. Turn on "Record the download", and enter 1 or 2 under "Record only the newest". One or two dives are enough for the tests, and keep the file small and most of your dives out of it.
4. Turn on Bluetooth on your dive computer or connect its cable, then press "Download" next to your model.
5. When the download has ended, compare a dive with what your dive computer shows.
6. Press "Save the recording". It is also there if the download failed or you cancelled it, unless it could not connect at all.

## Sending it

Open an issue with the [recording form](https://github.com/xnovak1/dive-computer-web/issues/new?template=recording.yml), and add the file there. GitHub uploads it as soon as you select it, and not only when you submit the form. The maintainer then adds it to the repository.
