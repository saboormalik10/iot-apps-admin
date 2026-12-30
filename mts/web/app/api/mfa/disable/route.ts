import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/server/audit';
import { HttpError, requireUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { checkPassword } from '@/lib/server/password';
import { handle } from '@/lib/server/respond';
import type { UserDoc } from '@/lib/server/types';

/** Turns two-factor sign-in off — needs the password, and is refused when an administrator requires it. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { user } = await requireUser(req);
    if (user.mfa.required) throw new HttpError(400, 'required', 'Your administrator requires two-factor sign-in for your account.');
    const { password } = (await req.json().catch(() => ({}))) as { password?: string };
    if (!(await checkPassword(String(password ?? ''), user.passwordHash))) throw new HttpError(400, 'current', 'Your password is not right.');
    await (await db()).collection<UserDoc>('users').updateOne(
      { _id: user._id },
      { $set: { 'mfa.enabled': false }, $unset: { 'mfa.secret': '', 'mfa.recoveryHashes': '', 'mfa.pendingSecret': '' } },
    );
    await audit({ actorId: user._id, actor: user.name, action: 'MFA turned off', detail: user.email, category: 'auth' });
    return NextResponse.json({ ok: true });
  });
}
