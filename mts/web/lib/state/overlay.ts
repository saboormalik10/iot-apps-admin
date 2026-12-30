import type {
  AlertEvent,
  AlertRule,
  Annotation,
  Instrument,
  RecipientGroup,
  Role,
  RuleVersion,
  SensorType,
  StationPatch,
  StationRecord,
} from '@/lib/api/types';
import type { Store } from '@/lib/mock/store';

/**
 * What is saved, and how it is laid over the seeded data.
 *
 * Every change anyone makes is one record: a kind, an id and its value. The server
 * keeps them in MongoDB; the browser loads them into the store the screens read
 * (lib/api/sync.ts), and the server lays them over a fresh store to check a new
 * change (lib/server/state.ts). Both use `applyOverlay` below, so the two can never
 * see the data differently.
 *
 * Applying a record twice changes nothing — a refresh may bring one again.
 */

export interface OverlayValues {
  stationEdit: StationPatch;
  addedStation: StationRecord;
  sensorType: SensorType;
  addedInstrument: Instrument;
  /** The whole of a sensor's changes, not just the latest. */
  instrumentEdit: Partial<Instrument>;
  /** The whole of a rule's changes, not just the latest. */
  ruleEdit: Partial<AlertRule>;
  ruleEnabled: boolean;
  addedRule: AlertRule;
  ruleVersion: RuleVersion;
  recipientGroup: RecipientGroup;
  ack: { by: string; at: number; locationId?: string };
  annotation: Annotation;
  /** null: maintenance mode ended. */
  maintenance: { by: string; since: number; reason: string } | null;
  role: Role;
  /** An alert the server's engine raised from real readings. Only the server writes these. */
  engineEvent: AlertEvent;
}

export type OverlayKind = keyof OverlayValues;
export const OVERLAY_KINDS = [
  'stationEdit',
  'addedStation',
  'sensorType',
  'addedInstrument',
  'instrumentEdit',
  'ruleEdit',
  'ruleEnabled',
  'addedRule',
  'ruleVersion',
  'recipientGroup',
  'ack',
  'annotation',
  'maintenance',
  'role',
  'engineEvent',
] as const satisfies readonly OverlayKind[];

/** One saved change, as the server stores and sends it. */
export type OverlayDoc = {
  [K in OverlayKind]: { kind: K; id: string; value?: OverlayValues[K]; deleted?: boolean; rev: number };
}[OverlayKind];

/** A change to save, as the browser sends it. */
export type OverlayOp = {
  [K in OverlayKind]: { kind: K; id: string; value?: OverlayValues[K]; deleted?: boolean };
}[OverlayKind];

const upsert = <T,>(
  list: T[],
  key: (x: T) => string,
  id: string,
  value: T | undefined,
): T[] => {
  const rest = list.filter((x) => key(x) !== id);
  return value === undefined ? rest : [...rest, value];
};

export function applyOverlay(s: Store, doc: OverlayOp): void {
  const gone = doc.deleted === true;
  switch (doc.kind) {
    case 'stationEdit':
      if (gone || !doc.value) s.stationEdits.delete(doc.id);
      else s.stationEdits.set(doc.id, doc.value);
      return;
    case 'addedStation':
      s.addedStations = upsert(s.addedStations, (x) => x.id, doc.id, gone ? undefined : doc.value);
      return;
    case 'sensorType':
      s.sensorTypes = upsert(s.sensorTypes, (x) => x.id, doc.id, gone ? undefined : doc.value);
      return;
    case 'addedInstrument':
      s.addedInstruments = upsert(s.addedInstruments, (x) => x.sensorId, doc.id, gone ? undefined : doc.value);
      return;
    case 'instrumentEdit':
      if (gone || !doc.value) s.instrumentEdits.delete(doc.id);
      else s.instrumentEdits.set(doc.id, doc.value);
      return;
    case 'ruleEdit':
      if (gone || !doc.value) s.ruleEdits.delete(doc.id);
      else s.ruleEdits.set(doc.id, doc.value as Record<string, unknown>);
      return;
    case 'ruleEnabled':
      if (gone || doc.value === undefined) s.ruleEnabled.delete(doc.id);
      else s.ruleEnabled.set(doc.id, doc.value);
      return;
    case 'addedRule':
      s.addedRules = upsert(s.addedRules, (x) => x.id, doc.id, gone ? undefined : doc.value);
      return;
    case 'ruleVersion':
      s.ruleVersions = upsert(s.ruleVersions, (x) => String(x.version), doc.id, gone ? undefined : doc.value).sort(
        (a, b) => b.version - a.version,
      );
      return;
    case 'recipientGroup':
      s.recipientGroups = upsert(s.recipientGroups, (x) => x.id, doc.id, gone ? undefined : doc.value);
      return;
    case 'ack':
      if (gone || !doc.value) s.acknowledged.delete(doc.id);
      else s.acknowledged.set(doc.id, { by: doc.value.by, at: doc.value.at });
      return;
    case 'annotation':
      s.annotations = upsert(s.annotations, (x) => x.id, doc.id, gone ? undefined : doc.value).sort(
        (a, b) => a.at - b.at,
      );
      return;
    case 'maintenance':
      if (gone || doc.value === undefined) s.maintenance.delete(doc.id);
      else s.maintenance.set(doc.id, doc.value);
      return;
    case 'role':
      s.addedRoles = upsert(s.addedRoles, (x) => x.id, doc.id, gone ? undefined : doc.value);
      return;
    case 'engineEvent':
      s.injectedEvents = upsert(s.injectedEvents, (x) => x.id, doc.id, gone ? undefined : doc.value);
      return;
  }
}

/** Random, so two people adding at the same moment never get the same id. */
export function newClientId(prefix: string): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 12)}`;
}
