'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NewPasswordForm } from './new-password-form';

/**
 * The page the reset link opens: choose a new password against the policy
 * (§8.4), shown as the person types. Every session is signed out on success and
 * the person is told by email.
 */
export function ResetPassword() {
  const token = useSearchParams().get('token');
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(!token);

  if (expired) {
    return (
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-3 rounded-md border border-sev-warning/40 bg-sev-warning-tint p-3 text-sev-warning-strong">
          <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>This reset link has expired or has already been used. Links work once, for 30 minutes.</p>
        </div>
        <Button asChild className="w-full">
          <Link href="/forgot-password">Send a new link</Link>
        </Button>
      </div>
    );
  }

  if (done) {
    return (
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-3 rounded-md border border-sev-normal/40 bg-sev-normal-tint p-3 text-sev-normal-strong">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>
            Password changed. Every session has been signed out and a confirmation sent to your email. If this
            was not you, tell the OCC straight away.
          </p>
        </div>
        <Button asChild className="w-full">
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <NewPasswordForm
      submitLabel="Set new password"
      onSubmit={async (password) => {
        const r = await fetch('/api/password/reset', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token, password }),
        }).catch(() => null);
        if (!r) return 'The server could not be reached. Try again.';
        const body = (await r.json().catch(() => ({}))) as { error?: string; message?: string };
        if (r.ok) {
          setDone(true);
          return null;
        }
        if (body.error === 'expired') {
          setExpired(true);
          return null;
        }
        return body.message ?? 'The password could not be saved. Try again.';
      }}
    />
  );
}
