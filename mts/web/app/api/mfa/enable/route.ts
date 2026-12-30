import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/session-token';
import { audit } from '@/lib/server/audit';
import { HttpError, cookieOptions, requireUser, tokenFor } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { checkCode, newRecoveryCodes, unseal } from '@/lib/server/mfa';
import { handle } from '@/lib/server/respond';
import type { SessionDoc, UserDoc } from '@/lib/server/types';

/** Confirms the authenticator app with its first code; returns eight one-time recovery codes. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { user, session } = await requireUser(req, { allowPending: true });
    if (!user.mfa.pendingSecret) throw new HttpError(400, 'no-setup', 'Start the set-up again.');
    const { code } = (await req.json().catch(() => ({}))) as { code?: string };
    if (!checkCode(String(code ?? '').trim(), unseal(user.mfa.pendingSecret)))
      throw new HttpError(400, 'code', 'That code is not right. Check the time on your phone and try the newest code.');
    const { codes, hashes } = newRecoveryCodes();
    const d = await db();
    await d.collection<UserDoc>('users').updateOne(
      { _id: user._id },
      { $set: { 'mfa.enabled': true, 'mfa.secret': user.mfa.pendingSecret, 'mfa.recoveryHashes': hashes, 'mfa.failures': 0 }, $unset: { 'mfa.pendingSecret': '' } },
    );
    await audit({ actorId: user._id, actor: user.name, action: 'MFA turned on', detail: 'Authenticator app', category: 'auth' });
    const res = NextResponse.json({ recoveryCodes: codes });
    // Set up because it was required at sign-in: that sign-in is now complete.
    if (session.mfaPending) {
      session.mfaPending = false;
      await d.collection<SessionDoc>('sessions').updateOne({ _id: session._id }, { $set: { mfaPending: false } });
      res.cookies.set(SESSION_COOKIE, await tokenFor(session, user), cookieOptions(session.remember ? Math.floor((session.expiresAt.getTime() - Date.now()) / 1000) : undefined));
    }
    return res;
  });
}
