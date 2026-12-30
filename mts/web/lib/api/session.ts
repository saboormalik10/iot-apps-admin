import type { SignedInUser } from '@/lib/api/types';
import { mutate } from '@/lib/mock/store';

/**
 * The browser's side of the session: who is signed in, and what to do when the
 * server says the session has ended.
 */

/** Where the server's refusal sends the person. */
export function followAuthError(status: number, code: string | undefined): boolean {
  if (status === 401) {
    window.location.assign(code === 'idle' ? '/login?idle=1' : '/login?signed-out=1');
    return true;
  }
  if (status === 403 && code === 'mfa-required') {
    window.location.assign('/mfa');
    return true;
  }
  if (status === 403 && code === 'password-change-required') {
    window.location.assign('/set-password');
    return true;
  }
  return false;
}

/**
 * Loads the signed-in person. `background` marks a refresh the person did not
 * cause, so it does not keep an unattended session alive.
 */
export async function loadMe(background = false): Promise<SignedInUser | null> {
  const r = await fetch('/api/me', {
    cache: 'no-store',
    headers: background ? { 'x-mts-background': '1' } : {},
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    followAuthError(r.status, body.error);
    return null;
  }
  const me = (await r.json()) as SignedInUser;
  mutate((s) => {
    s.me = me;
  });
  return me;
}
