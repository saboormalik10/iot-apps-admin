import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/server/audit';
import { HttpError } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { hashPassword, passwordProblem } from '@/lib/server/password';
import { handle } from '@/lib/server/respond';
import { consumeToken, peekToken } from '@/lib/server/tokens';
import type { UserDoc } from '@/lib/server/types';

/** Accepting an invitation: the person chooses their password and the account becomes active. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { token, password } = (await req.json().catch(() => ({}))) as { token?: string; password?: string };
    const problem = passwordProblem(String(password ?? ''));
    if (problem) throw new HttpError(400, 'policy', `The password needs: ${problem.toLowerCase()}.`);
    // Checked before it is used up, so a weak password does not waste the link.
    if (!(await peekToken('invite', String(token ?? ''))))
      throw new HttpError(400, 'expired', 'This invitation has expired or has already been used. Ask an administrator to send it again.');
    const id = await consumeToken('invite', String(token));
    const users = (await db()).collection<UserDoc>('users');
    const user = id ? await users.findOne({ _id: id, status: 'invited' }) : null;
    if (!user) throw new HttpError(400, 'expired', 'This invitation is no longer valid.');
    await users.updateOne(
      { _id: user._id },
      { $set: { passwordHash: await hashPassword(String(password)), status: 'active', mustChangePassword: false, failedLogins: 0 } },
    );
    await audit({ actorId: user._id, actor: user.name, action: 'Invitation accepted', detail: user.email, category: 'user' });
    return NextResponse.json({ ok: true, email: user.email });
  });
}
