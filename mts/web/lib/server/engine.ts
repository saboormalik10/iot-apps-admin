import 'server-only';
import type { AnyBulkWriteOperation } from 'mongodb';
import type { AlertCategory, AlertEvent, AlertRule, LocationId, ParameterId, Severity } from '@/lib/api/types';
import { evaluable, evaluate, MIN, WINDOW_MS, type EngineEvent, type EngineState, type Sample } from '@/lib/engine/evaluate';
import { rulesNow } from '@/lib/mock/api';
import { stationRecordsNow } from '@/lib/mock/orgs';
import { STATIONS_BY_ID } from '@/lib/mock/seed/stations';
import { withStore } from '@/lib/mock/store';
import type { OverlayOp } from '@/lib/state/overlay';
import { db } from './db';
import { deliver } from './notify';
import { saveSystemDocs, savedStore } from './state';

/**
 * The alert engine on real readings. The readings arrive through /api/ingest (from
 * the upload agent on the Lightsail server); after each batch the engine checks
 * every enabled rule at each station that sent data, one minute at a time from
 * where it last stopped, and saves and sends what it raises.
 *
 * It never touches the demonstration story: until real readings arrive it has
 * nothing to check, and the portal keeps showing the scripted storm.
 */

export interface ReadingDoc {
  _id: string;
  stationId: string;
  sensorId: string;
  parameter: ParameterId;
  t: Date;
  /** For rainfall: mm since the previous reading from that gauge. Otherwise the reading. */
  v: number;
  receivedAt: Date;
}

interface StateDoc extends EngineState {
  _id: string;
  ruleId: string;
  stationId: string;
  sensorId: string;
  updatedAt: Date;
}

/** Which readings a rule looks at: every rain rule works from the rain gauge's tips. */
export const readingParameter = (p: ParameterId): ParameterId => (p.startsWith('rain') ? 'rainfall' : p);

const CATEGORY: Record<AlertRule['group'], AlertCategory> = {
  rainfall: 'rainfall',
  flood: 'flood',
  temperature: 'temperature',
  wind: 'wind',
};

/** How far back the engine looks on its first run at a station: enough for a 3-day total. */
const FIRST_RUN_LOOKBACK = 72 * 60 * MIN;

function scheduledNow(rule: AlertRule, t: number): boolean {
  if (!rule.schedule) return true;
  const from = Date.parse(rule.schedule.from);
  const to = Date.parse(rule.schedule.to) + 24 * 60 * MIN;
  return (!Number.isFinite(from) || t >= from) && (!Number.isFinite(to) || t < to);
}

function wording(rule: AlertRule, e: EngineEvent): { message: string; severity: Severity } {
  const limit = `${rule.operator === 'gte' ? '≥' : '≤'} ${rule.value} ${rule.unit}`;
  switch (e.kind) {
    case 'alert':
      return { message: rule.message, severity: rule.severity };
    case 'retrigger':
      return { message: `${rule.message} (again, during vigilance — the countdown restarts when it falls back)`, severity: rule.severity };
    case 'countdown':
      return {
        message: `${rule.name}: back past ${limit}. ${rule.vigilance ?? 'Vigilance'} vigilance in force until ${new Date(e.endsAt!).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}.`,
        severity: 'information',
      };
    case 'clear':
      return { message: `${rule.name}: back past ${limit} — cleared.`, severity: 'information' };
    case 'all-clear':
      return { message: `CANCELLED — ${rule.name}: vigilance ended with no further exceedance.`, severity: 'information' };
  }
}

/**
 * Checks every enabled rule at `stationIds` up to `upTo`, carrying on from the
 * last run. Returns the alerts it raised (already saved and sent).
 */
export async function runEngine(stationIds: string[], upTo = Date.now()): Promise<AlertEvent[]> {
  const d = await db();
  const readings = d.collection<ReadingDoc>('readings');
  const states = d.collection<StateDoc>('engineState');
  const store = await savedStore();
  const rules = withStore(store, () => rulesNow()).filter((r) => r.enabled && evaluable(r) && scheduledNow(r, upTo));
  const records = withStore(store, () => stationRecordsNow());
  const to = Math.floor(upTo / MIN) * MIN;

  const raised: { event: AlertEvent; rule: AlertRule; kind: EngineEvent['kind'] }[] = [];
  const stateWrites: AnyBulkWriteOperation<StateDoc>[] = [];

  for (const stationId of stationIds) {
    const station = STATIONS_BY_ID[stationId as LocationId];
    const record = records.find((r) => r.id === stationId);
    for (const rule of rules.filter((r) => r.appliesTo.includes(stationId as LocationId))) {
      const parameter = readingParameter(rule.parameter);
      const sensors = await readings.distinct('sensorId', { stationId, parameter });
      for (const sensorId of sensors) {
        const key = `${rule.id}|${stationId}|${sensorId}`;
        const before = await states.findOne({ _id: key });
        const first = await readings.find({ stationId, parameter, sensorId }).sort({ t: 1 }).limit(1).next();
        if (!first) continue;
        const from = before?.lastT !== undefined ? before.lastT + MIN : Math.max(first.t.getTime(), to - FIRST_RUN_LOOKBACK);
        if (from > to) continue;
        const since = from - WINDOW_MS[rule.window] - 15 * MIN;
        const rows = await readings
          .find({ stationId, parameter, sensorId, t: { $gt: new Date(since), $lte: new Date(to) } })
          .sort({ t: 1 })
          .project<{ t: Date; v: number }>({ t: 1, v: 1 })
          .toArray();
        const samples: Sample[] = rows.map((r) => ({ t: r.t.getTime(), v: r.v }));
        const { events, state } = evaluate(rule, samples, from, to, before ?? { state: 'normal' });
        stateWrites.push({
          replaceOne: {
            filter: { _id: key },
            replacement: { ...state, ruleId: rule.id, stationId, sensorId, updatedAt: new Date() } as StateDoc,
            upsert: true,
          },
        });
        for (const e of events) {
          const { message, severity } = wording(rule, e);
          raised.push({
            rule,
            kind: e.kind,
            event: {
              id: `eng-${rule.id}-${stationId}-${sensorId}-${e.kind}-${e.t}`,
              severity,
              category: CATEGORY[rule.group],
              locationId: stationId as LocationId,
              locationName: record?.name ?? station?.name ?? stationId,
              message,
              detail: `Measured ${e.value} ${rule.unit} (${sensorId}). Rule: ${rule.name}.`,
              t: e.t,
              track: station?.track ?? 'both',
              rail: station?.track ?? 'both',
              chainageLabel: record?.chainage ?? station?.chainage.label ?? '',
              ...(severity === 'information' ? { autoCleared: true } : {}),
              ...(rule.draftWording ? { draftWording: true } : {}),
            },
          });
        }
      }
    }
  }

  if (stateWrites.length) await states.bulkWrite(stateWrites, { ordered: false });
  await saveSystemDocs(raised.map((r) => ({ kind: 'engineEvent', id: r.event.id, value: r.event }) as OverlayOp));
  for (const r of raised)
    await deliver(
      { id: r.event.id, severity: r.event.severity, title: `${r.event.locationName}: ${r.rule.name}`, body: r.event.message, path: `/alerts/${r.event.id}` },
      r.rule.recipients,
      r.rule.channels,
    );
  return raised.map((r) => r.event);
}
