import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import type { ParameterId } from '@/lib/api/types';
import { stationRecordsNow } from '@/lib/mock/orgs';
import { STATIONS } from '@/lib/mock/seed/stations';
import { withStore } from '@/lib/mock/store';
import { HttpError } from './auth';
import { db } from './db';
import type { ReadingDoc } from './engine';
import { savedStore } from './state';

/**
 * Readings in, from the upload agent. The agent will turn each logger file into
 * this shape once Hassan's sample files show their layout; the shape itself does
 * not depend on the files:
 *
 *   POST /api/ingest   Authorization: Bearer <INGEST_TOKEN>
 *   { "readings": [ { "logger": "MKV-01", "sensor": "MKV-RIMCO-01",
 *                     "parameter": "rainfall", "t": "2026-12-29T03:10:00Z", "value": 0.2 } ] }
 *
 * `station` may be given instead of `logger`. Rainfall is the mm since the
 * previous reading from that gauge; everything else is the reading itself.
 * The same reading sent twice is stored once.
 */

export const PARAMETERS: ParameterId[] = [
  'rainfall', 'water_level', 'float_switch', 'temperature', 'humidity', 'pressure',
  'wind_mean', 'wind_gust', 'wind_dir', 'battery', 'solar_input',
];
const MAX = 5000;

export function checkIngestToken(header: string | null): void {
  const want = process.env.INGEST_TOKEN;
  const given = header?.replace(/^Bearer\s+/i, '') ?? '';
  const ok = Boolean(want) && given.length === want!.length && timingSafeEqual(Buffer.from(given), Buffer.from(want!));
  if (!ok) throw new HttpError(401, 'token', 'Missing or wrong ingest token.');
}

export interface IngestResult {
  accepted: number;
  duplicates: number;
  rejected: { index: number; why: string }[];
  stations: string[];
}

export async function ingest(body: unknown): Promise<IngestResult> {
  const list = (body as { readings?: unknown })?.readings;
  if (!Array.isArray(list) || !list.length) throw new HttpError(400, 'invalid', 'Send { "readings": [ … ] }.');
  if (list.length > MAX) throw new HttpError(400, 'invalid', `At most ${MAX} readings per request.`);

  const records = withStore(await savedStore(), () => stationRecordsNow());
  const byLogger = new Map<string, string>();
  for (const s of STATIONS) for (const l of s.loggers) byLogger.set(l.id.toUpperCase(), s.id);
  for (const r of records) for (const l of r.loggerId.split(',')) if (l.trim()) byLogger.set(l.trim().toUpperCase(), r.id);
  const known = new Set(records.map((r) => r.id));

  const now = Date.now();
  const rejected: IngestResult['rejected'] = [];
  const docs: ReadingDoc[] = [];
  list.forEach((raw, index) => {
    const x = (raw ?? {}) as Record<string, unknown>;
    const station =
      typeof x.station === 'string' && known.has(x.station)
        ? x.station
        : typeof x.logger === 'string'
          ? byLogger.get(x.logger.toUpperCase())
          : undefined;
    if (!station) return rejected.push({ index, why: 'unknown station or logger' });
    const parameter = x.parameter as ParameterId;
    if (!PARAMETERS.includes(parameter)) return rejected.push({ index, why: 'unknown parameter' });
    const t = typeof x.t === 'number' ? x.t : typeof x.t === 'string' ? Date.parse(x.t) : NaN;
    if (!Number.isFinite(t)) return rejected.push({ index, why: 'time missing or not ISO 8601 / epoch ms' });
    if (t > now + 5 * 60_000) return rejected.push({ index, why: 'time is in the future' });
    if (t < now - 400 * 24 * 3600_000) return rejected.push({ index, why: 'time is more than 400 days old' });
    const v = typeof x.value === 'number' ? x.value : typeof x.value === 'string' ? Number(x.value) : NaN;
    if (!Number.isFinite(v)) return rejected.push({ index, why: 'value is not a number' });
    const sensor = typeof x.sensor === 'string' && /^[A-Za-z0-9_.-]{1,60}$/.test(x.sensor) ? x.sensor.toUpperCase() : parameter;
    const at = Math.floor(t / 1000) * 1000;
    docs.push({ _id: `${station}|${sensor}|${parameter}|${at}`, stationId: station, sensorId: sensor, parameter, t: new Date(at), v, receivedAt: new Date() });
  });

  let accepted = 0;
  if (docs.length) {
    const r = await (await db())
      .collection<ReadingDoc>('readings')
      .bulkWrite(docs.map((d) => ({ updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true } })), { ordered: false });
    accepted = r.upsertedCount;
  }
  return { accepted, duplicates: docs.length - accepted, rejected, stations: [...new Set(docs.map((d) => d.stationId))] };
}
