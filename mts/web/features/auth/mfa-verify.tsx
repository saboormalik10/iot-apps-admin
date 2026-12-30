'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { SignedInUser } from '@/lib/api/types';
import { safeNext } from '@/lib/session-token';
import { MfaSetup } from './mfa-setup';

/**
 * The second step of signing in. With an authenticator app set up: its code (or a
 * recovery code). When an administrator requires one and none is set up yet:
 * setting it up now, which completes the sign-in.
 */
export function MfaVerify() {
  const next = safeNext(useSearchParams().get('next'));
  const [me, setMe] = useState<(SignedInUser & { mustChangePassword?: boolean }) | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setMe)
      .catch(() => window.location.assign('/login'));
  }, []);

  const go = (mustChange?: boolean) =>
    window.location.assign(mustChange ? `/set-password?next=${encodeURIComponent(next)}` : next);

  if (!me) return <p className="text-sm text-muted-foreground">One moment…</p>;

  if (!me.mfa.enabled)
    return (
      <div className="space-y-3">
        <p className="text-sm">
          Your administrator requires two-factor sign-in for your account. Set it up now to
          continue.
        </p>
        <MfaSetup onDone={() => go(me.mustChangePassword)} />
      </div>
    );

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await fetch('/api/mfa/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
        }).catch(() => null);
        const body = r
          ? ((await r.json().catch(() => ({}))) as {
              error?: string;
              message?: string;
              mustChangePassword?: boolean;
            })
          : {};
        setBusy(false);
        if (r?.ok) return go(body.mustChangePassword);
        if (r?.status === 423) return window.location.assign(`/locked?until=${body.message}`);
        setError(body.message ?? 'That code did not work. Try again.');
        setCode('');
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="code">{recovery ? 'Recovery code' : 'Authentication code'}</Label>
        <Input
          id="code"
          autoFocus
          inputMode={recovery ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          maxLength={recovery ? 11 : 6}
          value={code}
          onChange={(e) =>
            setCode(recovery ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, ''))
          }
          placeholder={recovery ? 'XXXXX-XXXXX' : '000000'}
          className="tabular text-center text-lg tracking-[0.3em]"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-sev-alert-strong">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={busy || code.length < (recovery ? 10 : 6)}>
        {busy ? 'Checking…' : 'Verify and continue'}
      </Button>
      <button
        type="button"
        onClick={() => {
          setRecovery(!recovery);
          setCode('');
          setError(null);
        }}
        className="w-full text-center text-xs text-primary hover:underline"
      >
        {recovery ? 'Use the authenticator code instead' : 'Lost your phone? Use a recovery code'}
      </button>
    </form>
  );
}
