import 'server-only';
import bcrypt from 'bcryptjs';
import { PASSWORD_HISTORY } from '@/lib/password-rules';

export { passwordProblem } from '@/lib/password-rules';

/** Passwords: bcrypt, cost 12. Never stored or logged in a readable form. */
export const hashPassword = (password: string) => bcrypt.hash(password, 12);

/** Always does the work of one comparison, so an unknown email takes as long as a wrong password. */
let dummy: Promise<string> | undefined;
export async function checkPassword(password: string, hash: string | undefined): Promise<boolean> {
  dummy ??= bcrypt.hash('not-a-real-password', 12);
  const ok = await bcrypt.compare(password, hash ?? (await dummy));
  return ok && Boolean(hash);
}

/** True when the password is the current one or one of the last five. */
export async function usedBefore(password: string, hashes: (string | undefined)[]): Promise<boolean> {
  for (const h of hashes.filter(Boolean).slice(0, PASSWORD_HISTORY + 1))
    if (await bcrypt.compare(password, h!)) return true;
  return false;
}
