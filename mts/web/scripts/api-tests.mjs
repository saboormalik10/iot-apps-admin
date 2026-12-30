// Tests the MTS server end to end, over HTTP, against a TEST database.
//   1. start the portal on the test database:  MONGODB_DB=mts_test npx next dev -p 3012
//   2. node scripts/api-tests.mjs [http://localhost:3012]
// The test database is emptied and refilled on every run; it refuses any database
// whose name does not end in "_test", so the real one can never be touched.
import { readFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';

const BASE = process.argv[2] ?? 'http://localhost:3012';
const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const DB = process.env.TEST_DB ?? 'mts_test';
if (!DB.endsWith('_test')) throw new Error(`Refusing to run against "${DB}": the name must end in _test`);

const client = await new MongoClient(env.MONGODB_URI).connect();
const db = client.db(DB);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  cond ? pass++ : fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !extra ? '' : `  — ${extra}`}`);
};

// ── fixtures ────────────────────────────────────────────────────────────────
const PW = 'Corridor#2026-test';
const user = async (id, over = {}) => ({
  _id: id, email: `${id}@test.local`, name: id, initials: id.slice(0, 2).toUpperCase(),
  roles: ['administrator'], stationAccess: 'all', status: 'active',
  passwordHash: await bcrypt.hash(PW, 4), mustChangePassword: false, failedLogins: 0,
  mfa: { enabled: false, required: false }, createdAt: new Date(), ...over,
});
await db.dropDatabase();
await db.collection('users').insertMany([
  await user('admin'),
  await user('admin2'),
  await user('temp', { passwordHash: await bcrypt.hash('Temp-pass-1', 4), mustChangePassword: true }),
  await user('locky'),
  await user('operator', { roles: ['operator'] }),
  await user('susp', { status: 'suspended' }),
  await user('viewer', { roles: ['viewer'] }),
  await user('scoped', { roles: ['operator'], stationAccess: ['belmore'] }),
  await user('mfauser'),
  await user('needsmfa', { mfa: { enabled: false, required: true } }),
]);
const mailTo = async (to, kind) => {
  for (let i = 0; i < 20; i++) {
    const m = await db.collection('outbox').find({ to, kind }).sort({ at: -1 }).limit(1).next();
    if (m) return m;
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
};
const tokenIn = (mail) => mail?.text.match(/token=([A-Za-z0-9_-]+)/)?.[1];

// ── a tiny cookie-keeping client ────────────────────────────────────────────
const jar = () => {
  let cookie = '';
  const req = async (path, opts = {}) => {
    const r = await fetch(BASE + path, {
      redirect: 'manual', ...opts,
      headers: { ...(opts.headers ?? {}), ...(cookie ? { cookie } : {}) },
    });
    const set = r.headers.get('set-cookie');
    if (set) {
      const v = set.match(/mts_session=([^;]*)/)?.[1];
      if (v !== undefined) cookie = v ? `mts_session=${v}` : '';
    }
    return r;
  };
  const login = (email, password) =>
    req('/api/login', { method: 'POST', body: new URLSearchParams({ email, password, next: '/' }) });
  const json = (path, body) =>
    req(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { req, login, json, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
};
const loc = (r) => r.headers.get('location') ?? '';
const sessions = db.collection('sessions');

// ── signed out ──────────────────────────────────────────────────────────────
{
  const a = jar();
  ok('signed out: /api/me is 401', (await a.req('/api/me')).status === 401);
  const r = await a.req('/alerts');
  ok('signed out: a page goes to sign-in', r.status === 307 && loc(r).includes('/login?next=%2Falerts'), loc(r));
  a.cookie = 'mts_session=eyJhbGciOiJIUzI1NiJ9.eyJzaWQiOiJ4IiwidWlkIjoiYWRtaW4ifQ.forged';
  ok('forged cookie: refused', (await a.req('/api/me')).status === 401);
}

// ── sign in ─────────────────────────────────────────────────────────────────
{
  const a = jar();
  let r = await a.login('admin@test.local', 'wrong-password-1');
  ok('wrong password: back to sign-in with an error', loc(r).startsWith('/login?error=credentials'), loc(r));
  r = await a.login('nobody@test.local', PW);
  ok('unknown email: same error', loc(r).startsWith('/login?error=credentials'), loc(r));
  r = await a.login('ADMIN@test.local', PW);
  ok('right password (any case email): in', r.status === 303 && loc(r) === '/', loc(r));
  const me = await (await a.req('/api/me')).json();
  ok('/api/me: the signed-in person', me.email === 'admin@test.local' && me.permissions.includes('Manage users and roles'), JSON.stringify(me).slice(0, 120));
  ok('/api/me: no secrets sent', !('passwordHash' in me) && !JSON.stringify(me).includes('$2'));
  ok('failed count reset on success', (await db.collection('users').findOne({ _id: 'admin' })).failedLogins === 0);
  const page = await a.req('/alerts');
  ok('signed in: pages open', page.status === 200, String(page.status));
  const op = jar(); await op.login('operator@test.local', PW);
  const opMe = await (await op.req('/api/me')).json();
  ok('operator: no admin permission', !opMe.permissions.includes('Manage users and roles') && opMe.permissions.includes('Acknowledge alerts'));
  r = await jar().login('susp@test.local', PW);
  ok('suspended: refused with its own message', loc(r).includes('error=suspended'), loc(r));
}

// ── lockout ─────────────────────────────────────────────────────────────────
{
  const a = jar();
  let r;
  for (let i = 0; i < 5; i++) r = await a.login('locky@test.local', `wrong-${i}`);
  ok('5 wrong passwords: locked', loc(r).startsWith('/locked?until='), loc(r));
  r = await a.login('locky@test.local', PW);
  ok('locked: even the right password is refused', loc(r).startsWith('/locked?until='), loc(r));
  await db.collection('users').updateOne({ _id: 'locky' }, { $set: { lockedUntil: new Date(Date.now() - 1000) } });
  r = await a.login('locky@test.local', PW);
  ok('after the lock time: right password works', loc(r) === '/', loc(r));
}

// ── temporary password ──────────────────────────────────────────────────────
{
  const a = jar();
  let r = await a.login('temp@test.local', 'Temp-pass-1');
  ok('temporary password: sent to choose one', loc(r).startsWith('/set-password'), loc(r));
  r = await a.req('/alerts');
  ok('temporary password: other pages blocked', r.status === 307 && loc(r).includes('/set-password'), loc(r));
  ok('temporary password: other APIs blocked', (await a.req('/api/state')).status === 403);
  r = await a.json('/api/password', { password: 'short1A!' });
  ok('weak password refused', r.status === 400 && (await r.json()).error === 'policy');
  r = await a.json('/api/password', { password: 'metroLine#20266' });
  ok('common word refused', r.status === 400);
  r = await a.json('/api/password', { password: 'Temp-pass-1' });
  ok('same password refused', r.status === 400);
  r = await a.json('/api/password', { password: 'Corridor#Temp2026' });
  ok('good password saved', r.ok, String(r.status));
  r = await a.req('/alerts');
  ok('after choosing: pages open', r.status === 200, String(r.status));
  const u = await db.collection('users').findOne({ _id: 'temp' });
  ok('history kept, flag cleared', u.mustChangePassword === false && u.passwordHistory?.length === 1);
}

// ── changing a password signs out other devices; history enforced ───────────
{
  const a = jar(), b = jar();
  await a.login('admin2@test.local', PW); await b.login('admin2@test.local', PW);
  let r = await a.json('/api/password', { current: 'nope', password: 'Another#Pass2026' });
  ok('change needs the current password', r.status === 400 && (await r.json()).error === 'current');
  r = await a.json('/api/password', { current: PW, password: 'Another#Pass2026' });
  ok('change with current password', r.ok, String(r.status));
  ok('this device stays signed in', (await a.req('/api/me')).ok);
  ok('the other device is signed out', (await b.req('/api/me')).status === 401);
  r = await a.json('/api/password', { current: 'Another#Pass2026', password: PW });
  ok('an earlier password cannot be reused', r.status === 400 && (await r.json()).error === 'reused');
}

// ── idle timeout and background refresh ─────────────────────────────────────
{
  const a = jar();
  await a.login('admin@test.local', PW);
  const s = await sessions.findOne({ userId: 'admin', revokedAt: { $exists: false } }, { sort: { createdAt: -1 } });
  const fiveAgo = new Date(Date.now() - 5 * 60_000);
  await sessions.updateOne({ _id: s._id }, { $set: { lastActiveAt: fiveAgo } });
  await a.req('/api/me', { headers: { 'x-mts-background': '1' } });
  ok('a background refresh is not activity', (await sessions.findOne({ _id: s._id })).lastActiveAt.getTime() === fiveAgo.getTime());
  await a.req('/api/me');
  ok('a real request is activity', (await sessions.findOne({ _id: s._id })).lastActiveAt > fiveAgo);
  await sessions.updateOne({ _id: s._id }, { $set: { lastActiveAt: new Date(Date.now() - 16 * 60_000) } });
  const r = await a.req('/api/me');
  ok('idle 16 minutes: signed out', r.status === 401 && (await r.json()).error === 'idle');
  ok('idle session is ended on the server', Boolean((await sessions.findOne({ _id: s._id })).revokedAt));
}

// ── sign out ────────────────────────────────────────────────────────────────
{
  const a = jar();
  await a.login('admin@test.local', PW);
  const kept = a.cookie;
  const r = await a.req('/api/logout', { method: 'POST' });
  ok('sign out: to sign-in', loc(r).startsWith('/login?signed-out=1'), loc(r));
  a.cookie = kept;
  ok('a copied cookie is useless after sign-out', (await a.req('/api/me')).status === 401);
}

// ── saving changes (Phase 2) ────────────────────────────────────────────────
{
  const a = jar(); await a.login('admin@test.local', PW);
  const op = jar(); await op.login('operator@test.local', PW);
  const save = (who, ops, audit) => who.json('/api/state', { ops, audit });
  const err = async (r) => (await r.json()).message ?? '';
  const t = 1_800_000_000_000;

  let r = await jar().req('/api/state');
  ok('state: signed out is refused', r.status === 401);
  r = await a.req('/api/state?since=0');
  const first = await r.json();
  ok('state: loads', r.ok && Array.isArray(first.docs), JSON.stringify(first).slice(0, 80));

  // stations
  const station = { name: 'Marrickville Yard', chainage: 'MSW 6.480–6.690', track: 'both', loggerId: 'MKV-01' };
  r = await save(a, [{ kind: 'stationEdit', id: 'marrickville', value: station }], { action: 'Station edited', detail: 'rename', category: 'station' });
  ok('station rename saved', r.ok, await r.clone().text());
  r = await save(op, [{ kind: 'stationEdit', id: 'marrickville', value: station }]);
  ok('operator may not edit stations', r.status === 403);
  r = await save(a, [{ kind: 'stationEdit', id: 'canterbury', value: { ...station, name: 'Marrickville Yard', loggerId: 'CAN-01' } }]);
  ok('duplicate station name refused', r.status === 400 && /already has this name/.test(await err(r)));
  r = await save(a, [{ kind: 'stationEdit', id: 'canterbury', value: { name: 'Canterbury', track: 'both', loggerId: 'XYZ-01' } }]);
  ok('live station logger cannot change', r.status === 400 && /cannot be changed/.test(await err(r)));
  r = await save(a, [{ kind: 'stationEdit', id: 'nowhere', value: station }]);
  ok('unknown station refused', r.status === 400);
  r = await save(a, [{ kind: 'stationEdit', id: 'campsie', value: { name: 'Campsie', track: 'both', loggerId: 'CAM-01', gps: { lat: 200, lng: 1 } } }]);
  ok('GPS out of range refused', r.status === 400);

  // added station, then a sensor on it (the server sees the first change)
  r = await save(a, [{ kind: 'addedStation', id: 'st-testabcd1234', value: { name: 'Hurlstone Park', loggerId: 'hlp-01', track: 'both', measures: ['rain'], createdAt: t, createdBy: 'someone else' } }]);
  const added = (await r.json()).docs?.[0];
  ok('station added; who and number set by the server', r.ok && added?.value.createdBy === 'admin' && added?.value.loggerId === 'HLP-01' && added?.value.ordinal === 8, JSON.stringify(added?.value ?? {}).slice(0, 160));

  // sensor types
  r = await save(a, [{ kind: 'sensorType', id: 'type-laser0001', value: { name: 'Laser rain sensor', kind: 'rain', model: 'Ott Parsivel2', code: 'OTT' } }]);
  ok('sensor type added', r.ok);
  r = await save(a, [{ kind: 'sensorType', id: 'type-laser0002', value: { name: 'rain gauge', kind: 'rain', model: 'x', code: 'X' } }]);
  ok('duplicate type name refused', r.status === 400);
  r = await save(a, [{ kind: 'sensorType', id: 'rain', deleted: true }]);
  ok('type in use cannot be removed', r.status === 400 && /in use/.test(await err(r)));

  // sensors
  const sensor = (over = {}) => ({ sensorId: 'MKV-RIMCO-02', locationId: 'marrickville', loggerId: 'MKV-01', typeId: 'rain', name: 'Rain gauge 2', serial: 'R2', installedAt: t, ...over });
  r = await save(a, [{ kind: 'addedInstrument', id: 'MKV-RIMCO-02', value: sensor() }]);
  ok('second rain gauge added', r.ok, await r.clone().text());
  r = await save(a, [{ kind: 'addedInstrument', id: 'MKV-RIMCO-03', value: sensor({ sensorId: 'MKV-RIMCO-03', name: 'rain gauge 2' }) }]);
  ok('same sensor name at a station refused', r.status === 400 && /already has a sensor/.test(await err(r)));
  r = await save(a, [{ kind: 'addedInstrument', id: 'MKV-RIMCO-02', value: sensor({ name: 'Rain gauge 3' }) }]);
  ok('same sensor ID refused', r.status === 400);
  r = await save(a, [{ kind: 'addedInstrument', id: 'HLP-RIMCO-01', value: sensor({ sensorId: 'HLP-RIMCO-01', locationId: 'st-testabcd1234', loggerId: 'HLP-01', name: 'Rain gauge' }) }]);
  ok('sensor on the added station', r.ok, await r.clone().text());
  r = await save(a, [{ kind: 'instrumentEdit', id: 'MKV-RIMCO-02', value: { status: 'in-service', name: 'Rain gauge — east' } }]);
  ok('sensor put in service and renamed', r.ok);
  r = await save(a, [{ kind: 'instrumentEdit', id: 'MKV-RIMCO-02', value: { passwordHash: 'x' } }]);
  ok('unknown sensor field refused', r.status === 400);

  // all-or-nothing
  r = await save(a, [
    { kind: 'sensorType', id: 'type-batch0001', value: { name: 'Batch type', kind: 'wind', model: 'W', code: 'W' } },
    { kind: 'stationEdit', id: 'nowhere', value: station },
  ]);
  const after = await (await a.req('/api/state?since=0')).json();
  ok('a refused set saves nothing', r.status === 400 && !after.docs.some((d) => d.id === 'type-batch0001'));

  // rules and their versions
  r = await save(a, [{ kind: 'ruleEdit', id: 'rain-intensity', value: { value: 30 } }, { kind: 'ruleVersion', id: 'next', value: { at: t, summary: 'value changed', changes: [] } }]);
  const v1 = (await r.json()).docs?.find((d) => d.kind === 'ruleVersion');
  r = await save(a, [{ kind: 'ruleEnabled', id: 'wind-extreme', value: true }, { kind: 'ruleVersion', id: 'next', value: { at: t, summary: 'enabled', changes: [] } }]);
  const v2 = (await r.json()).docs?.find((d) => d.kind === 'ruleVersion');
  ok('rule versions numbered by the server, in order', v1 && v2 && v2.value.version === v1.value.version + 1 && v1.value.by === 'admin', `${v1?.value.version} ${v2?.value.version}`);
  r = await save(a, [{ kind: 'ruleEdit', id: 'rain-intensity', value: { severity: 'panic' } }]);
  ok('invalid rule value refused', r.status === 400);
  r = await save(op, [{ kind: 'ruleEdit', id: 'rain-intensity', value: { value: 1 } }]);
  ok('operator may not change rules', r.status === 403);

  // recipients
  r = await save(a, [{ kind: 'recipientGroup', id: 'ops-controllers', value: { label: 'Ops controllers', memberIds: [], channels: ['email'] } }]);
  ok('group without members refused', r.status === 400);
  r = await save(a, [{ kind: 'recipientGroup', id: 'ops-controllers', value: { label: 'Ops controllers', memberIds: ['operator'], channels: ['email', 'fax'] } }]);
  ok('group saved, unknown channel dropped', r.ok && (await r.json()).docs[0].value.channels.join() === 'email');

  // acknowledgements: the server says who
  r = await save(op, [{ kind: 'ack', id: 'evt-rain-alert', value: { by: 'Someone Else', at: t } }], { action: 'Alert acknowledged', detail: 'x', category: 'alert' });
  ok('operator acknowledges; name set by the server', r.ok && (await r.json()).docs[0].value.by === 'operator');
  r = await save(op, [{ kind: 'maintenance', id: 'belmore', value: { since: t, reason: 'test' } }]);
  ok('operator may not start maintenance mode', r.status === 403);

  // refresh since a revision
  const all = await (await a.req('/api/state?since=0')).json();
  const newer = await (await a.req(`/api/state?since=${all.rev - 1}`)).json();
  ok('refresh returns only newer changes', newer.docs.length === 1 && newer.rev === all.rev);

  const auditRows = await db.collection('audit').find({ action: 'Alert acknowledged' }).toArray();
  ok('audit: written with the real actor', auditRows.some((x) => x.actor === 'operator'));
  r = await op.req('/api/audit');
  ok('audit list: operator may not read it', r.status === 403);
  r = await a.req('/api/audit');
  ok('audit list: administrator reads it', r.ok && (await r.json()).length > 5);
}

// ── Phase 3: users, invitations, reset, MFA, roles, station access ───────────
{
  const a = jar(); await a.login('admin@test.local', PW);
  const patch = (j, path, body) => j.req(path, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  // users
  let r = await a.json('/api/users', { name: 'New Person', email: 'New.Person@test.local', roles: ['operator'], stationAccess: ['belmore', 'marrickville'] });
  const created = await r.json();
  ok('invite: user created as invited', r.ok && created.status === 'invited' && created.email === 'new.person@test.local', JSON.stringify(created).slice(0, 160));
  r = await a.json('/api/users', { name: 'Dup', email: 'new.person@test.local', roles: ['operator'], stationAccess: 'all' });
  ok('invite: duplicate email refused', r.status === 400);
  r = await a.json('/api/users', { name: 'No role', email: 'norole@test.local', roles: ['god'], stationAccess: 'all' });
  ok('invite: unknown role refused', r.status === 400);
  const op = jar(); await op.login('operator@test.local', PW);
  r = await op.json('/api/users', { name: 'X', email: 'x@test.local', roles: ['operator'], stationAccess: 'all' });
  ok('operator may not add users', r.status === 403);
  r = await op.req('/api/users');
  ok('operator may not list users', r.status === 403);
  const list = await (await a.req('/api/users')).json();
  ok('user list has no secrets', list.length >= 10 && !JSON.stringify(list).includes('passwordHash') && !JSON.stringify(list).includes('$2'));

  // accept the invitation
  const invite = await mailTo('new.person@test.local', 'invite');
  const tok = tokenIn(invite);
  ok('invite: email written with a link', Boolean(tok) && invite.text.includes('/accept-invite?token='));
  r = await jar().req(`/api/invite/check?token=${tok}`);
  ok('invite: link checks out', r.ok);
  const n = jar();
  r = await n.json('/api/invite/accept', { token: tok, password: 'short' });
  ok('invite: weak password refused', r.status === 400);
  r = await n.json('/api/invite/accept', { token: tok, password: 'Brand-new#Pass26' });
  ok('invite: accepted', r.ok);
  r = await n.login('new.person@test.local', 'Brand-new#Pass26');
  ok('invite: sign in with the chosen password', loc(r) === '/' && (await n.req('/api/me')).ok, loc(r));
  r = await jar().json('/api/invite/accept', { token: tok, password: 'Brand-new#Pass27' });
  ok('invite: link works only once', r.status === 400);
  ok('invited user now active', (await db.collection('users').findOne({ email: 'new.person@test.local' })).status === 'active');

  // edit, last-admin guard, suspend, remove
  const nid = created.id;
  r = await patch(a, `/api/users/${nid}`, { roles: ['viewer'] });
  ok('edit: role changed', r.ok && (await r.json()).roles.join() === 'viewer');
  r = await patch(a, '/api/users/admin', { roles: ['operator'] });
  ok('you cannot drop your own admin role', r.status === 400);
  r = await a.json(`/api/users/${nid}`, { action: 'suspend' });
  ok('suspend: done', r.ok);
  ok('suspend: their session ended', (await n.req('/api/me')).status === 401);
  r = await a.json('/api/users/admin', { action: 'suspend' });
  ok('you cannot suspend yourself', r.status === 400);
  r = await a.json(`/api/users/${nid}`, { action: 'reinstate' });
  ok('reinstate: done', r.ok);
  r = await a.json(`/api/users/${nid}`, { action: 'remove' });
  const removed = await db.collection('users').findOne({ _id: nid });
  ok('remove: kept for the audit trail, email freed', r.ok && removed.status === 'removed' && removed.email !== 'new.person@test.local');
  r = await n.login('new.person@test.local', 'Brand-new#Pass26');
  ok('removed user cannot sign in', loc(r).includes('error='), loc(r));

  // unlock
  for (let i = 0; i < 5; i++) await jar().login('locky@test.local', `wrong-${i}`);
  r = await a.json('/api/users/locky', { action: 'unlock' });
  r = await jar().login('locky@test.local', PW);
  ok('unlock: can sign in again', loc(r) === '/', loc(r));

  // forgot / reset password
  const f = jar();
  r = await f.json('/api/password/forgot', { email: 'nobody@test.local' });
  const r2 = await f.json('/api/password/forgot', { email: 'admin2@test.local' });
  ok('forgot: same answer for unknown email', r.status === r2.status && r.ok);
  const reset = tokenIn(await mailTo('admin2@test.local', 'reset'));
  ok('forgot: reset email written', Boolean(reset));
  const before = jar(); await before.login('admin2@test.local', 'Another#Pass2026');
  r = await f.json('/api/password/reset', { token: reset, password: 'Another#Pass2026' });
  ok('reset: a recent password refused', r.status === 400);
  r = await f.json('/api/password/reset', { token: reset, password: 'Reset#Pass-2026x' });
  ok('reset: new password set', r.ok);
  ok('reset: other sessions ended', (await before.req('/api/me')).status === 401);
  r = await jar().login('admin2@test.local', 'Reset#Pass-2026x');
  ok('reset: sign in with the new password', loc(r) === '/', loc(r));
  r = await f.json('/api/password/reset', { token: reset, password: 'Reset#Pass-2026y' });
  ok('reset: link works only once', r.status === 400);

  // MFA: set up, sign in with a code, recovery code, lockout
  const m = jar(); await m.login('mfauser@test.local', PW);
  r = await m.json('/api/mfa/setup', {});
  const setup = await r.json();
  ok('mfa: set-up gives a QR code and key', r.ok && setup.qr.startsWith('data:image') && setup.secret.length >= 16);
  r = await m.json('/api/mfa/enable', { code: '000000' });
  ok('mfa: wrong first code refused', r.status === 400);
  r = await m.json('/api/mfa/enable', { code: authenticator.generate(setup.secret) });
  const { recoveryCodes } = await r.json();
  ok('mfa: turned on, 8 recovery codes', r.ok && recoveryCodes.length === 8);
  const doc = await db.collection('users').findOne({ _id: 'mfauser' });
  ok('mfa: secret stored sealed, codes hashed', doc.mfa.enabled && !String(doc.mfa.secret).includes(setup.secret) && !doc.mfa.recoveryHashes.includes(recoveryCodes[0]));
  const m2 = jar();
  r = await m2.login('mfauser@test.local', PW);
  ok('mfa: sign-in asks for the code', loc(r).startsWith('/mfa'), loc(r));
  ok('mfa: pending session cannot read data', (await m2.req('/api/state?since=0')).status === 403);
  ok('mfa: pending session cannot open pages', loc(await m2.req('/alerts')).startsWith('/mfa'));
  r = await m2.json('/api/mfa/verify', { code: authenticator.generate(setup.secret) });
  ok('mfa: right code lets you in', r.ok && (await m2.req('/api/state?since=0')).ok);
  const m3 = jar(); await m3.login('mfauser@test.local', PW);
  r = await m3.json('/api/mfa/verify', { code: recoveryCodes[0] });
  ok('mfa: a recovery code works', r.ok);
  const m4 = jar(); await m4.login('mfauser@test.local', PW);
  r = await m4.json('/api/mfa/verify', { code: recoveryCodes[0] });
  ok('mfa: a recovery code works only once', r.status === 400);
  r = await m.json('/api/mfa/disable', { password: 'wrong' });
  ok('mfa: turning off needs the password', r.status === 400);
  r = await m.json('/api/mfa/disable', { password: PW });
  ok('mfa: turned off', r.ok && !(await db.collection('users').findOne({ _id: 'mfauser' })).mfa.enabled);
  const m5 = jar();
  r = await m5.login('needsmfa@test.local', PW);
  ok('mfa required: sign-in goes to set-up', loc(r).startsWith('/mfa'), loc(r));
  r = await m5.json('/api/mfa/setup', {});
  ok('mfa required: set-up allowed while pending', r.ok);
  r = await m5.json('/api/mfa/disable', { password: PW });
  ok('mfa required: cannot be turned off', r.status !== 200);
  const m6 = jar(); await m6.login('mfauser@test.local', PW);
  await m.json('/api/mfa/setup', {}).then(async (x) => {
    const s2 = await x.json();
    await m.json('/api/mfa/enable', { code: authenticator.generate(s2.secret) });
  });
  const m7 = jar(); await m7.login('mfauser@test.local', PW);
  for (let i = 0; i < 5; i++) r = await m7.json('/api/mfa/verify', { code: '123456' });
  ok('mfa: 5 wrong codes lock the account', r.status === 423);

  // your own notification preferences
  r = await patch(op, '/api/me', { notify: { channels: ['email', 'fax'], severities: ['alert'] } });
  ok('notify: saved, unknown channel dropped', r.ok && (await r.json()).notify.channels.join() === 'email');

  // roles and station access
  const v = jar(); await v.login('viewer@test.local', PW);
  const t = Date.now();
  r = await v.json('/api/state', { ops: [{ kind: 'ack', id: 'evt-rain-alert', value: { by: '', at: t, locationId: 'marrickville' } }] });
  ok('viewer may not acknowledge', r.status === 403);
  r = await v.json('/api/state', { ops: [{ kind: 'stationEdit', id: 'belmore', value: { name: 'X', loggerId: 'X', chainage: 'X', track: 'up' } }] });
  ok('viewer may not edit stations', r.status === 403);
  const sc = jar(); await sc.login('scoped@test.local', PW);
  r = await sc.json('/api/state', { ops: [{ kind: 'maintenance', id: 'marrickville', value: { since: t, reason: 'x' } }] });
  ok('station access: refused outside it', r.status === 403);
  r = await sc.json('/api/state', { ops: [{ kind: 'ack', id: 'evt-x-belmore', value: { by: '', at: t, locationId: 'belmore' } }] });
  ok('station access: allowed inside it', r.ok, await r.clone().text());
  r = await sc.json('/api/state', { ops: [{ kind: 'ack', id: 'evt-x-mkv', value: { by: '', at: t, locationId: 'marrickville' } }] });
  ok('station access: acknowledge outside it refused', r.status === 403);

  // a custom role takes effect at once
  r = await a.json('/api/state', { ops: [{ kind: 'role', id: 'custom-acker1', value: { name: 'Acker', permissions: ['View all dashboards and history', 'Acknowledge alerts'] } }] });
  ok('custom role saved', r.ok, await r.clone().text());
  await patch(a, '/api/users/viewer', { roles: ['custom-acker1'] });
  r = await v.json('/api/state', { ops: [{ kind: 'ack', id: 'evt-rain-alert', value: { by: '', at: t, locationId: 'marrickville' } }] });
  ok('role change applies without signing in again', r.ok, await r.clone().text());
}

// ── Phase 4: readings in, the engine, alert delivery, devices ───────────────
{
  const a = jar(); await a.login('admin@test.local', PW);
  const op = jar(); await op.login('operator@test.local', PW);
  const post = (path, body, token) =>
    fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

  let r = await post('/api/ingest', { readings: [] });
  ok('ingest: no token refused', r.status === 401);
  r = await post('/api/ingest', { readings: [] }, 'wrong-token');
  ok('ingest: wrong token refused', r.status === 401);

  // 1 mm a minute at Marrickville for 40 minutes: past the 1-hour rule (30 mm after the earlier edit)
  const now = Math.floor(Date.now() / 60000) * 60000;
  const tips = Array.from({ length: 40 }, (_, i) => ({ logger: 'MKV-01', sensor: 'MKV-RIMCO-01', parameter: 'rainfall', t: new Date(now - (45 - i) * 60000).toISOString(), value: 1 }));
  const junk = [
    { logger: 'NOPE-01', parameter: 'rainfall', t: new Date(now).toISOString(), value: 1 },
    { logger: 'MKV-01', parameter: 'rainbow', t: new Date(now).toISOString(), value: 1 },
    { logger: 'MKV-01', parameter: 'rainfall', t: 'yesterday', value: 1 },
    { logger: 'MKV-01', parameter: 'rainfall', t: new Date(now + 3600000).toISOString(), value: 1 },
    { logger: 'MKV-01', parameter: 'rainfall', t: new Date(now).toISOString(), value: 'lots' },
  ];
  r = await post('/api/ingest', { readings: [...tips, ...junk] }, env.INGEST_TOKEN);
  const res = await r.json();
  ok('ingest: readings stored', r.ok && res.accepted === 40, JSON.stringify(res).slice(0, 300));
  ok('ingest: bad readings rejected with reasons', res.rejected?.length === 5 && res.rejected.every((x) => x.why), JSON.stringify(res.rejected));
  ok('engine: the 1-hour rain rule raised an alert', res.alerts?.some((x) => x.id.startsWith('eng-rain-intensity-marrickville') && x.severity === 'alert'), JSON.stringify(res.alerts));
  const st = await (await a.req('/api/state?since=0')).json();
  const ev = st.docs.find((d) => d.kind === 'engineEvent' && d.id.startsWith('eng-rain-intensity-marrickville'));
  ok('engine: the alert reaches the portal', Boolean(ev) && ev.value.message.includes('CJC-T') && ev.value.locationId === 'marrickville');
  const mail = await mailTo('operator@test.local', 'alert');
  ok('delivery: emailed to the recipient group', Boolean(mail) && mail.subject.startsWith('ALERT') && mail.text.includes('/alerts/eng-rain-intensity'), mail?.subject);
  const dl = await db.collection('deliveries').findOne({ alertId: ev?.id });
  ok('delivery: recorded', Boolean(dl) && dl.rows.some((x) => x.channel === 'email' && x.ok));

  r = await post('/api/ingest', { readings: tips }, env.INGEST_TOKEN);
  const again = await r.json();
  ok('ingest: the same readings twice are stored once, no new alert', again.duplicates === 40 && again.accepted === 0 && again.alerts.length === 0, JSON.stringify(again).slice(0, 200));
  r = await post('/api/engine/run', {}, env.INGEST_TOKEN);
  const run = await r.json();
  ok('engine run: no repeat of the same alert', r.ok && run.alerts.length === 0, JSON.stringify(run));
  r = await a.json('/api/state', { ops: [{ kind: 'engineEvent', id: 'eng-fake', value: { id: 'eng-fake' } }] });
  ok('nobody can fake an engine alert', r.status === 403);

  // test alerts
  r = await a.json('/api/alerts/test', { groupId: 'ops-controllers' });
  const test = await r.json();
  ok('test alert: sent by the real path', r.ok && test.rows.some((x) => x.name === 'operator' && x.channel === 'email' && x.ok), JSON.stringify(test));
  const tmail = await mailTo('operator@test.local', 'alert-test');
  ok('test alert: email says it is a test', Boolean(tmail) && tmail.subject.startsWith('[TEST]'));
  r = await op.json('/api/alerts/test', { groupId: 'ops-controllers' });
  ok('test alert: operator may not send one', r.status === 403);
  r = await a.json('/api/alerts/test', { groupId: 'nope' });
  ok('test alert: unknown group refused', r.status === 400);

  // devices
  r = await a.req('/api/push/key');
  ok('push: public key given', r.ok && ((await r.json()).key ?? '').length > 60);
  r = await op.json('/api/push/subscribe', { sub: { endpoint: 'http://insecure', keys: {} } });
  ok('push: bad subscription refused', r.status === 400);
  r = await op.json('/api/push/subscribe', { sub: { endpoint: 'https://push.invalid/abc', keys: { p256dh: 'x', auth: 'y' } }, device: 'Test browser' });
  ok('push: subscription stored', r.ok && (await db.collection('pushSubs').countDocuments({ userId: 'operator' })) === 1);
  await db.collection('overlay').updateOne({ _id: 'recipientGroup:ops-controllers' }, { $set: { 'value.channels': ['email', 'push'] } });
  r = await a.json('/api/alerts/test', { groupId: 'ops-controllers' });
  const withPush = await r.json();
  ok('push: a broken device does not stop the email', r.ok && withPush.rows.some((x) => x.channel === 'email' && x.ok), JSON.stringify(withPush));
  r = await op.json('/api/push/unsubscribe', { endpoint: 'https://push.invalid/abc' });
  ok('push: unsubscribed', r.ok && (await db.collection('pushSubs').countDocuments({ userId: 'operator' })) === 0);
  ok('manifest served', (await fetch(BASE + '/manifest.webmanifest')).ok);
  ok('service worker served', (await fetch(BASE + '/sw.js')).ok);
}

// ── audit trail ─────────────────────────────────────────────────────────────
{
  const actions = new Set((await db.collection('audit').find().toArray()).map((e) => e.action));
  for (const a of ['Signed in', 'Sign-in failed', 'Account locked', 'Password changed', 'Signed out'])
    ok(`audit: "${a}" recorded`, actions.has(a));
}

await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
