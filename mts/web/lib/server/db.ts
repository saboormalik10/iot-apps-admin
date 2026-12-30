import 'server-only';
import { MongoClient, type Db } from 'mongodb';

/**
 * The MTS database (MongoDB Atlas, its own cluster — nothing to do with the
 * iot-apps database). One client per server process: on Vercel a warm function
 * reuses it instead of opening a connection on every request.
 */

const globalRef = globalThis as unknown as { __mtsMongo?: Promise<MongoClient> };

function client(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  globalRef.__mtsMongo ??= new MongoClient(uri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 10_000,
  })
    .connect()
    .catch((e) => {
      // A failed connect must not be cached for the life of the process.
      globalRef.__mtsMongo = undefined;
      throw e;
    });
  return globalRef.__mtsMongo;
}

let indexed: Promise<void> | undefined;

export async function db(): Promise<Db> {
  const d = (await client()).db(process.env.MONGODB_DB || 'mts');
  // The indexes are made once per process, in the background: `yarn setup:db`
  // creates them on a new database, so no request waits for them. One that does
  // not finish in time is tried again on a later request rather than left
  // hanging — a stuck index build once held every request behind it.
  indexed ??= Promise.race([
    ensureIndexes(d),
    new Promise<void>((_, fail) => setTimeout(() => fail(new Error('index set-up timed out')), 20_000).unref?.()),
  ]).catch((e) => {
    console.error('[mts db] indexes:', (e as Error).message);
    indexed = undefined;
  });
  return d;
}

async function ensureIndexes(d: Db): Promise<void> {
  await Promise.all([
    d.collection('users').createIndex({ email: 1 }, { unique: true }),
    d.collection('sessions').createIndex({ userId: 1 }),
    // Expired sessions are removed by MongoDB itself.
    d.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d.collection('audit').createIndex({ t: -1 }),
    d.collection('overlay').createIndex({ rev: 1 }),
    // Used and expired links are removed by MongoDB a day after they expire.
    d.collection('tokens').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86_400 }),
    d.collection('outbox').createIndex({ at: -1 }),
    // The engine reads one sensor's readings over a time range.
    d.collection('readings').createIndex({ stationId: 1, parameter: 1, sensorId: 1, t: 1 }),
    d.collection('pushSubs').createIndex({ userId: 1 }),
    d.collection('deliveries').createIndex({ alertId: 1 }),
  ]);
}
