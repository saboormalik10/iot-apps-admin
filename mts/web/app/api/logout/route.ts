import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, readSession } from '@/lib/session-token';
import { audit } from '@/lib/server/audit';
import { db } from '@/lib/server/db';
import type { SessionDoc, UserDoc } from '@/lib/server/types';

/** Sign out: the session is ended on the server too, so the cookie is useless if copied. */
export async function POST(req: NextRequest) {
  const claims = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
  const why = req.nextUrl.searchParams.get('why') === 'idle' ? 'idle' : 'signed-out';
  if (claims) {
    try {
      const d = await db();
      await d
        .collection<SessionDoc>('sessions')
        .updateOne({ _id: claims.sid }, { $set: { revokedAt: new Date() } });
      const user = await d.collection<UserDoc>('users').findOne({ _id: claims.uid });
      if (user)
        await audit({
          actorId: user._id,
          actor: user.name,
          action: why === 'idle' ? 'Signed out (inactive)' : 'Signed out',
          detail: user.email,
          category: 'auth',
        });
    } catch (e) {
      console.error('[mts logout]', e);
    }
  }
  const res = new NextResponse(null, {
    status: 303,
    headers: { Location: why === 'idle' ? '/login?idle=1' : '/login?signed-out=1' },
  });
  res.cookies.set(SESSION_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}
