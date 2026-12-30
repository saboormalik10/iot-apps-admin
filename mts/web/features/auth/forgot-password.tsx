'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { Turnstile } from '@/components/auth/turnstile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Self-service password reset. Nobody at MTS manages forgotten passwords: the
 * person asks for a link, the link comes to the address on their account, and
 * they choose a new password. Administrators never see or set one.
 *
 * The response is the same whether or not the address has an account, so the
 * form cannot be used to find out who works there; the Cloudflare check stops it
 * being used to flood inboxes.
 */
/** The answer is the same whether or not the address has an account. */
async function request(email: string): Promise<void> {
  await fetch('/api/password/forgot', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  }).catch(() => undefined);
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [human, setHuman] = useState(false);
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (!wait) return;
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait]);

  const masked = email.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => `${a}${'•'.repeat(Math.min(6, b.length))}${c}`) || 'your address';

  if (sent) {
    return (
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-3 rounded-md border border-sev-normal/40 bg-sev-normal-tint p-3 text-sev-normal-strong">
          <Mail className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>
            If an account exists for <strong>{masked}</strong>, a reset link is on its way. It works once and expires in
            30 minutes.
          </p>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>Check spam if it has not arrived in a few minutes.</li>
          <li>Your current password keeps working until you choose a new one.</li>
          <li>The request is recorded in the audit trail.</li>
        </ul>
        <Button
          variant="outline"
          className="w-full"
          disabled={wait > 0}
          onClick={() => {
            void request(email);
            setWait(60);
          }}
        >
          {wait > 0 ? `Send again in ${wait} s` : 'Send the link again'}
        </Button>

        <p className="text-center text-sm">
          <Link href="/login" className="text-primary hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!human || !email.includes('@')) return;
        await request(email);
        setSent(true);
        setWait(60);
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="email">Work email</Label>
        <Input id="email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@metrotrains.com.au" />
      </div>
      <Turnstile action="password_reset" onVerify={(t) => setHuman(Boolean(t))} />
      <Button type="submit" className="w-full" disabled={!human}>
        Send the reset link
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        No administrator is involved — the link goes to the email address on your account.
      </p>
      <p className="text-center text-sm">
        <Link href="/login" className="text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
