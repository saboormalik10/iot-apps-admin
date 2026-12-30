// Sets up the MTS database: indexes and the first administrator accounts.
// Safe to run again: an account that exists is left exactly as it is, and nothing is deleted.
//   node scripts/mts-setup.mjs            (reads .env.local)
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import bcrypt from 'bcryptjs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]),
);
const uri = process.env.MONGODB_URI ?? env.MONGODB_URI;
const dbName = process.env.MONGODB_DB ?? env.MONGODB_DB ?? 'mts';
if (!uri) throw new Error('MONGODB_URI is not set');

// Temporary passwords: each must be changed at the first sign-in.
const ADMINS = [
  { email: 'admin@observator.com', name: 'Hassan (Observator)', password: 'admin_123' },
  { email: 'saboormalik772222@gmail.com', name: 'Saboor Malik' },
  { email: 's.chen@metrotrains.com.au', name: 'Sarah Chen', password: 'm1-preview-d27cf1' },
];

const temp = () => {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(randomBytes(14), (b) => a[b % a.length]).join('') + '7';
};
const initials = (n) => n.split(/\s+/).map((w) => w[0].toUpperCase()).slice(0, 2).join('');

const client = await new MongoClient(uri).connect();
try {
  const db = client.db(dbName);
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('sessions').createIndex({ userId: 1 });
  await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db.collection('audit').createIndex({ t: -1 });
  console.log(`database "${dbName}": indexes ready`);
  for (const a of ADMINS) {
    const exists = await db.collection('users').findOne({ email: a.email });
    if (exists) {
      console.log(`${a.email}: already exists, left unchanged`);
      continue;
    }
    const password = a.password ?? temp();
    await db.collection('users').insertOne({
      _id: `u-${randomBytes(9).toString('base64url')}`,
      email: a.email,
      name: a.name,
      initials: initials(a.name),
      roles: ['administrator'],
      stationAccess: 'all',
      status: 'active',
      passwordHash: await bcrypt.hash(password, 12),
      mustChangePassword: true,
      failedLogins: 0,
      mfa: { enabled: false, required: false },
      createdAt: new Date(),
    });
    await db.collection('audit').insertOne({
      t: new Date(),
      actor: 'Setup',
      action: 'User created',
      detail: `${a.name} — Administrator (temporary password, must change at first sign-in)`,
      category: 'user',
    });
    console.log(`${a.email}: created — temporary password: ${password}`);
  }
  // The four recipient groups, with no members: the demo people are not real accounts.
  const GROUPS = [
    { id: 'ops-controllers', label: 'Ops controllers', description: 'OCC duty controllers, 24/7 roster', channels: ['screen', 'push', 'email'] },
    { id: 'cjc-t', label: 'CJC-T', description: 'Front-of-train patrol coordinators', channels: ['screen', 'push', 'email'] },
    { id: 'maintenance', label: 'Maintenance', description: 'Field technicians — faults and power', channels: ['screen', 'push', 'email'] },
    { id: 'engineering', label: 'Engineering', description: 'Reporting and post-event analysis', channels: ['screen', 'email'] },
  ];
  await db.collection('overlay').createIndex({ rev: 1 });
  await db.collection('tokens').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86_400 });
  await db.collection('outbox').createIndex({ at: -1 });
  await db.collection('readings').createIndex({ stationId: 1, parameter: 1, sensorId: 1, t: 1 });
  await db.collection('pushSubs').createIndex({ userId: 1 });
  await db.collection('deliveries').createIndex({ alertId: 1 });
  for (const g of GROUPS) {
    const _id = `recipientGroup:${g.id}`;
    if (await db.collection('overlay').findOne({ _id })) continue;
    const c = await db.collection('meta').findOneAndUpdate({ _id: 'rev' }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' });
    await db.collection('overlay').insertOne({
      _id, kind: 'recipientGroup', id: g.id, value: { ...g, memberIds: [] }, rev: c.n, updatedAt: new Date(), updatedBy: 'setup',
    });
    console.log(`recipient group "${g.label}": created with no members`);
  }
} finally {
  await client.close();
}
