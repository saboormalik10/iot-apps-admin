import { SignJWT, jwtVerify } from 'jose';

/**
 * The session cookie: a signed token naming the session row in the database.
 * Signed, so it cannot be forged; checked in the middleware (edge) for every page,
 * and against the database by every API call — which is where a session can be
 * revoked, time out from inactivity, or lose a permission (proposal §8.4).
 *
 * Kept free of server-only imports so the middleware can use it.
 */

export const SESSION_COOKIE = 'mts_session';
/** "Keep me signed in": 30 days. Otherwise 12 hours, and the cookie ends with the browser. */
export const REMEMBER_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_SECONDS = 12 * 60 * 60;

/** What the token carries — enough for the middleware to send a person to the right page. */
export interface SessionClaims {
  sid: string;
  uid: string;
  /** Waiting for the authenticator-app code. */
  mfa?: 'pending';
  /** Signed in with a temporary password: must choose a new one first. */
  pwd?: 'change';
}

function key(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (32+ characters)');
  return new TextEncoder().encode(s);
}

export async function signSession(claims: SessionClaims, seconds: number): Promise<string> {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .sign(key());
}

export async function readSession(token: string | undefined): Promise<SessionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ['HS256'] });
    if (typeof payload.sid !== 'string' || typeof payload.uid !== 'string') return null;
    return {
      sid: payload.sid,
      uid: payload.uid,
      ...(payload.mfa === 'pending' ? { mfa: 'pending' as const } : {}),
      ...(payload.pwd === 'change' ? { pwd: 'change' as const } : {}),
    };
  } catch {
    return null;
  }
}

/** Only ever send someone back to a path on this site, and never back to sign-in. */
export function safeNext(next: string | null | undefined): string {
  if (
    !next ||
    !next.startsWith('/') ||
    next.startsWith('//') ||
    next.startsWith('/\\') ||
    next.startsWith('/login') ||
    next.startsWith('/api/')
  )
    return '/';
  return next;
}

/** Pages anyone may open: signing in, and getting back in if the password is forgotten. */
export const PUBLIC_PATHS = [
  '/login',
  '/api/login',
  '/forgot-password',
  '/api/password/forgot',
  '/reset-password',
  '/api/password/reset',
  '/locked',
  '/accept-invite',
  '/api/invite/accept',
  '/api/invite/check',
  '/manifest.webmanifest',
  '/sw.js',
  // Machine endpoints: their own token, checked in the route.
  '/api/ingest',
  '/api/engine/run',
];
