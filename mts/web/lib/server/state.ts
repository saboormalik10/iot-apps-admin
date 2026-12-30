import 'server-only';
import type { AnyBulkWriteOperation } from 'mongodb';
import type { AuditEntry, ChannelId, LocationId } from '@/lib/api/types';
import { allEvents, rulesNow } from '@/lib/mock/api';
import { instrumentsNow } from '@/lib/mock/insights';
import { stationRecordsNow } from '@/lib/mock/orgs';
import { ROLES } from '@/lib/mock/seed/people';
import { RULE_HISTORY } from '@/lib/mock/seed/rules';
import { INSTRUMENT_CATALOG } from '@/lib/mock/seed/sensor-types';
import { STATIONS_BY_ID } from '@/lib/mock/seed/stations';
import { freshStore, withStore, type Store } from '@/lib/mock/store';
import { BUCKET_SIZES } from '@/lib/api/types';
import {
  OVERLAY_KINDS,
  applyOverlay,
  type OverlayDoc,
  type OverlayKind,
  type OverlayOp,
} from '@/lib/state/overlay';
import { audit } from './audit';
import { forgetRoles, HttpError, type Signed } from './auth';
import { db } from './db';

/**
 * The saved changes (see lib/state/overlay.ts), and the server's check of every
 * new one: who may make it, and whether it is valid against the data as it
 * stands — tested with the same read functions the screens use, run over a store
 * rebuilt from the database.
 */

interface StoredDoc {
  _id: string;
  kind: OverlayKind;
  id: string;
  value?: unknown;
  deleted?: boolean;
  rev: number;
  updatedAt: Date;
  updatedBy: string;
}
interface Counter {
  _id: string;
  n: number;
}

/** Who may make each kind of change, as the roles under Admin → Roles say. */
const MAY: Record<OverlayKind, string[]> = {
  stationEdit: ['Manage users and roles'],
  addedStation: ['Manage users and roles'],
  sensorType: ['Manage users and roles'],
  addedInstrument: ['Manage users and roles'],
  instrumentEdit: ['Manage users and roles', 'Calibration and fault flags'],
  ruleEdit: ['Configure thresholds and alert wording'],
  ruleEnabled: ['Configure thresholds and alert wording'],
  addedRule: ['Configure thresholds and alert wording'],
  ruleVersion: ['Configure thresholds and alert wording'],
  recipientGroup: ['Manage alert recipients'],
  ack: ['Acknowledge alerts'],
  annotation: ['Acknowledge alerts'],
  maintenance: ['Maintenance mode'],
  role: ['Manage users and roles'],
  // Raised by the engine only — no one can send one.
  engineEvent: [],
};

const AUDIT_CATEGORIES: AuditEntry['category'][] = [
  'user', 'role', 'rule', 'alert', 'pump', 'auth', 'maintenance', 'organisation', 'station', 'recipients',
];
const CHANNELS: ChannelId[] = ['screen', 'push', 'email', 'sms'];

const bad = (message: string): never => {
  throw new HttpError(400, 'invalid', message);
};
const text = (v: unknown, what: string, max: number, min = 0): string => {
  if (typeof v !== 'string') bad(`${what} is missing.`);
  const t = (v as string).trim();
  if (t.length < min) bad(min === 1 ? `${what} is missing.` : `${what} is too short.`);
  if (t.length > max) bad(`${what} is too long (at most ${max} characters).`);
  return t;
};
const num = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) bad(`${what} must be a number.`);
  return v as number;
};
const obj = (v: unknown, what: string): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad(`${what} is missing.`);
  return v as Record<string, unknown>;
};
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const stationExists = (id: string) =>
  Boolean(STATIONS_BY_ID[id as LocationId]) || stationRecordsNow().some((s) => s.id === id);

// ── loading ─────────────────────────────────────────────────────────────────

async function collections() {
  const d = await db();
  return { overlay: d.collection<StoredDoc>('overlay'), meta: d.collection<Counter>('meta') };
}

const toDoc = (d: StoredDoc): OverlayDoc =>
  ({ kind: d.kind, id: d.id, value: d.value, ...(d.deleted ? { deleted: true } : {}), rev: d.rev }) as OverlayDoc;

/** Saved changes newer than `since` (all of them for 0), and the latest revision. */
export async function changesSince(since: number): Promise<{ rev: number; docs: OverlayDoc[] }> {
  const { overlay, meta } = await collections();
  const [docs, counter] = await Promise.all([
    overlay.find({ rev: { $gt: since } }).sort({ rev: 1 }).toArray(),
    meta.findOne({ _id: 'rev' }),
  ]);
  return { rev: counter?.n ?? 0, docs: docs.map(toDoc) };
}

/**
 * Saves records the server itself makes (the engine's alerts), numbered like
 * everyone's changes so the browsers pick them up on their next refresh.
 */
export async function saveSystemDocs(ops: OverlayOp[]): Promise<OverlayDoc[]> {
  if (!ops.length) return [];
  const { overlay, meta } = await collections();
  const counter = await meta.findOneAndUpdate({ _id: 'rev' }, { $inc: { n: ops.length } }, { upsert: true, returnDocument: 'after' });
  const top = counter?.n ?? ops.length;
  const now = new Date();
  const saved = ops.map((op, i) => ({ ...op, rev: top - ops.length + 1 + i }) as OverlayDoc);
  await overlay.bulkWrite(
    saved.map((d) => ({
      replaceOne: {
        filter: { _id: `${d.kind}:${d.id}` },
        replacement: { _id: `${d.kind}:${d.id}`, kind: d.kind, id: d.id, value: d.value, rev: d.rev, updatedAt: now, updatedBy: 'system' },
        upsert: true,
      },
    })),
    { ordered: true },
  );
  return saved;
}

/** The seeded data with every saved change laid over it — what the server checks against. */
export async function savedStore(): Promise<Store> {
  return currentStore();
}

async function currentStore(): Promise<Store> {
  const { docs } = await changesSince(0);
  const s = freshStore();
  for (const d of docs) applyOverlay(s, d);
  s.hydrated = true;
  return s;
}

// ── the check of one change ─────────────────────────────────────────────────

/** Returns the value to save (with "who" set by the server), or throws why not. */
function check(op: OverlayOp, who: Signed): unknown {
  const by = who.user.name;
  const v = op.value as unknown;
  const del = op.deleted === true;
  switch (op.kind) {
    case 'stationEdit': {
      const before = stationRecordsNow().find((s) => s.id === op.id) ?? bad('That station does not exist.');
      const x = obj(v, 'The station');
      const name = text(x.name, 'The station name', 80, 1);
      if (stationRecordsNow().some((s) => s.id !== op.id && s.orgId === before!.orgId && same(s.name, name)))
        bad('Another station already has this name.');
      const loggerId = text(x.loggerId, 'The logger ID', 60, 1).toUpperCase();
      if (before!.status === 'live' && loggerId !== before!.loggerId)
        bad('The logger ID of a live station cannot be changed: its data arrives under this ID.');
      if (before!.status !== 'live' && stationRecordsNow().some((s) => s.id !== op.id && s.loggerId.split(', ').includes(loggerId)))
        bad('Another station already uses this logger.');
      const track = x.track;
      if (track !== 'both' && track !== 'up' && track !== 'down') bad('Track must be both, up or down.');
      let gps: { lat: number; lng: number } | undefined;
      if (x.gps !== undefined && x.gps !== null) {
        const g = obj(x.gps, 'GPS');
        gps = { lat: num(g.lat, 'Latitude'), lng: num(g.lng, 'Longitude') };
        if (Math.abs(gps.lat) > 90 || Math.abs(gps.lng) > 180) bad('GPS is out of range.');
      }
      return { name, chainage: text(x.chainage ?? '', 'The chainage', 60) || 'to be confirmed', track, loggerId, ...(gps ? { gps } : {}) };
    }
    case 'addedStation': {
      if (!/^st-[a-z0-9-]{4,40}$/.test(op.id) || stationExists(op.id)) bad('Invalid new station id.');
      const x = obj(v, 'The station');
      const name = text(x.name, 'The station name', 80, 1);
      if (stationRecordsNow().some((s) => s.orgId === 'mts' && same(s.name, name))) bad('Another station already has this name.');
      const loggerId = text(x.loggerId, 'The logger ID', 60, 1).toUpperCase();
      if (stationRecordsNow().some((s) => s.loggerId.split(', ').includes(loggerId))) bad('Another station already uses this logger.');
      const track = x.track === 'up' || x.track === 'down' ? x.track : 'both';
      const measures = Array.isArray(x.measures)
        ? x.measures.filter((m): m is string => ['rain', 'flood', 'temp', 'wind', 'pump'].includes(m as string))
        : [];
      let gps: { lat: number; lng: number } | undefined;
      if (x.gps) {
        const g = obj(x.gps, 'GPS');
        gps = { lat: num(g.lat, 'Latitude'), lng: num(g.lng, 'Longitude') };
        if (Math.abs(gps.lat) > 90 || Math.abs(gps.lng) > 180) bad('GPS is out of range.');
      }
      return {
        id: op.id,
        orgId: 'mts',
        orgName: 'Metro Trains Sydney',
        name,
        ordinal: stationRecordsNow().filter((s) => s.orgId === 'mts').length + 1,
        chainage: text(x.chainage ?? '', 'The chainage', 60) || 'to be confirmed',
        loggerId,
        track,
        measures,
        ...(gps ? { gps } : {}),
        status: 'commissioning',
        createdAt: num(x.createdAt, 'The time'),
        createdBy: by,
        added: true,
      };
    }
    case 'sensorType': {
      const types = storeNow!.sensorTypes;
      const before = types.find((t) => t.id === op.id);
      const used = instrumentsNow().some((i) => i.typeId === op.id && i.status !== 'decommissioned');
      if (del) {
        if (!before) bad('That sensor type does not exist.');
        if (used) bad('This sensor type is in use. Decommission its sensors first.');
        return undefined;
      }
      if (!before && !/^type-[a-z0-9-]{4,40}$/.test(op.id)) bad('Invalid new sensor type id.');
      const x = obj(v, 'The sensor type');
      const name = text(x.name, 'The name', 60, 1);
      if (types.some((t) => t.id !== op.id && same(t.name, name))) bad('There is already a sensor type with this name.');
      const kind = x.kind as keyof typeof INSTRUMENT_CATALOG;
      if (!INSTRUMENT_CATALOG[kind]) bad('Choose what it measures.');
      if (before && used && kind !== before.kind) bad('What it measures cannot change while its sensors are in use.');
      const code = text(x.code, 'The short code', 12, 1).toUpperCase();
      if (!/^[A-Z0-9]+$/.test(code)) bad('The short code takes letters and numbers only.');
      return {
        id: op.id,
        name,
        kind,
        model: text(x.model, 'The make and model', 120, 1),
        code,
        mounting: text(x.mounting ?? INSTRUMENT_CATALOG[kind].mounting, 'The mounting', 120),
      };
    }
    case 'addedInstrument': {
      const x = obj(v, 'The sensor');
      const sensorId = text(x.sensorId, 'The sensor ID', 40, 2).toUpperCase();
      if (sensorId !== op.id || !/^[A-Z0-9][A-Z0-9-]*$/.test(sensorId)) bad('The sensor ID takes letters, numbers and dashes.');
      const all = instrumentsNow();
      if (all.some((i) => i.sensorId === sensorId)) bad('That sensor ID is already in use.');
      const locationId = text(x.locationId, 'The station', 60, 1);
      const station = stationRecordsNow().find((s) => s.id === locationId) ?? bad('That station does not exist.');
      const loggerId = text(x.loggerId, 'The logger', 60, 1);
      if (!station!.loggerId.split(', ').includes(loggerId)) bad('That logger is not at this station.');
      const type = storeNow!.sensorTypes.find((t) => t.id === x.typeId) ?? bad('Choose a sensor type.');
      const name = text(x.name ?? type!.name, 'The name', 60, 1);
      if (all.some((i) => i.locationId === locationId && i.status !== 'decommissioned' && same(i.name, name)))
        bad(`${station!.name} already has a sensor with this name.`);
      const bucket = x.bucketMm === undefined ? undefined : num(x.bucketMm, 'The bucket size');
      if (bucket !== undefined && !(BUCKET_SIZES as readonly number[]).includes(bucket)) bad('Choose a listed bucket size.');
      return {
        sensorId,
        name,
        locationId,
        locationName: station!.name,
        loggerId,
        typeId: type!.id,
        typeName: type!.name,
        kind: type!.kind,
        model: type!.model,
        terminal: text(x.terminal ?? '—', 'The terminal', 30),
        serial: text(x.serial, 'The serial number', 60, 1),
        mounting: text(x.mounting ?? type!.mounting, 'The mounting', 120),
        installedAt: num(x.installedAt, 'The time'),
        ...(x.calibrationDueAt !== undefined ? { calibrationDueAt: num(x.calibrationDueAt, 'Calibration due') } : {}),
        ...(x.certificate ? { certificate: text(x.certificate, 'The certificate', 60) } : {}),
        ...(bucket !== undefined ? { bucketMm: bucket } : {}),
        status: 'commissioning',
        added: true,
      };
    }
    case 'instrumentEdit': {
      const me = instrumentsNow().find((i) => i.sensorId === op.id) ?? bad('That sensor does not exist.');
      const x = obj(v, 'The change');
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x)) {
        if (k === 'name') {
          const name = text(val, 'The name', 60, 1);
          if (instrumentsNow().some((i) => i.sensorId !== op.id && i.locationId === me!.locationId && i.status !== 'decommissioned' && same(i.name, name)))
            bad(`${me!.locationName} already has a sensor with this name.`);
          out.name = name;
        } else if (k === 'serial' || k === 'mounting' || k === 'certificate' || k === 'note') out[k] = text(val ?? '', k, 200);
        else if (k === 'loggerId') out.loggerId = text(val, 'The logger', 60, 1);
        else if (k === 'status') {
          if (!['in-service', 'commissioning', 'decommissioned'].includes(val as string)) bad('Unknown status.');
          out.status = val;
        } else if (k === 'bucketMm') {
          if (!(BUCKET_SIZES as readonly number[]).includes(val as number)) bad('Choose a listed bucket size.');
          out.bucketMm = val;
        } else if (k === 'installedAt' || k === 'calibrationDueAt') {
          if (val !== undefined && val !== null) out[k] = num(val, k);
        } else bad(`"${k}" cannot be changed here.`);
      }
      return out;
    }
    case 'ruleEdit': {
      if (!rulesNow().some((r) => r.id === op.id)) bad('That rule does not exist.');
      return checkRuleFields(obj(v, 'The rule'), false);
    }
    case 'ruleEnabled':
      if (!rulesNow().some((r) => r.id === op.id)) bad('That rule does not exist.');
      if (typeof v !== 'boolean') bad('On or off?');
      return v;
    case 'addedRule': {
      if (!/^rule-[a-z0-9-]{4,40}$/.test(op.id) || rulesNow().some((r) => r.id === op.id)) bad('Invalid new rule id.');
      return { ...checkRuleFields(obj(v, 'The rule'), true), id: op.id };
    }
    case 'ruleVersion': {
      const x = obj(v, 'The version');
      const changes = Array.isArray(x.changes) ? x.changes.slice(0, 50) : [];
      return {
        version: 0, // set from the counter when saved
        at: num(x.at, 'The time'),
        by,
        summary: text(x.summary, 'The summary', 300, 1),
        changes: changes.map((c) => {
          const o = obj(c, 'A change');
          return { rule: text(o.rule, 'rule', 120), field: text(o.field, 'field', 60), from: text(String(o.from ?? ''), 'from', 200), to: text(String(o.to ?? ''), 'to', 200) };
        }),
        session: true,
      };
    }
    case 'recipientGroup': {
      const groups = storeNow!.recipientGroups;
      if (del) {
        if (!groups.some((g) => g.id === op.id)) bad('That group does not exist.');
        return undefined;
      }
      if (!/^[a-z0-9-]{2,60}$/.test(op.id)) bad('Invalid group id.');
      const x = obj(v, 'The group');
      const label = text(x.label, 'The group name', 60, 1);
      if (groups.some((g) => g.id !== op.id && same(g.label, label))) bad('Another group already has this name.');
      const memberIds = Array.isArray(x.memberIds) ? [...new Set(x.memberIds.filter((m): m is string => typeof m === 'string'))].slice(0, 500) : [];
      const channels = Array.isArray(x.channels) ? x.channels.filter((c): c is ChannelId => CHANNELS.includes(c as ChannelId)) : [];
      if (!memberIds.length) bad('Add at least one member.');
      if (!channels.length) bad('Choose at least one channel.');
      return { id: op.id, label, description: text(x.description ?? '', 'The description', 200), memberIds, channels };
    }
    case 'ack': {
      if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(op.id)) bad('Unknown alert.');
      const x = obj(v, 'The acknowledgement');
      scoped(who, eventLocation(op.id) ?? (typeof x.locationId === 'string' ? x.locationId : undefined));
      return { by, at: num(x.at, 'The time'), ...(typeof x.locationId === 'string' ? { locationId: x.locationId } : {}) };
    }
    case 'annotation': {
      if (!/^n-[a-z0-9-]{4,40}$/.test(op.id)) bad('Invalid note id.');
      const x = obj(v, 'The note');
      scoped(who, eventLocation(String(x.eventId)));
      return { id: op.id, eventId: text(x.eventId, 'The alert', 80, 1), by, at: num(x.at, 'The time'), text: text(x.text, 'The note', 1000, 1) };
    }
    case 'maintenance': {
      if (!stationExists(op.id)) bad('That station does not exist.');
      scoped(who, op.id);
      if (v === null) return null;
      const x = obj(v, 'Maintenance mode');
      return { by, since: num(x.since, 'The time'), reason: text(x.reason ?? 'Planned work on site', 'The reason', 200, 1) };
    }
    case 'engineEvent':
      return bad('Alerts are raised by the system only.');
    case 'role': {
      const known = new Set(ROLES.flatMap((r) => r.permissions));
      if (!/^custom-[a-z0-9-]{4,40}$/.test(op.id)) bad('Invalid role id.');
      const x = obj(v, 'The role');
      const name = text(x.name, 'The role name', 60, 1);
      if ([...ROLES, ...storeNow!.addedRoles].some((r) => r.id !== op.id && same(r.name, name))) bad('A role with this name exists.');
      const permissions = Array.isArray(x.permissions) ? x.permissions.filter((p): p is string => known.has(p as string)) : [];
      if (!permissions.length) bad('Choose at least one permission.');
      return { id: op.id, name, typicalUser: text(x.typicalUser ?? '', 'Typical user', 120), summary: text(x.summary ?? '', 'Summary', 400), permissions };
    }
  }
}

/** Where an alert happened, when the server knows it. */
function eventLocation(id: string): string | undefined {
  return allEvents().find((e) => e.id === id)?.locationId;
}

/** Refuses an action at a station outside the person's station access. */
function scoped(who: Signed, locationId: string | undefined): void {
  const access = who.user.stationAccess;
  if (access === 'all') return;
  if (!locationId || !access.includes(locationId as LocationId))
    throw new HttpError(403, 'station', 'This station is not in your station access.');
}

/** The fields of a rule an administrator may set. `full`: a new rule, every field needed. */
function checkRuleFields(x: Record<string, unknown>, full: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const has = (k: string) => full || k in x;
  if (has('name')) out.name = text(x.name, 'The rule name', 120, 1);
  if (has('value')) out.value = num(x.value, 'The value');
  if (has('severity')) {
    if (!['alert', 'warning', 'information'].includes(x.severity as string)) bad('Choose a severity.');
    out.severity = x.severity;
  }
  if (has('window')) {
    if (!['instant', '1h-rolling', '3h-rolling', '3d-rolling'].includes(x.window as string)) bad('Choose a window.');
    out.window = x.window;
  }
  if ('dwell' in x) out.dwell = text(x.dwell ?? '', 'The dwell', 120);
  if ('vigilance' in x) out.vigilance = text(x.vigilance ?? '', 'The vigilance', 120);
  if ('resetOnRetrigger' in x) out.resetOnRetrigger = Boolean(x.resetOnRetrigger);
  if (has('message')) out.message = text(x.message, 'The alert message', 1000, 1);
  if (has('appliesTo')) {
    const ids = Array.isArray(x.appliesTo) ? x.appliesTo.filter((s): s is string => typeof s === 'string' && stationExists(s)) : [];
    if (!ids.length) bad('Choose at least one station.');
    out.appliesTo = ids;
  }
  if ('recipients' in x) out.recipients = Array.isArray(x.recipients) ? x.recipients.filter((r) => typeof r === 'string').slice(0, 50) : [];
  if ('channels' in x) out.channels = Array.isArray(x.channels) ? x.channels.filter((c) => CHANNELS.includes(c as ChannelId)) : [];
  if ('schedule' in x) out.schedule = x.schedule ? { from: text(obj(x.schedule, 'Schedule').from, 'From', 10), to: text(obj(x.schedule, 'Schedule').to, 'To', 10) } : undefined;
  for (const k of ['parameter', 'group', 'operator', 'unit', 'condition', 'draftWording', 'enabled'])
    if (k in x) out[k] = x[k];
  return out;
}

/** The store the current check runs against (set only inside `withStore`). */
let storeNow: Store | undefined;

// ── saving ──────────────────────────────────────────────────────────────────

export interface AuditInput {
  action: string;
  detail: string;
  category: AuditEntry['category'];
}

/**
 * Checks and saves a set of changes as one: if any is refused, none is saved.
 * Returns what was saved, with its revision, for the browser to apply.
 */
export async function commitChanges(who: Signed, ops: OverlayOp[], auditInput?: AuditInput): Promise<OverlayDoc[]> {
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > 200) bad('Nothing to save.');
  for (const op of ops) {
    if (!op || !OVERLAY_KINDS.includes(op.kind) || typeof op.id !== 'string' || !op.id || op.id.length > 120) bad('Unknown change.');
    if (!MAY[op.kind].some((p) => who.permissions.has(p)))
      throw new HttpError(403, 'forbidden', `Your role does not allow this change (${MAY[op.kind][0] ?? 'raised by the system only'}).`);
    if (JSON.stringify(op.value ?? null).length > 20_000) bad('That change is too large.');
  }

  const s = await currentStore();
  const checked: OverlayOp[] = [];
  withStore(s, () => {
    storeNow = s;
    try {
      for (const op of ops) {
        const value = check(op, who);
        const next = { kind: op.kind, id: op.id, value, ...(op.deleted ? { deleted: true } : {}) } as OverlayOp;
        checked.push(next);
        // The next change in the set is checked against this one already applied.
        applyOverlay(s, next);
      }
    } finally {
      storeNow = undefined;
    }
  });

  const { overlay, meta } = await collections();
  // Rule versions are numbered on the server, so two people publishing at once get two numbers.
  for (const op of checked) {
    if (op.kind !== 'ruleVersion') continue;
    const c = await meta.findOneAndUpdate({ _id: 'ruleVersion' }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' });
    const version = RULE_HISTORY[0].version + (c?.n ?? 1);
    op.id = String(version);
    (op.value as { version: number }).version = version;
  }
  const counter = await meta.findOneAndUpdate({ _id: 'rev' }, { $inc: { n: checked.length } }, { upsert: true, returnDocument: 'after' });
  const top = counter?.n ?? checked.length;
  const now = new Date();
  const saved: OverlayDoc[] = checked.map((op, i) => ({ ...op, rev: top - checked.length + 1 + i }) as OverlayDoc);
  const writes: AnyBulkWriteOperation<StoredDoc>[] = saved.map((d) => ({
    replaceOne: {
      filter: { _id: `${d.kind}:${d.id}` },
      replacement: { _id: `${d.kind}:${d.id}`, kind: d.kind, id: d.id, value: d.value, ...(d.deleted ? { deleted: true } : {}), rev: d.rev, updatedAt: now, updatedBy: who.user._id },
      upsert: true,
    },
  }));
  await overlay.bulkWrite(writes, { ordered: true });
  if (ops.some((o) => o.kind === 'role')) forgetRoles();

  if (auditInput) {
    await audit({
      actorId: who.user._id,
      actor: who.user.name,
      action: text(auditInput.action, 'The audit action', 80, 1),
      detail: text(auditInput.detail ?? '', 'The audit detail', 600),
      category: AUDIT_CATEGORIES.includes(auditInput.category) ? auditInput.category : 'station',
    });
  }
  return saved;
}
