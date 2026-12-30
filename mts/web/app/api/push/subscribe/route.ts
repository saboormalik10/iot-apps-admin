import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/server/audit';
import { HttpError, requireUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import type { PushSubDoc } from '@/lib/server/notify';
import { handle } from '@/lib/server/respond';

/** Turns alerts on for this device: stores the browser's push subscription. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { user } = await requireUser(req);
    const { sub, device } = (await req.json().catch(() => ({}))) as {
      sub?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
      device?: unknown;
    };
    const endpoint = sub?.endpoint;
    if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || endpoint.length > 1000 || typeof sub?.keys?.p256dh !== 'string' || typeof sub?.keys?.auth !== 'string')
      throw new HttpError(400, 'invalid', 'This browser did not give a usable push subscription.');
    const id = createHash('sha256').update(endpoint).digest('hex');
    const name = typeof device === 'string' ? device.slice(0, 80) : 'A device';
    await (await db()).collection<PushSubDoc>('pushSubs').replaceOne(
      { _id: id },
      { userId: user._id, sub: { endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }, device: name, createdAt: new Date() },
      { upsert: true },
    );
    await audit({ actorId: user._id, actor: user.name, action: 'Alerts turned on for a device', detail: name, category: 'user' });
    return NextResponse.json({ ok: true });
  });
}
