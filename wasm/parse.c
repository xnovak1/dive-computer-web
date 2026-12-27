/*
 * Parses raw dive data and passes out the values. The functions declared here
 * without a body are implemented by src/parse.ts, through wasm/imports.js.
 */
#include <emscripten/emscripten.h>

#include <libdivecomputer/descriptor.h>
#include <libdivecomputer/parser.h>

void dcw_on_start_time (int year, int month, int day, int hour, int minute, int second, int timezone);
void dcw_on_value (dc_field_type_t type, double value);
void dcw_on_gas (double oxygen, double helium, dc_usage_t usage);
void dcw_on_tank (unsigned int gasmix, double volume, double workpressure, double beginpressure, double endpressure, dc_usage_t usage);
void dcw_on_sample (dc_sample_type_t type, double value, unsigned int tank);

/* Leaves the value alone if the dive computer did not record it. */
static dc_status_t
get_field (dc_parser_t *parser, dc_field_type_t type, unsigned int index, void *value)
{
	dc_status_t status = dc_parser_get_field (parser, type, index, value);
	return status == DC_STATUS_UNSUPPORTED ? DC_STATUS_SUCCESS : status;
}

static dc_status_t
parse_start_time (dc_parser_t *parser)
{
	/* Only the parsers of dive computers without a calendar accept a clock.
	 * Those count the time since they were switched on, so the raw dive data
	 * alone does not say when the dive was. */
	if (dc_parser_set_clock (parser, 0, 0) != DC_STATUS_UNSUPPORTED)
		return DC_STATUS_SUCCESS;

	dc_datetime_t time = {0};
	dc_status_t status = dc_parser_get_datetime (parser, &time);
	if (status == DC_STATUS_UNSUPPORTED)
		return DC_STATUS_SUCCESS;
	if (status == DC_STATUS_SUCCESS)
		dcw_on_start_time (time.year, time.month, time.day, time.hour, time.minute, time.second, time.timezone);
	return status;
}

/* Passes out the fields that are a single number. */
static dc_status_t
parse_values (dc_parser_t *parser)
{
	static const dc_field_type_t types[] = {
		DC_FIELD_DIVETIME,
		DC_FIELD_MAXDEPTH,
		DC_FIELD_AVGDEPTH,
		DC_FIELD_TEMPERATURE_SURFACE,
		DC_FIELD_TEMPERATURE_MINIMUM,
		DC_FIELD_TEMPERATURE_MAXIMUM,
		DC_FIELD_DIVEMODE,
	};
	for (size_t i = 0; i < sizeof (types) / sizeof (types[0]); ++i) {
		union {
			unsigned int seconds;
			double number;
			dc_divemode_t mode;
		} value = {0};
		dc_status_t status = dc_parser_get_field (parser, types[i], 0, &value);
		if (status == DC_STATUS_UNSUPPORTED)
			continue;
		if (status != DC_STATUS_SUCCESS)
			return status;
		if (types[i] == DC_FIELD_DIVETIME)
			dcw_on_value (types[i], value.seconds);
		else if (types[i] == DC_FIELD_DIVEMODE)
			dcw_on_value (types[i], value.mode);
		else
			dcw_on_value (types[i], value.number);
	}
	return DC_STATUS_SUCCESS;
}

/* Passes out every gas and tank, also an empty one, because tanks and samples
 * refer to them by index. */
static dc_status_t
parse_gases_and_tanks (dc_parser_t *parser)
{
	unsigned int count = 0;
	dc_status_t status = get_field (parser, DC_FIELD_GASMIX_COUNT, 0, &count);
	for (unsigned int i = 0; i < count && status == DC_STATUS_SUCCESS; ++i) {
		dc_gasmix_t gas = {0};
		status = get_field (parser, DC_FIELD_GASMIX, i, &gas);
		if (status == DC_STATUS_SUCCESS)
			dcw_on_gas (gas.oxygen, gas.helium, gas.usage);
	}
	if (status != DC_STATUS_SUCCESS)
		return status;

	count = 0;
	status = get_field (parser, DC_FIELD_TANK_COUNT, 0, &count);
	for (unsigned int i = 0; i < count && status == DC_STATUS_SUCCESS; ++i) {
		dc_tank_t tank = {.gasmix = DC_GASMIX_UNKNOWN};
		status = get_field (parser, DC_FIELD_TANK, i, &tank);
		if (status == DC_STATUS_SUCCESS)
			dcw_on_tank (tank.gasmix, tank.volume, tank.workpressure, tank.beginpressure, tank.endpressure, tank.usage);
	}
	return status;
}

static void
on_sample (dc_sample_type_t type, const dc_sample_value_t *value, void *userdata)
{
	switch (type) {
	case DC_SAMPLE_TIME:
		dcw_on_sample (type, value->time, 0);
		break;
	case DC_SAMPLE_DEPTH:
		dcw_on_sample (type, value->depth, 0);
		break;
	case DC_SAMPLE_TEMPERATURE:
		dcw_on_sample (type, value->temperature, 0);
		break;
	case DC_SAMPLE_PRESSURE:
		dcw_on_sample (type, value->pressure.value, value->pressure.tank);
		break;
	case DC_SAMPLE_GASMIX:
		dcw_on_sample (type, value->gasmix, 0);
		break;
	default:
		break;
	}
}

static dc_status_t
parse_samples (dc_parser_t *parser)
{
	dc_status_t status = dc_parser_samples_foreach (parser, on_sample, NULL);
	return status == DC_STATUS_UNSUPPORTED ? DC_STATUS_SUCCESS : status;
}

/* Passes out what the dive computer recorded. This does not need the dive computer. */
EMSCRIPTEN_KEEPALIVE dc_status_t
dcw_parse (dc_descriptor_t *descriptor, const unsigned char *data, size_t size)
{
	dc_parser_t *parser = NULL;
	dc_status_t status = dc_parser_new2 (&parser, NULL, descriptor, data, size);
	if (status != DC_STATUS_SUCCESS)
		return status;

	status = parse_start_time (parser);
	if (status == DC_STATUS_SUCCESS)
		status = parse_values (parser);
	if (status == DC_STATUS_SUCCESS)
		status = parse_gases_and_tanks (parser);
	if (status == DC_STATUS_SUCCESS)
		status = parse_samples (parser);

	dc_parser_destroy (parser);
	return status;
}
