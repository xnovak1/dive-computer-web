# Never change anything on the dive computer

libdivecomputer can also write to some dive computers, for example to set the clock. The library deliberately does not expose any operation that changes settings or data on the device: a diver's safety can depend on it, and we can only test on one model.
