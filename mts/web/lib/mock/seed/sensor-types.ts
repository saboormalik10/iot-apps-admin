import type { InstrumentKind, ParameterId, SensorType } from '@/lib/api/types';

/**
 * The sensor types MTS starts with (§4.3, §5). The Administrator keeps the list
 * under Admin → Sensor types and picks from it when adding a sensor to a station
 * (client, 14 Dec 2026).
 *
 * A type's `kind` is what it measures. The portal can only show, chart and alert on
 * measurements it knows, so a new type picks one of these rather than naming its own.
 */
export const INSTRUMENT_CATALOG: Record<
  InstrumentKind,
  { label: string; model: string; parameter: ParameterId; code: string; mounting: string }
> = {
  rain: {
    label: 'Rain gauge',
    model: 'RIMCO 7499 tipping bucket',
    parameter: 'rainfall',
    code: 'RIMCO',
    mounting: 'Mast, 1.5–2 m, clear of splash',
  },
  level: {
    label: 'Radar water level',
    model: 'YGRD-65-D radar (mm above datum)',
    parameter: 'water_level',
    code: 'YGRD',
    mounting: '2.5 m aluminium mast over the channel',
  },
  float: {
    label: 'Float switch',
    model: 'RS PRO RSF80 high-level backup',
    parameter: 'float_switch',
    code: 'RSF80',
    mounting: 'Through-wall, beside the radar',
  },
  gmx: {
    label: 'Temperature / RH / pressure',
    model: 'Gill GMX300',
    parameter: 'temperature',
    code: 'GMX',
    mounting: '1.5–2 m above rail, shaded',
  },
  wind: {
    label: 'Anemometer',
    model: 'Gill WindSonic 75 (10 m)',
    parameter: 'wind_mean',
    code: 'WS',
    mounting: '10 m on the VM5F mast',
  },
};

/** What each kind measures, in words and units. */
export const MEASURES_OF_KIND: Record<InstrumentKind, { label: string; units: string }> = {
  rain: { label: 'Rainfall', units: 'mm' },
  level: { label: 'Water level', units: 'mm above datum' },
  float: { label: 'High water (wet / dry)', units: 'WET / DRY' },
  gmx: { label: 'Temperature, humidity and pressure', units: '°C · %RH · hPa' },
  wind: { label: 'Wind speed, gust and direction', units: 'km/h · °' },
};

/** The readings one instrument of each kind reports. */
export const PARAMETERS_OF_KIND: Record<InstrumentKind, ParameterId[]> = {
  rain: ['rainfall'],
  level: ['water_level'],
  float: ['float_switch'],
  gmx: ['temperature', 'humidity', 'pressure'],
  wind: ['wind_mean', 'wind_gust', 'wind_dir'],
};

export function kindOf(p: ParameterId): InstrumentKind | undefined {
  return (Object.keys(PARAMETERS_OF_KIND) as InstrumentKind[]).find((k) =>
    PARAMETERS_OF_KIND[k].includes(p),
  );
}

/** A seeded sensor is named after its type; Lady Game Drive has one of each in either tunnel. */
export function seededSensorName(kind: InstrumentKind, sensorId: string): string {
  const where = sensorId.includes('-UP-')
    ? ' — up tunnel'
    : sensorId.includes('-DN-')
      ? ' — down tunnel'
      : '';
  return INSTRUMENT_CATALOG[kind].label + where;
}

/** The seeded types' ids are their kinds, so every seeded sensor already has its type. */
export const SENSOR_TYPES: SensorType[] = (Object.keys(INSTRUMENT_CATALOG) as InstrumentKind[]).map(
  (kind) => {
    const { label, model, code, mounting } = INSTRUMENT_CATALOG[kind];
    return { id: kind, name: label, kind, model, code, mounting };
  },
);
