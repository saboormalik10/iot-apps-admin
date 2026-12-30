import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, safeNext } from '@/lib/session-token';
import { audit } from '@/lib/server/audit';
import { LOCK_AFTER, LOCK_MINUTES, cookieOptions, createSession } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { checkPassword } from '@/lib/server/password';
import type { UserDoc } from '@/lib/server/types';

/**
 * Sign in. A plain form post, so it works before any script has loaded.
 *
 * Order: the Cloudflare check first (a bot never gets as far as a password
 * compare), then the lock, then the password. Five wrong passwords in a row lock
 * the account for 15 minutes, and every failure and lock is in the audit trail.
 */
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  const next = safeNext(String(form.get('next') ?? '/'));
  const remember = form.get('remember') === 'on';

  const back = (error: string) => {
    const q = new URLSearchParams({ error });
    if (next !== '/') q.set('next', next);
    if (email) q.set('email', email);
    return seeOther(`/login?${q}`);
  };
  const slow = () => new Promise((r) => setTimeout(r, 600));

  if (!(await humanCheck(String(form.get('cf-turnstile-response') ?? ''), req))) return back('human');

  let users;
  try {
    users = (await db()).collection<UserDoc>('users');
  } catch (e) {
    console.error('[mts login] database', e);
    return back('server');
  }
  const user = email ? await users.findOne({ email, status: { $ne: 'removed' } }) : null;

  if (user?.lockedUntil && user.lockedUntil.getTime() > Date.now())
    return seeOther(`/locked?until=${user.lockedUntil.getTime()}`);

  const ok = await checkPassword(password, user?.passwordHash);
  if (!user || !ok) {
    await slow();
    if (user) {
      const failed = (user.failedLogins ?? 0) + 1;
      const lock = failed >= LOCK_AFTER;
      const lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60_000);
      await users.updateOne(
        { _id: user._id },
        { $set: lock ? { failedLogins: 0, lockedUntil } : { failedLogins: failed } },
      );
      await audit({
        actorId: user._id,
        actor: user.name,
        action: lock ? 'Account locked' : 'Sign-in failed',
        detail: lock
          ? `${LOCK_AFTER} wrong passwords in a row — locked for ${LOCK_MINUTES} minutes`
          : `Wrong password (${failed} of ${LOCK_AFTER})`,
        category: 'auth',
      });
      if (lock) return seeOther(`/locked?until=${lockedUntil.getTime()}`);
    }
    return back('credentials');
  }
  if (user.status === 'suspended') return back('suspended');
  if (user.status !== 'active') return back('credentials');

  await users.updateOne(
    { _id: user._id },
    { $set: { failedLogins: 0, lastLoginAt: new Date() }, $unset: { lockedUntil: '' } },
  );
  const { token, maxAge } = await createSession(user, remember);
  await audit({ actorId: user._id, actor: user.name, action: 'Signed in', detail: user.email, category: 'auth' });

  const to = user.mfa.enabled || user.mfa.required
    ? `/mfa?next=${encodeURIComponent(next)}`
    : user.mustChangePassword
      ? `/set-password?next=${encodeURIComponent(next)}`
      : next;
  const res = seeOther(to);
  res.cookies.set(SESSION_COOKIE, token, cookieOptions(maxAge));
  return res;
}

/**
 * Cloudflare Turnstile, verified on the server. Without TURNSTILE_SECRET_KEY the
 * page runs on Cloudflare's test key and there is nothing real to verify, so the
 * check is skipped rather than faked.
 */
async function humanCheck(token: string, req: NextRequest): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0];
    if (ip) body.set('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const j = (await r.json()) as { success?: boolean };
    return Boolean(j.success);
  } catch {
    return false;
  }
}

/** Relative, so the cookie and the page it lands on are always on the host the browser used. */
function seeOther(path: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: path } });
}
