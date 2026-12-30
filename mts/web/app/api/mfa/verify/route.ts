import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/session-token';
import { audit } from '@/lib/server/audit';
import { HttpError, LOCK_AFTER, LOCK_MINUTES, cookieOptions, endSessions, requireUser, tokenFor } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { checkCode, unseal, spendRecoveryCode } from '@/lib/server/mfa';
import { handle } from '@/lib/server/respond';
import type { SessionDoc, UserDoc } from '@/lib/server/types';

/**
 * The second step of signing in: the authenticator code, or a recovery code.
 * Five wrong codes lock the account like five wrong passwords.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { user, session } = await requireUser(req, { allowPending: true });
    if (!session.mfaPending || !user.mfa.enabled || !user.mfa.secret) throw new HttpError(400, 'not-pending', 'No code is needed.');
    const { code } = (await req.json().catch(() => ({}))) as { code?: string };
    const given = String(code ?? '').trim();
    const d = await db();
    const users = d.collection<UserDoc>('users');
    let recovery: string[] | null = null;
    const ok = checkCode(given, unseal(user.mfa.secret)) || (recovery = spendRecoveryCode(given, user.mfa.recoveryHashes ?? [])) !== null;
    if (!ok) {
      const failures = (user.mfa.failures ?? 0) + 1;
      if (failures >= LOCK_AFTER) {
        const until = new Date(Date.now() + LOCK_MINUTES * 60_000);
        await users.updateOne({ _id: user._id }, { $set: { lockedUntil: until, 'mfa.failures': 0 } });
        await endSessions(user._id);
        await audit({ actorId: user._id, actor: user.name, action: 'Account locked', detail: `${LOCK_AFTER} wrong authenticator codes in a row`, category: 'auth' });
        throw new HttpError(423, 'locked', String(until.getTime()));
      }
      await users.updateOne({ _id: user._id }, { $set: { 'mfa.failures': failures } });
      await audit({ actorId: user._id, actor: user.name, action: 'MFA code wrong', detail: `${failures} of ${LOCK_AFTER}`, category: 'auth' });
      throw new HttpError(400, 'code', 'That code is not right. Try the newest one.');
    }
    await users.updateOne({ _id: user._id }, { $set: { 'mfa.failures': 0, ...(recovery ? { 'mfa.recoveryHashes': recovery } : {}) } });
    await d.collection<SessionDoc>('sessions').updateOne({ _id: session._id }, { $set: { mfaPending: false } });
    session.mfaPending = false;
    await audit({ actorId: user._id, actor: user.name, action: 'Signed in with MFA', detail: recovery ? `Recovery code used — ${recovery.length} left` : 'Authenticator code', category: 'auth' });
    const res = NextResponse.json({ ok: true, recoveryLeft: recovery ? recovery.length : undefined, mustChangePassword: user.mustChangePassword });
    res.cookies.set(SESSION_COOKIE, await tokenFor(session, user), cookieOptions(session.remember ? Math.floor((session.expiresAt.getTime() - Date.now()) / 1000) : undefined));
    return res;
  });
}
