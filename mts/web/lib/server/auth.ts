import 'server-only';
import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { ROLES } from '@/lib/mock/seed/people';
import type { Role } from '@/lib/api/types';
import {
  REMEMBER_SECONDS,
  SESSION_COOKIE,
  SESSION_SECONDS,
  readSession,
  signSession,
} from '@/lib/session-token';
import { db } from './db';
import type { SessionDoc, UserDoc } from './types';

/** Signed out after this long without doing anything (proposal §8.4); the portal warns a minute before. */
export const IDLE_MINUTES = 15;
/** Wrong passwords in a row before the account is locked, and for how long. */
export const LOCK_AFTER = 5;
export const LOCK_MINUTES = 15;

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

/** Custom roles made under Admin → Roles (saved changes of kind "role"), read at most every 30 s. */
let custom: { at: number; roles: Role[] } | undefined;
export async function allRoles(): Promise<Role[]> {
  if (!custom || Date.now() - custom.at > 30_000) {
    const docs = await (await db())
      .collection<{ kind: string; value?: Role; deleted?: boolean }>('overlay')
      .find({ kind: 'role', deleted: { $ne: true } })
      .toArray();
    custom = { at: Date.now(), roles: docs.map((d) => d.value!).filter(Boolean) };
  }
  return [...ROLES, ...custom.roles];
}
export const forgetRoles = () => {
  custom = undefined;
};

/** What a person's roles allow, from the roles the portal shows under Admin → Roles. */
export function permissionsOf(user: Pick<UserDoc, 'roles'>, roles: Role[] = ROLES): Set<string> {
  return new Set(roles.filter((r) => user.roles.includes(r.id)).flatMap((r) => r.permissions));
}

export const newId = (prefix: string) => `${prefix}-${randomBytes(9).toString('base64url')}`;

export async function createSession(
  user: UserDoc,
  remember: boolean,
): Promise<{ token: string; maxAge?: number }> {
  const d = await db();
  const now = new Date();
  const seconds = remember ? REMEMBER_SECONDS : SESSION_SECONDS;
  const session: SessionDoc = {
    _id: randomBytes(24).toString('base64url'),
    userId: user._id,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: new Date(now.getTime() + seconds * 1000),
    // An authenticator code first — or, when an administrator requires one, setting it up.
    mfaPending: user.mfa.enabled || user.mfa.required,
    remember,
  };
  await d.collection<SessionDoc>('sessions').insertOne(session);
  return { token: await tokenFor(session, user), maxAge: remember ? seconds : undefined };
}

/** The cookie for a session as it stands — reissued when MFA passes or the password changes. */
export async function tokenFor(session: SessionDoc, user: UserDoc): Promise<string> {
  const left = Math.max(60, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
  return signSession(
    {
      sid: session._id,
      uid: user._id,
      ...(session.mfaPending ? { mfa: 'pending' as const } : {}),
      ...(user.mustChangePassword ? { pwd: 'change' as const } : {}),
    },
    left,
  );
}

export const cookieOptions = (maxAge?: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  ...(maxAge ? { maxAge } : {}),
});

export interface Signed {
  user: UserDoc;
  session: SessionDoc;
  permissions: Set<string>;
}

/**
 * The signed-in person, checked against the database on every call: the session
 * must exist, not be revoked or idle, and the account must still be active. A
 * background refresh (header `x-mts-background: 1`) does not count as activity,
 * so a portal left open still signs out after the idle time.
 */
export async function requireUser(
  req: NextRequest,
  opts: { permission?: string; allowPending?: boolean } = {},
): Promise<Signed> {
  const claims = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!claims) throw new HttpError(401, 'signed-out');
  const d = await db();
  const sessions = d.collection<SessionDoc>('sessions');
  const session = await sessions.findOne({ _id: claims.sid });
  const now = Date.now();
  if (!session || session.revokedAt || session.expiresAt.getTime() < now)
    throw new HttpError(401, 'signed-out');
  if (now - session.lastActiveAt.getTime() > IDLE_MINUTES * 60_000) {
    await sessions.updateOne({ _id: session._id }, { $set: { revokedAt: new Date() } });
    throw new HttpError(401, 'idle');
  }
  const user = await d.collection<UserDoc>('users').findOne({ _id: session.userId });
  if (!user || user.status !== 'active') {
    await sessions.updateOne({ _id: session._id }, { $set: { revokedAt: new Date() } });
    throw new HttpError(401, 'signed-out');
  }
  if (!opts.allowPending && (session.mfaPending || user.mustChangePassword))
    throw new HttpError(403, session.mfaPending ? 'mfa-required' : 'password-change-required');
  const permissions = permissionsOf(user, await allRoles());
  if (opts.permission && !permissions.has(opts.permission))
    throw new HttpError(403, 'forbidden', `Your role does not allow: ${opts.permission}`);
  // Throttled: one write a minute is enough to measure idleness.
  const background = req.headers.get('x-mts-background') === '1';
  if (!background && now - session.lastActiveAt.getTime() > 60_000) {
    session.lastActiveAt = new Date(now);
    await sessions.updateOne({ _id: session._id }, { $set: { lastActiveAt: session.lastActiveAt } });
  }
  return { user, session, permissions };
}

/** What the browser may know about the signed-in person. */
export function publicUser(user: UserDoc, permissions: Set<string>): import('@/lib/api/types').SignedInUser & { mustChangePassword: boolean } {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    initials: user.initials,
    phone: user.phone,
    roles: user.roles,
    stationAccess: user.stationAccess,
    mfa: { enabled: user.mfa.enabled, required: user.mfa.required },
    notify: user.notify,
    permissions: [...permissions],
    idleMinutes: IDLE_MINUTES,
    mustChangePassword: user.mustChangePassword,
  };
}

/** Ends every session of a user (suspended, removed, password reset), except `keep`. */
export async function endSessions(userId: string, keep?: string): Promise<void> {
  await (await db())
    .collection<SessionDoc>('sessions')
    .updateMany(
      { userId, revokedAt: { $exists: false }, ...(keep ? { _id: { $ne: keep } } : {}) },
      { $set: { revokedAt: new Date() } },
    );
}

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase())
    .slice(0, 2)
    .join('') || '?';
