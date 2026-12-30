import { Suspense } from 'react';
import { AuthShell } from '@/features/auth/auth-shell';
import { MfaVerify } from '@/features/auth/mfa-verify';

export default function Page() {
  return (
    <AuthShell
      title="Two-factor sign-in"
      subtitle="Enter the six-digit code from your authenticator app."
    >
      <Suspense>
        <MfaVerify />
      </Suspense>
      <form method="post" action="/api/logout" className="mt-3 text-center">
        <button type="submit" className="text-xs text-muted-foreground hover:underline">
          Sign out instead
        </button>
      </form>
    </AuthShell>
  );
}
