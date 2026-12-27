/** What a test wants to find in the raw dive data. All times are in seconds. */
export interface ShearwaterDive {
  /** Shearwater's number for the model. The default is the Peregrine. */
  model?: number;
  /** Local time, counted from 1970 as if it were UTC. */
  startTime: number;
  duration: number;
  /** In tenths of the depth unit. */
  maxDepth: number;
  imperial?: boolean;
  /** Shearwater's number for the dive mode. The default is recreational. */
  mode?: number;
  /** Percentages of oxygen and helium. The first five are for open circuit. */
  gases: [oxygen: number, helium: number][];
  samples: ShearwaterSample[];
  /** Only stored by models that know the time zone. */
  timeZone?: { offsetMinutes: number; daylightSaving: boolean };
}

export interface ShearwaterSample {
  /** In tenths of the depth unit. */
  depth: number;
  temperature: number;
  gas: [oxygen: number, helium: number];
  /** Breathing from the loop of a rebreather. */
  closedCircuit?: boolean;
  /** The pressure of up to two tanks, in steps of 2 psi. */
  pressures?: number[];
}

const RECORD_SIZE = 32;
const LOG_VERSION = 14;
const OPEN_CIRCUIT = 0x10;
const NO_TRANSMITTER = 0xffff;

/**
 * Raw dive data in the Petrel Native Format, which the Peregrine uses too. The
 * layout follows libdivecomputer's Shearwater parser. There is one sample every
 * ten seconds.
 */
export function createShearwaterDive(dive: ShearwaterDive): Uint8Array {
  const { model = 9, mode = 6, gases, samples, timeZone } = dive;
  const records: Uint8Array[] = [];
  function add(type: number, fill?: (record: DataView) => void) {
    const record = new Uint8Array(RECORD_SIZE);
    record[0] = type;
    fill?.(new DataView(record.buffer));
    records.push(record);
  }

  add(0x10, (record) => {
    record.setUint8(8, dive.imperial ? 1 : 0);
    record.setUint32(12, dive.startTime);
    gases.forEach(([oxygen], index) => record.setUint8(20 + index, oxygen));
    gases
      .slice(0, 2)
      .forEach(([, helium], index) => record.setUint8(30 + index, helium));
  });
  add(0x11, (record) => {
    gases
      .slice(2)
      .forEach(([, helium], index) => record.setUint8(1 + index, helium));
    record.setUint16(16, 1013);
  });
  add(0x12, (record) => record.setUint8(17, model));
  add(0x13, (record) => record.setUint16(3, 1025));
  add(0x14, (record) => {
    record.setUint8(1, mode);
    record.setUint8(16, LOG_VERSION);
    const enabled = gases.map(([oxygen], i) => (oxygen > 0 ? 1 << i : 0));
    record.setUint16(
      17,
      enabled.reduce((all, bit) => all | bit, 0),
    );
  });
  add(0x15, (record) => {
    record.setUint16(23, 10_000);
    record.setInt32(26, timeZone?.offsetMinutes ?? 0);
    record.setUint8(30, timeZone?.daylightSaving ? 1 : 0);
  });

  for (const sample of samples) {
    add(0x01, (record) => {
      record.setUint16(1, sample.depth);
      record.setUint8(8, sample.gas[0]);
      record.setUint8(9, sample.gas[1]);
      record.setUint8(12, sample.closedCircuit ? 0 : OPEN_CIRCUIT);
      record.setInt8(14, sample.temperature);
      record.setUint16(28, sample.pressures?.[0] ?? NO_TRANSMITTER);
      record.setUint16(20, sample.pressures?.[1] ?? NO_TRANSMITTER);
      record.setUint8(22, 0xff);
    });
  }

  add(0x20, (record) => {
    // The duration has only three bytes, so the maximum depth overwrites the first.
    record.setUint32(5, dive.duration);
    record.setUint16(4, dive.maxDepth);
  });
  for (const type of [0x21, 0x22, 0x23, 0x24, 0x25]) add(type);
  add(0xff, (record) => {
    record.setUint8(1, 0xfd);
    record.setUint8(13, model);
  });

  const data = new Uint8Array(records.length * RECORD_SIZE);
  records.forEach((record, index) => data.set(record, index * RECORD_SIZE));
  return data;
}

/** A short dive to 18.3 m on 26 August 2026 at 10:15:30 local time. */
export const PEREGRINE_DIVE = createShearwaterDive({
  startTime: Date.UTC(2026, 7, 26, 10, 15, 30) / 1000,
  duration: 40,
  maxDepth: 183,
  gases: [[32, 0]],
  samples: [
    { depth: 0, temperature: 21, gas: [32, 0] },
    { depth: 96, temperature: 19, gas: [32, 0] },
    { depth: 183, temperature: 18, gas: [32, 0] },
    { depth: 51, temperature: 20, gas: [32, 0] },
  ],
});
