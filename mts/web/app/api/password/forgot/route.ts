import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/server/audit';
import { db } from '@/lib/server/db';
import { appUrl, sendMail } from '@/lib/server/mail';
import { handle } from '@/lib/server/respond';
import { issueToken, recentTokens } from '@/lib/server/tokens';
import type { UserDoc } from '@/lib/server/types';

/**
 * "Forgot your password": a reset link to the address on the account, working
 * once for 30 minutes. The answer is the same whether or not the address has an
 * account, so the form cannot be used to find out who does.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { email } = (await req.json().catch(() => ({}))) as { email?: string };
    const address = String(email ?? '').trim().toLowerCase();
    const user = address ? await (await db()).collection<UserDoc>('users').findOne({ email: address, status: 'active' }) : null;
    // At most three links an hour, so the form cannot flood someone's mailbox.
    if (user && (await recentTokens('reset', user._id)) < 3) {
      const token = await issueToken('reset', user._id, 30);
      await sendMail({
        to: user.email,
        kind: 'reset',
        subject: 'Reset your MTS Weather Portal password',
        text: [
          `Hi ${user.name},`,
          '',
          'Someone asked to reset the password for your MTS Weather Monitoring Portal account.',
          'Choose a new password here:',
          `${appUrl()}/reset-password?token=${token}`,
          '',
          'The link works once and expires in 30 minutes.',
          'If you did not ask for this, ignore this email — your password has not changed.',
        ].join('\n'),
      });
      await audit({ actorId: user._id, actor: user.name, action: 'Password reset requested', detail: user.email, category: 'auth' });
    }
    return NextResponse.json({ ok: true });
  });
}
