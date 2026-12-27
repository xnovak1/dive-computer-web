/*
 * Stands in for the config.h that libdivecomputer's configure script generates.
 * It holds only the macros the sources test for and that are true under
 * Emscripten. The native transports (libusb, HIDAPI, BlueZ, IrDA) stay
 * undefined, because the browser provides the transports.
 */
#define ENABLE_LOGGING 1

#define HAVE_CLOCK_GETTIME 1
#define HAVE_GMTIME_R 1
#define HAVE_LOCALTIME_R 1
#define HAVE_PTHREAD_H 1
#define HAVE_STRERROR_R 1
#define HAVE_STRUCT_TM_TM_GMTOFF 1
#define HAVE_TIMEGM 1

/*
 * Some dive computers record the time in UTC, and libdivecomputer converts it to
 * the time zone of the computer it runs on. That is the wrong one for a dive
 * logged abroad, so those times stay in UTC (ADR 0006).
 */
#define localtime_r gmtime_r
