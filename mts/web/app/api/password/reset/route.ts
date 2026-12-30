import { NextResponse, type NextRequest } from 'next/server';
import { PASSWORD_HISTORY } from '@/lib/password-rules';
import { audit } from '@/lib/server/audit';
import { HttpError, endSessions } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { sendMail } from '@/lib/server/mail';
import { hashPassword, passwordProblem, usedBefore } from '@/lib/server/password';
import { handle } from '@/lib/server/respond';
import { consumeToken, peekToken } from '@/lib/server/tokens';
import type { UserDoc } from '@/lib/server/types';

/** Choosing a new password from a reset link. Every session is signed out and the person told by email. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { token, password } = (await req.json().catch(() => ({}))) as { token?: string; password?: string };
    const pw = String(password ?? '');
    const problem = passwordProblem(pw);
    if (problem) throw new HttpError(400, 'policy', `The password needs: ${problem.toLowerCase()}.`);
    const users = (await db()).collection<UserDoc>('users');
    const peek = await peekToken('reset', String(token ?? ''));
    const before = peek ? await users.findOne({ _id: peek, status: 'active' }) : null;
    if (!before) throw new HttpError(400, 'expired', 'This reset link has expired or has already been used.');
    if (await usedBefore(pw, [before.passwordHash, ...(before.passwordHistory ?? [])]))
      throw new HttpError(400, 'reused', 'Choose a password you have not used before (not one of your last five).');
    if ((await consumeToken('reset', String(token))) !== before._id)
      throw new HttpError(400, 'expired', 'This reset link has expired or has already been used.');
    const history = [before.passwordHash, ...(before.passwordHistory ?? [])].filter((h): h is string => Boolean(h)).slice(0, PASSWORD_HISTORY);
    await users.updateOne(
      { _id: before._id },
      { $set: { passwordHash: await hashPassword(pw), passwordHistory: history, mustChangePassword: false, failedLogins: 0 }, $unset: { lockedUntil: '' } },
    );
    await endSessions(before._id);
    await audit({ actorId: before._id, actor: before.name, action: 'Password reset', detail: 'From an emailed link; every session signed out', category: 'auth' });
    await sendMail({
      to: before.email,
      kind: 'reset-done',
      subject: 'Your MTS Weather Portal password was changed',
      text: [`Hi ${before.name},`, '', 'Your password was just changed, and every device was signed out.', 'If this was not you, tell the OCC straight away.'].join('\n'),
    });
    return NextResponse.json({ ok: true });
  });
}
