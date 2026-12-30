import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/session-token';
import { audit } from '@/lib/server/audit';
import { HttpError, cookieOptions, requireUser, tokenFor } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { PASSWORD_HISTORY } from '@/lib/password-rules';
import { checkPassword, hashPassword, passwordProblem, usedBefore } from '@/lib/server/password';
import { handle } from '@/lib/server/respond';
import type { SessionDoc, UserDoc } from '@/lib/server/types';

/**
 * Change your own password: from Settings (needs the current one), or the first
 * time after signing in with a temporary one. Every other session of yours is
 * signed out.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { user, session } = await requireUser(req, { allowPending: true });
    if (session.mfaPending) throw new HttpError(403, 'mfa-required');
    const body = (await req.json().catch(() => ({}))) as { current?: string; password?: string };
    const password = String(body.password ?? '');
    if (!user.mustChangePassword && !(await checkPassword(String(body.current ?? ''), user.passwordHash)))
      throw new HttpError(400, 'current', 'Your current password is not right.');
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, 'policy', `The password needs: ${problem.toLowerCase()}.`);
    if (await usedBefore(password, [user.passwordHash, ...(user.passwordHistory ?? [])]))
      throw new HttpError(400, 'reused', 'Choose a password you have not used before (not one of your last five).');

    const d = await db();
    const updated = { ...user, passwordHash: await hashPassword(password), mustChangePassword: false };
    const history = [user.passwordHash, ...(user.passwordHistory ?? [])]
      .filter((h): h is string => Boolean(h))
      .slice(0, PASSWORD_HISTORY);
    await d
      .collection<UserDoc>('users')
      .updateOne(
        { _id: user._id },
        { $set: { passwordHash: updated.passwordHash, passwordHistory: history, mustChangePassword: false } },
      );
    await d
      .collection<SessionDoc>('sessions')
      .updateMany(
        { userId: user._id, _id: { $ne: session._id }, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } },
      );
    await audit({
      actorId: user._id,
      actor: user.name,
      action: 'Password changed',
      detail: user.mustChangePassword ? 'Temporary password replaced at first sign-in' : 'Changed in Settings',
      category: 'auth',
    });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(
      SESSION_COOKIE,
      await tokenFor(session, updated),
      cookieOptions(session.remember ? Math.floor((session.expiresAt.getTime() - Date.now()) / 1000) : undefined),
    );
    return res;
  });
}
