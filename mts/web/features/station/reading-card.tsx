import type { LiveReading } from '@/lib/api/types';

/**
 * Which tunnel monitoring point a sensor belongs to, from its ID: Lady Game Drive
 * has an up-tunnel and a down-tunnel point. (The per-reading cards this file used
 * to hold were replaced by the station page's panels: station-panels.tsx.)
 */
export function pointLabel(sensorId: string): string | null {
  if (sensorId.includes('-UP-')) return 'Up tunnel';
  if (sensorId.includes('-DN-')) return 'Down tunnel';
  return null;
}

/** The same measurement at the same point: more than one when a station has two of a sensor. */
export function twinsOf(readings: LiveReading[], r: LiveReading): LiveReading[] {
  return readings.filter(
    (x) => x.parameter === r.parameter && pointLabel(x.sensorId) === pointLabel(r.sensorId),
  );
}

/** What tells this reading from the others of its kind: its tunnel, or its sensor's name. */
export function sensorTag(readings: LiveReading[], r: LiveReading): string | null {
  return twinsOf(readings, r).length > 1 ? r.name : (pointLabel(r.sensorId)?.toLowerCase() ?? null);
}

/** "Water level", "Water level — up tunnel", or just "Float switch 2" where the name says it all. */
export function namedLabel(readings: LiveReading[], r: LiveReading, what: string): string {
  const tag = sensorTag(readings, r);
  if (!tag) return what;
  return tag.toLowerCase().includes(what.toLowerCase()) ? tag : `${what} — ${tag}`;
}

/** Every reading, with two of the same sensor next to each other. */
export const grouped = (readings: LiveReading[]) => forCard(readings, readings.length);

/** For the small cards on the map: " up", " down", and " 2" on a second sensor. */
export function shortTag(readings: LiveReading[], r: LiveReading): string {
  const where = r.sensorId.includes('-UP-') ? ' up' : r.sensorId.includes('-DN-') ? ' down' : '';
  const nth = twinsOf(readings, r).indexOf(r) + 1;
  return where + (nth > 1 ? ` ${nth}` : '');
}

/**
 * A card shows four readings. A second sensor of one of those joins straight after
 * its twin, so adding one never pushes another measurement off the card.
 */
export function forCard(readings: LiveReading[], max = 4): LiveReading[] {
  return readings
    .filter((r) => twinsOf(readings, r)[0] === r)
    .slice(0, max)
    .flatMap((r) => twinsOf(readings, r));
}
