import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/server/audit';
import { publicUser, requireUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { handle } from '@/lib/server/respond';
import type { UserDoc } from '@/lib/server/types';
import { cleanNotify } from '@/lib/server/users';

/** The signed-in person, their permissions and the idle time. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const { user, permissions } = await requireUser(req, { allowPending: true });
    return NextResponse.json(publicUser(user, permissions));
  });
}

/** Your own notification preferences — the one thing on your profile you set yourself. */
export async function PATCH(req: NextRequest) {
  return handle(async () => {
    const { user, permissions } = await requireUser(req);
    const body = (await req.json().catch(() => ({}))) as { notify?: unknown };
    const notify = cleanNotify(body.notify);
    await (await db()).collection<UserDoc>('users').updateOne({ _id: user._id }, { $set: { notify } });
    await audit({
      actorId: user._id,
      actor: user.name,
      action: 'Notification preferences changed',
      detail: `${notify.channels.join(', ') || 'no channels'} · ${notify.severities.join(', ') || 'no severities'}`,
      category: 'user',
    });
    return NextResponse.json(publicUser({ ...user, notify }, permissions));
  });
}
