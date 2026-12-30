import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { handle } from '@/lib/server/respond';

/** Turns alerts off for this device. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { user } = await requireUser(req);
    const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
    if (typeof endpoint === 'string')
      await (await db()).collection('pushSubs').deleteOne({ _id: createHash('sha256').update(endpoint).digest('hex') as never, userId: user._id });
    return NextResponse.json({ ok: true });
  });
}
