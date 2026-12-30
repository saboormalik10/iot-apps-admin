'use client';

import { useSearchParams } from 'next/navigation';
import { followAuthError } from '@/lib/api/session';
import { safeNext } from '@/lib/session-token';
import { NewPasswordForm } from './new-password-form';

/** After signing in with a temporary password: the person's own password, then on to where they were going. */
export function SetPassword() {
  const next = safeNext(useSearchParams().get('next'));
  return (
    <div className="space-y-3">
      <NewPasswordForm
        submitLabel="Save and continue"
        onSubmit={async (password) => {
          const r = await fetch('/api/password', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password }),
          });
          const body = (await r.json().catch(() => ({}))) as { error?: string; message?: string };
          if (r.ok) {
            window.location.assign(next);
            return null;
          }
          if (followAuthError(r.status, body.error)) return null;
          return body.message ?? 'The password could not be saved. Try again.';
        }}
      />
      <form method="post" action="/api/logout" className="text-center">
        <button type="submit" className="text-xs text-muted-foreground hover:underline">
          Sign out instead
        </button>
      </form>
    </div>
  );
}
