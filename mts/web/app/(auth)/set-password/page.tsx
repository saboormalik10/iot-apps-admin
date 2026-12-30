import { Suspense } from 'react';
import { AuthShell } from '@/features/auth/auth-shell';
import { SetPassword } from '@/features/auth/set-password';

export default function Page() {
  return (
    <AuthShell
      title="Choose your own password"
      subtitle="You signed in with a temporary password. Choose your own to continue."
    >
      <Suspense>
        <SetPassword />
      </Suspense>
    </AuthShell>
  );
}
