/*
 * Connects libdivecomputer's custom I/O stream to a transport in JavaScript and
 * passes out the dives. The functions declared here without a body are
 * implemented by the bridge, through wasm/imports.js.
 */
#include <emscripten/emscripten.h>

#include <libdivecomputer/custom.h>
#include <libdivecomputer/descriptor.h>
#include <libdivecomputer/device.h>
#include <libdivecomputer/usb.h>

#include "revision.h"

/* The longest id of a dive in libdivecomputer, which is FPMAXSIZE in oceanic_common.h. */
#define MAX_ID_SIZE 512

dc_status_t dcw_configure (unsigned int baudrate, unsigned int databits, dc_parity_t parity, dc_stopbits_t stopbits, dc_flowcontrol_t flowcontrol);
dc_status_t dcw_set_break (unsigned int value);
dc_status_t dcw_set_dtr (unsigned int value);
dc_status_t dcw_set_rts (unsigned int value);
dc_status_t dcw_poll (int timeout);
dc_status_t dcw_set_timeout (int timeout);
dc_status_t dcw_read (void *data, size_t size, size_t *actual);
dc_status_t dcw_write (const void *data, size_t size);
/* Takes the setup packet, which dc_usb_control_t mirrors, and the data after it. */
dc_status_t dcw_control_write (const void *request, size_t size);
dc_status_t dcw_sleep (unsigned int milliseconds);
dc_status_t dcw_purge (dc_direction_t direction);
void dcw_on_dive (const unsigned char *data, unsigned int size, const unsigned char *id, unsigned int id_size);
void dcw_on_progress (double fraction);
/* Writes the id of the dive to stop at, and returns its size, or 0 to download every dive. */
unsigned int dcw_find_dive_to_stop_at (unsigned int model, unsigned int firmware, unsigned int serial, unsigned char *id, unsigned int max_size);
int dcw_is_cancelled (void);

static dc_status_t
stream_set_timeout (void *userdata, int timeout)
{
	return dcw_set_timeout (timeout);
}

static dc_status_t
stream_configure (void *userdata, unsigned int baudrate, unsigned int databits, dc_parity_t parity, dc_stopbits_t stopbits, dc_flowcontrol_t flowcontrol)
{
	return dcw_configure (baudrate, databits, parity, stopbits, flowcontrol);
}

static dc_status_t
stream_set_break (void *userdata, unsigned int value)
{
	return dcw_set_break (value);
}

static dc_status_t
stream_set_dtr (void *userdata, unsigned int value)
{
	return dcw_set_dtr (value);
}

static dc_status_t
stream_set_rts (void *userdata, unsigned int value)
{
	return dcw_set_rts (value);
}

/* No driver uses this. */
static dc_status_t
stream_get_lines (void *userdata, unsigned int *value)
{
	return DC_STATUS_UNSUPPORTED;
}

static dc_status_t
stream_poll (void *userdata, int timeout)
{
	return dcw_poll (timeout);
}

/*
 * Some drivers read more at once if more has arrived. They also work without it, and a
 * replay could not repeat a download that depends on when the bytes arrived.
 */
static dc_status_t
stream_get_available (void *userdata, size_t *value)
{
	return DC_STATUS_UNSUPPORTED;
}

/*
 * libdivecomputer checks for a cancel before it sends a message, but not before
 * it waits for the reply. The reads that end the session go on after a cancel.
 */
static dc_status_t
stream_read (void *userdata, void *data, size_t size, size_t *actual)
{
	const int *closing = userdata;
	if (!*closing && dcw_is_cancelled ())
		return DC_STATUS_CANCELLED;
	return dcw_read (data, size, actual);
}

static dc_status_t
stream_write (void *userdata, const void *data, size_t size, size_t *actual)
{
	dc_status_t status = dcw_write (data, size);
	*actual = status == DC_STATUS_SUCCESS ? size : 0;
	return status;
}

static dc_status_t
stream_ioctl (void *userdata, unsigned int request, void *data, size_t size)
{
	const dc_usb_control_t *control = data;

	/* No driver uses any other request over the transports of this library. */
	if (request != DC_IOCTL_USB_CONTROL_WRITE)
		return DC_STATUS_UNSUPPORTED;
	if (size < sizeof (*control) || control->wLength > size - sizeof (*control))
		return DC_STATUS_INVALIDARGS;
	return dcw_control_write (control, sizeof (*control) + control->wLength);
}

static dc_status_t
stream_purge (void *userdata, dc_direction_t direction)
{
	return dcw_purge (direction);
}

static dc_status_t
stream_sleep (void *userdata, unsigned int milliseconds)
{
	return dcw_sleep (milliseconds);
}

/*
 * libdivecomputer ignores calls to missing callbacks and reports success. That suits
 * flushing, because a write only returns once everything has been sent. Calls that
 * return data are refused instead, so that no driver works with garbage.
 */
static const dc_custom_cbs_t stream_callbacks = {
	.set_timeout = stream_set_timeout,
	.set_break = stream_set_break,
	.set_dtr = stream_set_dtr,
	.set_rts = stream_set_rts,
	.get_lines = stream_get_lines,
	.get_available = stream_get_available,
	.configure = stream_configure,
	.poll = stream_poll,
	.read = stream_read,
	.write = stream_write,
	.ioctl = stream_ioctl,
	.purge = stream_purge,
	.sleep = stream_sleep,
};

static int
on_dive (const unsigned char *data, unsigned int size, const unsigned char *fingerprint, unsigned int fsize, void *userdata)
{
	dcw_on_dive (data, size, fingerprint, fsize);
	return !dcw_is_cancelled ();
}

static void
on_event (dc_device_t *device, dc_event_type_t event, const void *data, void *userdata)
{
	if (event == DC_EVENT_PROGRESS) {
		const dc_event_progress_t *progress = data;
		dcw_on_progress ((double) progress->current / progress->maximum);
	} else if (event == DC_EVENT_DEVINFO) {
		const dc_event_devinfo_t *info = data;
		unsigned char id[MAX_ID_SIZE];
		unsigned int size = dcw_find_dive_to_stop_at (info->model, info->firmware, info->serial, id, sizeof (id));
		/* Only known now, because the id must be from the same dive computer. A
		 * driver that refuses it, or that has already looked for it, downloads
		 * every dive. */
		if (size > 0)
			dc_device_set_fingerprint (device, id, size);
	}
}

static int
is_cancelled (void *userdata)
{
	return dcw_is_cancelled ();
}

/* The commit libdivecomputer was built from. dc_version leaves it out for releases. */
EMSCRIPTEN_KEEPALIVE const char *
dcw_libdivecomputer_commit (void)
{
	return DC_VERSION_REVISION;
}

/* Downloads the dives, newest first. This never changes the dive computer (ADR 0005). */
EMSCRIPTEN_KEEPALIVE dc_status_t
dcw_download (dc_descriptor_t *descriptor, dc_transport_t transport)
{
	int closing = 0;
	dc_iostream_t *iostream = NULL;
	dc_status_t status = dc_custom_open (&iostream, NULL, transport, &stream_callbacks, &closing);
	if (status != DC_STATUS_SUCCESS)
		return status;

	dc_device_t *device = NULL;
	status = dc_device_open (&device, NULL, descriptor, iostream);
	if (status == DC_STATUS_SUCCESS) {
		dc_device_set_cancel (device, is_cancelled, NULL);
		dc_device_set_events (device, DC_EVENT_PROGRESS | DC_EVENT_DEVINFO, on_event, NULL);
		status = dc_device_foreach (device, on_dive, NULL);
		/* Ends the session, also after an error: without it the Peregrine keeps
		 * waiting and cannot be connected again. Every dive has been handled by
		 * now, so a failure here does not matter. */
		closing = 1;
		dc_device_close (device);
	}

	dc_iostream_close (iostream);
	return status;
}
