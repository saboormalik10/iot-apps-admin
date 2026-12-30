'use client';

import { useState } from 'react';
import { Check, Eye, EyeOff, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PASSWORD_RULES } from '@/lib/password-rules';
import { cn } from '@/lib/utils';

/**
 * Choosing a password against the policy (§8.4), shown rule by rule as the person
 * types rather than as a rejection after they submit. The server checks the same
 * rules, and that it is not one of the last five.
 */
export function NewPasswordForm({
  submitLabel,
  onSubmit,
  withCurrent = false,
}: {
  submitLabel: string;
  /** Returns the server's reason when it refuses, or null when saved. */
  onSubmit: (password: string, current?: string) => Promise<string | null>;
  withCurrent?: boolean;
}) {
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rules = PASSWORD_RULES.map((r) => ({ label: r.label, ok: r.ok(pw) }));
  const score = rules.filter((r) => r.ok).length;
  const matches = pw.length > 0 && pw === again;
  const valid = score === rules.length && matches && (!withCurrent || current.length > 0);

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || busy) return;
        setBusy(true);
        setError(await onSubmit(pw, withCurrent ? current : undefined));
        setBusy(false);
      }}
    >
      {error ? (
        <p
          role="alert"
          className="rounded-md border border-sev-alert/40 bg-sev-alert-tint p-2 text-sm text-sev-alert-strong"
        >
          {error}
        </p>
      ) : null}
      {withCurrent ? (
        <div className="space-y-1.5">
          <Label htmlFor="current">Current password</Label>
          <Input
            id="current"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
      ) : null}
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor="pw">New password</Label>
          <button
            type="button"
            onClick={() => setShow(!show)}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {show ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}
            {show ? 'Hide' : 'Show'}
          </button>
        </div>
        <Input
          id="pw"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        <div className="grid grid-cols-5 gap-1" aria-hidden>
          {rules.map((_, i) => (
            <span
              key={i}
              className={cn(
                'h-1.5 rounded-full',
                i < score
                  ? score === rules.length
                    ? 'bg-sev-normal'
                    : score >= 3
                      ? 'bg-sev-warning'
                      : 'bg-sev-alert'
                  : 'bg-muted',
              )}
            />
          ))}
        </div>
        <ul className="space-y-0.5 text-xs" aria-label="Password rules">
          {rules.map((r) => (
            <li
              key={r.label}
              className={cn('flex items-center gap-1.5', r.ok ? 'text-sev-normal-strong' : 'text-muted-foreground')}
            >
              {r.ok ? <Check className="h-3.5 w-3.5" aria-hidden /> : <X className="h-3.5 w-3.5" aria-hidden />}
              {r.label}
            </li>
          ))}
          <li className="pl-5 text-muted-foreground">Also checked on save: not one of your last five passwords.</li>
        </ul>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="again">Type it again</Label>
        <Input
          id="again"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        {again && !matches ? (
          <p className="text-xs text-sev-alert-strong">The two passwords do not match.</p>
        ) : null}
      </div>
      <Button type="submit" className="w-full" disabled={!valid || busy}>
        {busy ? 'Saving…' : submitLabel}
      </Button>
    </form>
  );
}
