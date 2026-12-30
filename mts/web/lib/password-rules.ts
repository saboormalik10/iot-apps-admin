/**
 * The password policy (proposal §8.4: "enforced password policy"), in one place:
 * the forms show each rule as the person types, and the server refuses a password
 * that misses any of them. Also checked on the server: not one of the last five.
 */
export const PASSWORD_RULES: { label: string; ok: (pw: string) => boolean }[] = [
  { label: 'At least 12 characters', ok: (pw) => pw.length >= 12 },
  { label: 'Upper and lower case', ok: (pw) => /[a-z]/.test(pw) && /[A-Z]/.test(pw) },
  { label: 'A number', ok: (pw) => /\d/.test(pw) },
  { label: 'A symbol', ok: (pw) => /[^A-Za-z0-9]/.test(pw) },
  {
    label: 'Not a common word (password, metro, sydney)',
    ok: (pw) => pw.length > 0 && !/metro|sydney|password/i.test(pw),
  },
];

/** The first rule a password misses, in the words the form shows; null when it passes. */
export function passwordProblem(pw: string): string | null {
  if (pw.length > 200) return 'Use at most 200 characters.';
  return PASSWORD_RULES.find((r) => !r.ok(pw))?.label ?? null;
}

/** How many earlier passwords may not be used again. */
export const PASSWORD_HISTORY = 5;
