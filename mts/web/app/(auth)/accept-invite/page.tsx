import { Suspense } from 'react';
import { AuthShell } from '@/features/auth/auth-shell';
import { AcceptInvite } from '@/features/auth/accept-invite';

export default function Page() {
  return (
    <AuthShell
      title="Choose your password"
      subtitle="You have been invited to the Sydney Metro M1 weather portal. Choose a password only you know."
    >
      <Suspense>
        <AcceptInvite />
      </Suspense>
    </AuthShell>
  );
}
