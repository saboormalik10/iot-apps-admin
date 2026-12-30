import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { db } from './db';

/**
 * One-time links: an invitation (7 days) or a password reset (30 minutes). Only a
 * hash is stored, so the database holds nothing that would open an account; a
 * link works once.
 */

export type TokenKind = 'invite' | 'reset';
interface TokenDoc {
  _id: string;
  kind: TokenKind;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  usedAt?: Date;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const tokens = async () => (await db()).collection<TokenDoc>('tokens');

export async function issueToken(kind: TokenKind, userId: string, minutes: number): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const t = await tokens();
  // A new link replaces any unused one of the same kind.
  await t.updateMany({ kind, userId, usedAt: { $exists: false } }, { $set: { usedAt: now } });
  await t.insertOne({ _id: hash(token), kind, userId, createdAt: now, expiresAt: new Date(now.getTime() + minutes * 60_000) });
  return token;
}

/** The user the link belongs to, if it is still valid — without using it up. */
export async function peekToken(kind: TokenKind, token: string): Promise<string | null> {
  if (!token || token.length > 100) return null;
  const doc = await (await tokens()).findOne({ _id: hash(token), kind, usedAt: { $exists: false } });
  return doc && doc.expiresAt.getTime() > Date.now() ? doc.userId : null;
}

/** Uses the link up and returns its user; null if it is unknown, used or expired. */
export async function consumeToken(kind: TokenKind, token: string): Promise<string | null> {
  if (!token || token.length > 100) return null;
  const doc = await (await tokens()).findOneAndUpdate(
    { _id: hash(token), kind, usedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } },
  );
  return doc?.userId ?? null;
}

/** How many links of a kind were sent to a user in the last hour — to stop flooding a mailbox. */
export async function recentTokens(kind: TokenKind, userId: string): Promise<number> {
  return (await tokens()).countDocuments({ kind, userId, createdAt: { $gt: new Date(Date.now() - 3_600_000) } });
}
