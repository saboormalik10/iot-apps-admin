'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NewPasswordForm } from './new-password-form';

/** The page an invitation email opens: who it is for, and their first password. */
export function AcceptInvite() {
  const token = useSearchParams().get('token') ?? '';
  const [who, setWho] = useState<{ valid: boolean; name?: string; email?: string } | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch(`/api/invite/check?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then(setWho)
      .catch(() => setWho({ valid: false }));
  }, [token]);

  if (!who) return <p className="text-sm text-muted-foreground">Checking your invitation…</p>;

  if (done)
    return (
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-3 rounded-md border border-sev-normal/40 bg-sev-normal-tint p-3 text-sev-normal-strong">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>Your password is set. Sign in with {who.email} to continue.</p>
        </div>
        <Button asChild className="w-full">
          <Link href={`/login?email=${encodeURIComponent(who.email ?? '')}`}>Sign in</Link>
        </Button>
      </div>
    );

  if (!who.valid)
    return (
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-3 rounded-md border border-sev-warning/40 bg-sev-warning-tint p-3 text-sev-warning-strong">
          <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>
            This invitation has expired or has already been used. Ask your administrator to send it
            again.
          </p>
        </div>
        <Button asChild variant="outline" className="w-full">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </div>
    );

  return (
    <div className="space-y-3">
      <p className="text-sm">
        Welcome, <strong>{who.name}</strong>. Your sign-in will be <strong>{who.email}</strong>.
      </p>
      <NewPasswordForm
        submitLabel="Set password"
        onSubmit={async (password) => {
          const r = await fetch('/api/invite/accept', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token, password }),
          }).catch(() => null);
          if (!r) return 'The server could not be reached. Try again.';
          const body = (await r.json().catch(() => ({}))) as { message?: string };
          if (r.ok) {
            setDone(true);
            return null;
          }
          return body.message ?? 'The password could not be saved. Try again.';
        }}
      />
    </div>
  );
}
