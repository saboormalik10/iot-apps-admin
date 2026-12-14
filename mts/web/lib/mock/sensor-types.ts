import type { SensorType, SensorTypeInput } from '@/lib/api/types';
import { recordAudit } from './api';
import { instrumentsNow } from './insights';
import { INSTRUMENT_CATALOG, MEASURES_OF_KIND } from './seed/sensor-types';
import { getStore, mutate } from './store';

/**
 * The sensor types the Administrator defines (Admin → Sensor types), each with the
 * stations that use it now. A station's sensors are added from its own edit page.
 */

function settle<T>(value: T, ms = 140): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

export async function listSensorTypes(): Promise<SensorType[]> {
  const inUse = instrumentsNow().filter((i) => i.status !== 'decommissioned');
  return settle(
    getStore().sensorTypes.map((t) => {
      const sensors = inUse.filter((i) => i.typeId === t.id);
      return {
        ...t,
        sensorCount: sensors.length,
        stations: [...new Map(sensors.map((i) => [i.locationId, i.locationName]))].map(
          ([id, name]) => ({ id, name }),
        ),
      };
    }),
  );
}

/** Adds a type, or saves changes to one when `id` is given. */
export async function saveSensorType(input: SensorTypeInput): Promise<void> {
  const before = getStore().sensorTypes.find((t) => t.id === input.id);
  mutate((s) => {
    if (before) {
      s.sensorTypes = s.sensorTypes.map((t) => (t.id === before.id ? { ...t, ...input } : t));
    } else {
      s.sensorTypes = [
        ...s.sensorTypes,
        {
          ...input,
          // Never reused, so a removed type's id cannot come back as another type.
          id: `type-${Date.now().toString(36)}`,
          mounting: INSTRUMENT_CATALOG[input.kind].mounting,
        },
      ];
    }
  });
  recordAudit(
    before ? 'Sensor type edited' : 'Sensor type added',
    before && before.name !== input.name
      ? `${before.name} → ${input.name}`
      : `${input.name} — ${MEASURES_OF_KIND[input.kind].label}, ${input.model}`,
    'station',
  );
  return settle(undefined, 180);
}

/** Removes a type no sensor uses. One in use stays: its sensors would have no type. */
export async function removeSensorType(id: string): Promise<void> {
  const type = getStore().sensorTypes.find((t) => t.id === id);
  const used = instrumentsNow().some((i) => i.typeId === id && i.status !== 'decommissioned');
  if (!type || used) return settle(undefined);
  mutate((s) => {
    s.sensorTypes = s.sensorTypes.filter((t) => t.id !== id);
  });
  recordAudit('Sensor type removed', type.name, 'station');
  return settle(undefined, 180);
}
