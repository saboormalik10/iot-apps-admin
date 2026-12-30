import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';

/**
 * Authenticator-app codes (TOTP). The secret is stored encrypted with MFA_KEY
 * (AES-256-GCM); recovery codes are stored as hashes and each works once.
 */

authenticator.options = { window: 1, step: 30, digits: 6 };

function key(): Buffer {
  const k = process.env.MFA_KEY;
  if (!k || k.length < 32) throw new Error('MFA_KEY must be set (32+ characters)');
  return createHash('sha256').update(k).digest();
}

export function seal(secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

export function unseal(sealed: string): string {
  const [iv, tag, body] = sealed.split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString('utf8');
}

export const newSecret = () => authenticator.generateSecret(20);
export const otpauthUri = (email: string, secret: string) =>
  authenticator.keyuri(email, 'MTS Weather Portal', secret);
export const checkCode = (code: string, secret: string) =>
  /^\d{6}$/.test(code) && authenticator.check(code, secret);

const hashCode = (c: string) => createHash('sha256').update(c.replace(/[\s-]/g, '').toUpperCase()).digest('hex');

/** Eight one-time recovery codes, shown once; only their hashes are kept. */
export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes = Array.from({ length: 8 }, () => {
    const raw = Array.from(randomBytes(10), (b) => a[b % a.length]).join('');
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  return { codes, hashes: codes.map(hashCode) };
}

/** The remaining hashes if the recovery code matched one (now used up), else null. */
export function spendRecoveryCode(code: string, hashes: string[]): string[] | null {
  const h = hashCode(code);
  return hashes.includes(h) ? hashes.filter((x) => x !== h) : null;
}
