import type { AlertEvent, AlertRule, Annotation, AuditEntry, ControlMode, Organization, OrgRight, OrgRightState, PumpState, Role, RoleId, RuleVersion, StationRecord, User } from '@/lib/api/types';
import { STATIONS, STATIONS_BY_ID } from './seed/stations';
import { RECIPIENT_GROUPS } from './seed/people';
import { SENSOR_TYPES } from './seed/sensor-types';

/**
 * The prototype's entire mutable surface.
 *
 * Module scope, not React state, so an alert acknowledged on the alerts screen is
 * still acknowledged when you reach the corridor map — client navigation does not
 * re-evaluate modules. A hard reload does, which is exactly the reset we want:
 * nothing is persisted, so the demo always opens in the same state.
 *
 * Deliberately no localStorage. A prototype that remembers what the last person
 * did starts the next demo in the wrong place.
 *
 * If this list grows much beyond what is here, the prototype is drifting into
 * being an application.
 */

export interface PumpRuntime {
  mode: ControlMode;
  state: PumpState;
  /** Set when a command was issued in this session, so the UI can show it as simulated. */
  lastCommand?: { action: 'start' | 'stop'; at: number; by: string };
}

export interface Store {
  acknowledged: Map<string, { by: string; at: number }>;
  injectedEvents: AlertEvent[];
  pumps: Map<string, PumpRuntime>;
  ruleEnabled: Map<string, boolean>;
  ruleEdits: Map<string, Record<string, unknown>>;
  /** Rules added in this session, so "New rule" is a real control, not a stub. */
  addedRules: AlertRule[];
  /** The person signed in (from /api/me); until it loads, screens fall back to the demo user. */
  me: import('@/lib/api/types').SignedInUser | null;
  /** Who the prototype is signed in as — the demo dock's "view as". */
  actingAs: 'org-admin' | 'super-user';
  /** Organisations the Super User created in this session. */
  addedOrgs: Organization[];
  /** Rights the Super User granted or withdrew in this session, by organisation. */
  orgRightEdits: Map<string, Partial<Record<OrgRight, OrgRightState>>>;
  /** Stations registered in this session. */
  addedStations: StationRecord[];
  /** Station details changed under Admin → Stations → Edit, by station. */
  stationEdits: Map<string, import('@/lib/api/types').StationPatch>;
  /** The sensor types, as edited under Admin → Sensor types. */
  sensorTypes: import('@/lib/api/types').SensorType[];
  /** Sensors added to stations in this session (Admin → Stations → Edit). */
  addedInstruments: import('@/lib/api/types').Instrument[];
  /** Edits to any instrument — serial after a like-for-like swap, status, notes. */
  instrumentEdits: Map<string, Partial<import('@/lib/api/types').Instrument>>;
  /** Rule-set versions published in this session (v8, v9, …), newest first. */
  ruleVersions: RuleVersion[];
  /** Roles created from the roles screen — §8.4 promises custom roles. */
  addedRoles: Role[];
  /** Recipient groups as edited under Admin → Recipients. */
  recipientGroups: import('@/lib/api/types').RecipientGroup[];
  /** Notes controllers add to an event — §8.1 "interrogate, annotate and acknowledge". */
  annotations: Annotation[];
  /** Locations a technician has put into maintenance mode (§8.4). */
  maintenance: Map<string, { by: string; since: number; reason: string } | null>;
  /** Everything done in this session, for the audit trail. */
  audit: AuditEntry[];
  userEdits: Map<string, Record<string, unknown>>;
  addedUsers: User[];
  removedUsers: Set<string>;
  /** Which roles the viewer appears to hold — the demo dock's "view as". */
  viewerRoles: RoleId[] | null;
  /** Bumped on every mutation so React Query can be invalidated cheaply. */
  revision: number;
  /** The saved changes have been loaded from the server (lib/api/sync.ts). */
  hydrated: boolean;
}

/** A store as it starts: the seeded data, nothing changed yet. */
export function freshStore(): Store {
  return initial();
}

function initial(): Store {
  return {
    acknowledged: new Map(),
    injectedEvents: [],
    pumps: new Map([
      ['MKV-PUMP-DUTY', { mode: 'auto', state: 'running' }],
      ['MKV-PUMP-STANDBY', { mode: 'auto', state: 'ready' }],
    ]),
    ruleEnabled: new Map(),
    ruleEdits: new Map(),
    addedRules: [],
    ruleVersions: [],
    me: null,
    actingAs: 'org-admin',
    addedOrgs: [],
    orgRightEdits: new Map(),
    addedStations: [],
    stationEdits: new Map(),
    sensorTypes: SENSOR_TYPES.map((t) => ({ ...t })),
    addedInstruments: [],
    instrumentEdits: new Map(),
    addedRoles: [],
    recipientGroups: RECIPIENT_GROUPS.map((g) => ({ ...g, memberIds: [...g.memberIds], channels: [...g.channels] })),
    annotations: [],
    maintenance: new Map(),
    audit: [],
    userEdits: new Map(),
    addedUsers: [],
    removedUsers: new Set(),
    viewerRoles: null,
    revision: 0,
    hydrated: false,
  };
}

let store: Store = initial();

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeToData(fn: Listener): () => void {
  return subscribe(fn);
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getStore(): Readonly<Store> {
  return store;
}

/** The only way to change anything. Bumps the revision and notifies subscribers. */
export function mutate(fn: (s: Store) => void): void {
  fn(store);
  store.revision += 1;
  listeners.forEach((l) => l());
}

/**
 * Runs `fn` against another store. Synchronous on purpose: nothing else can run
 * in between, so the server can check a change with the very read functions the
 * screens use (lib/server/state.ts) without disturbing anything.
 */
export function withStore<T>(other: Store, fn: () => T): T {
  const prev = store;
  store = other;
  try {
    return fn();
  } finally {
    store = prev;
  }
}

export function resetStore(): void {
  store = initial();
  listeners.forEach((l) => l());
}

export function getRevision(): number {
  return store.revision;
}

/** A location's name as it stands now — renamed or added under Admin → Stations, or as seeded. */
/** True when the signed-in person may see this station (Admin → Users → Station access). */
export function inScope(id: string): boolean {
  const access = getStore().me?.stationAccess;
  return !access || access === 'all' || access.includes(id as never);
}

/** The stations the signed-in person may see, in corridor order. */
export function scopedStations(): typeof STATIONS {
  return STATIONS.filter((s) => inScope(s.id));
}

export function stationName(id: string): string {
  return getStore().stationEdits.get(id)?.name ?? STATIONS_BY_ID[id as keyof typeof STATIONS_BY_ID]?.name ?? getStore().addedStations.find((s) => s.id === id)?.name ?? id;
}
