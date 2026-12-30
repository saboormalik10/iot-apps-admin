'use client';

import { useState } from 'react';
import { Copy, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api/client';

/**
 * Setting up an authenticator app: scan the QR code (or type the key), confirm
 * with the first code, then keep the eight recovery codes somewhere safe — they
 * are shown once.
 */
export function MfaSetup({ onDone }: { onDone: () => void }) {
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);

  if (codes)
    return (
      <div className="space-y-3 text-sm">
        <p className="flex items-center gap-2 font-medium text-sev-normal-strong">
          <ShieldCheck className="h-4 w-4" aria-hidden /> Two-factor sign-in is on.
        </p>
        <p>
          Keep these recovery codes somewhere safe. Each one signs you in once if you lose your
          phone. They are shown only now.
        </p>
        <ul className="tabular grid grid-cols-2 gap-1 rounded-md border bg-muted/40 p-3 font-mono text-sm">
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}
          >
            <Copy className="h-4 w-4" /> Copy
          </Button>
          <Button size="sm" onClick={onDone}>
            I have saved them
          </Button>
        </div>
      </div>
    );

  if (!setup)
    return (
      <Button
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setSetup(await api<{ qr: string; secret: string }>('POST', '/api/mfa/setup'));
          } catch {
            /* shown */
          }
          setBusy(false);
        }}
      >
        {busy ? 'Starting…' : 'Set up an authenticator app'}
      </Button>
    );

  return (
    <form
      className="space-y-3 text-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await api<{ recoveryCodes: string[] }>(
            'POST',
            '/api/mfa/enable',
            { code },
            true,
          );
          setCodes(r.recoveryCodes);
        } catch (err) {
          setError((err as Error).message);
        }
        setBusy(false);
      }}
    >
      <p>
        1. In an authenticator app (Microsoft Authenticator, Google Authenticator…), add an account
        by scanning this code.
      </p>
      {/* eslint-disable-next-line @next/next/no-img-element -- a data: QR code, not a remote image */}
      <img
        src={setup.qr}
        alt="QR code for your authenticator app"
        width={180}
        height={180}
        className="rounded-md border bg-white p-1"
      />
      <p className="text-xs text-muted-foreground">
        Cannot scan? Enter this key instead:{' '}
        <span className="tabular select-all font-mono text-foreground">{setup.secret}</span>
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="mfa-code">2. Enter the six-digit code it shows</Label>
        <Input
          id="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          placeholder="000000"
          className="tabular w-40 text-center text-lg tracking-[0.4em]"
        />
      </div>
      {error ? <p className="text-sm text-sev-alert-strong">{error}</p> : null}
      <Button type="submit" size="sm" disabled={code.length !== 6 || busy}>
        {busy ? 'Checking…' : 'Turn on'}
      </Button>
    </form>
  );
}
