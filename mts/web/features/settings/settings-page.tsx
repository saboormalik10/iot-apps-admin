'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from '@/lib/hooks/use-toast';
import { PREVIEW_EVENT } from '@/components/app-shell/inactivity-warning';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { MfaSetup } from '@/features/auth/mfa-setup';
import { NewPasswordForm } from '@/features/auth/new-password-form';
import { api } from '@/lib/api/client';
import { pushStatus, turnOffPush, turnOnPush, type PushStatus } from '@/lib/api/push';
import { loadMe } from '@/lib/api/session';
import type { ChannelId, NotifyPrefs, Severity, SignedInUser } from '@/lib/api/types';
import { getStore, mutate } from '@/lib/mock/store';
import { CHANNELS } from '@/lib/mock/seed/rules';
import { ROLES_BY_ID } from '@/lib/mock/seed/people';
import { STATIONS_BY_ID } from '@/lib/mock/seed/stations';
import { useDataRevision } from '@/lib/use-data';
import { cn } from '@/lib/utils';

const DEFAULT_NOTIFY: NotifyPrefs = {
  channels: ['screen', 'push'],
  severities: ['alert', 'warning'],
};
const SEVERITIES: { id: Severity; label: string }[] = [
  { id: 'alert', label: 'Alerts' },
  { id: 'warning', label: 'Warnings' },
  { id: 'information', label: 'Information' },
];

/**
 * Your own profile, notification preferences and security.
 *
 * These belong to the signed-in person, not to the administrator — an admin can
 * edit them on someone's behalf from the Users screen, but the setting is the
 * user's. Hence its own route off the user menu rather than a tab in Administration.
 */
export function SettingsPage() {
  useDataRevision();
  const me = getStore().me;
  if (!me) return null;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Your settings</h1>
        <p className="text-sm text-muted-foreground">
          Your profile, how you are told about alerts, and your sign-in.
        </p>
      </div>
      <Profile me={me} />
      <Notifications me={me} />
      <Security me={me} />
      <section className="rounded-lg border bg-card p-4">
        <h2 className="mb-1 text-sm font-semibold">Display</h2>
        <p className="text-xs text-muted-foreground">
          How the portal uses colour, and the colour-blind and contrast checks it passes — run live
          against the theme you are using.
        </p>
        <Link
          href="/design"
          className="mt-2 inline-block text-sm font-medium text-primary hover:underline"
        >
          Colour &amp; chart system →
        </Link>
      </section>
    </div>
  );
}

function Profile({ me }: { me: SignedInUser }) {
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">Profile</h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">Name</dt>
          <dd className="font-medium">{me.name}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Email</dt>
          <dd className="break-all font-medium">{me.email}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Roles</dt>
          <dd className="flex flex-wrap gap-1 pt-0.5">
            {me.roles.map((r) => (
              <span
                key={r}
                className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary-strong"
              >
                {ROLES_BY_ID[r]?.name ?? r}
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Station access</dt>
          <dd className="font-medium">
            {me.stationAccess === 'all'
              ? 'All stations'
              : me.stationAccess.map((s) => STATIONS_BY_ID[s]?.name ?? s).join(', ')}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        Your name, roles and stations are changed by an administrator.
      </p>
    </section>
  );
}

function Notifications({ me }: { me: SignedInUser }) {
  const prefs = me.notify ?? DEFAULT_NOTIFY;
  const [busy, setBusy] = useState(false);
  const save = async (next: NotifyPrefs) => {
    setBusy(true);
    try {
      const updated = await api<SignedInUser>('PATCH', '/api/me', { notify: next });
      mutate((s) => {
        s.me = updated;
      });
      toast({ variant: 'success', title: 'Saved' });
    } catch {
      /* shown */
    }
    setBusy(false);
  };
  const toggle = <T,>(list: T[], item: T, on: boolean) =>
    on ? [...new Set([...list, item])] : list.filter((x) => x !== item);
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="mb-1 text-sm font-semibold">How you are notified</h2>
      <p className="mb-3 text-xs text-muted-foreground">
        On-screen alerts always appear while you are signed in. These control what reaches you when
        you are not — for the recipient groups you are in.
      </p>
      <ul className="space-y-2">
        {CHANNELS.map((c) => (
          <li
            key={c.id}
            className={cn(
              'flex items-start justify-between gap-3 rounded-md border p-3',
              !c.available && 'border-dashed bg-muted/40',
            )}
          >
            <div>
              <p className="text-sm font-medium">
                {c.label}
                {!c.available ? (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    not in scope
                  </span>
                ) : null}
              </p>
              <p className="text-xs text-muted-foreground">
                {c.reason ??
                  (c.id === 'push'
                    ? 'Arrives on your lock screen and opens straight to the event. Turn it on for each device below. On iPhone and iPad, add the portal to your Home Screen first.'
                    : c.id === 'email'
                      ? `A copy of the alert, with the same event link, to ${me.email}.`
                      : 'Pop-up in the portal while you are signed in.')}
              </p>
            </div>
            <Switch
              checked={
                c.id === 'screen' || (c.available && prefs.channels.includes(c.id as ChannelId))
              }
              disabled={!c.available || c.id === 'screen' || busy}
              aria-label={c.label}
              onCheckedChange={(on) =>
                void save({ ...prefs, channels: toggle(prefs.channels, c.id as ChannelId, on) })
              }
            />
          </li>
        ))}
      </ul>
      <ThisDevice />
      <fieldset className="mt-3">
        <legend className="mb-1 text-xs font-medium text-muted-foreground">Tell me about</legend>
        <div className="flex flex-wrap gap-4">
          {SEVERITIES.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={prefs.severities.includes(s.id)}
                disabled={busy}
                onChange={(e) =>
                  void save({
                    ...prefs,
                    severities: toggle(prefs.severities, s.id, e.target.checked),
                  })
                }
              />
              {s.label}
            </label>
          ))}
        </div>
      </fieldset>
    </section>
  );
}

const DEVICE_TEXT: Record<PushStatus, string> = {
  on: 'Alerts are on for this device.',
  off: 'Alerts are off for this device.',
  blocked: 'This browser blocks notifications from the portal. Allow them in the browser’s site settings, then try again.',
  unsupported: 'This browser cannot show notifications from websites.',
  'needs-home-screen': 'On iPhone and iPad: tap Share → Add to Home Screen, open the portal from there, and turn alerts on here.',
};

/** Web push is per device: this phone or computer, not the account. */
function ThisDevice() {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void pushStatus().then(setStatus);
  }, []);
  if (!status) return null;
  return (
    <div className="mt-3 rounded-md border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">This device</p>
          <p className="text-xs text-muted-foreground">{DEVICE_TEXT[status]}</p>
        </div>
        {status === 'on' || status === 'off' || status === 'blocked' ? (
          <Button
            size="sm"
            variant={status === 'on' ? 'outline' : 'default'}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                if (status === 'on') await turnOffPush();
                else await turnOnPush();
              } catch (e) {
                setError((e as Error).message);
              }
              setStatus(await pushStatus());
              setBusy(false);
            }}
          >
            {busy ? 'One moment…' : status === 'on' ? 'Turn off on this device' : 'Turn on alerts on this device'}
          </Button>
        ) : null}
      </div>
      {error ? <p className="mt-2 text-sm text-sev-alert-strong">{error}</p> : null}
    </div>
  );
}

function Security({ me }: { me: SignedInUser }) {
  const [changing, setChanging] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="mb-1 text-sm font-semibold">Security</h2>

      <div className="border-b py-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Password</p>
            <p className="text-xs text-muted-foreground">
              Changing it signs you out on your other devices.
            </p>
          </div>
          {!changing ? (
            <Button variant="outline" size="sm" onClick={() => setChanging(true)}>
              Change
            </Button>
          ) : null}
        </div>
        {changing ? (
          <div className="mt-3">
            <NewPasswordForm
              withCurrent
              submitLabel="Change password"
              onSubmit={async (pw, current) => {
                const r = await fetch('/api/password', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ password: pw, current }),
                });
                if (!r.ok)
                  return (
                    ((await r.json().catch(() => ({}))) as { message?: string }).message ??
                    'Could not change it.'
                  );
                setChanging(false);
                toast({ variant: 'success', title: 'Password changed' });
                return null;
              }}
            />
            <Button variant="ghost" size="sm" className="mt-1" onClick={() => setChanging(false)}>
              Cancel
            </Button>
          </div>
        ) : null}
      </div>

      <div className="border-b py-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Two-factor sign-in</p>
            <p className="text-xs text-muted-foreground">
              {me.mfa.enabled
                ? 'On — a code from your authenticator app is asked for at sign-in.'
                : 'An authenticator-app code, in addition to your password.'}
              {me.mfa.required ? ' Required by your administrator.' : ''}
            </p>
          </div>
          {!me.mfa.enabled && !settingUp ? (
            <Button variant="outline" size="sm" onClick={() => setSettingUp(true)}>
              Set up
            </Button>
          ) : null}
          {me.mfa.enabled && !me.mfa.required && !turningOff ? (
            <Button variant="outline" size="sm" onClick={() => setTurningOff(true)}>
              Turn off
            </Button>
          ) : null}
        </div>
        {settingUp ? (
          <div className="mt-3">
            <MfaSetup
              onDone={() => {
                setSettingUp(false);
                void loadMe();
              }}
            />
          </div>
        ) : null}
        {turningOff ? (
          <form
            className="mt-3 space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                await api('POST', '/api/mfa/disable', { password }, true);
                setTurningOff(false);
                setPassword('');
                toast({ variant: 'success', title: 'Two-factor sign-in turned off' });
                void loadMe();
              } catch (err) {
                setError((err as Error).message);
              }
            }}
          >
            <Label htmlFor="mfa-off-pw">Your password, to confirm</Label>
            <Input
              id="mfa-off-pw"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="max-w-xs"
            />
            {error ? <p className="text-sm text-sev-alert-strong">{error}</p> : null}
            <div className="flex gap-2">
              <Button type="submit" size="sm" variant="destructive" disabled={!password}>
                Turn off
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setTurningOff(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </div>

      <p className="pt-3 text-xs text-muted-foreground">
        You are signed out after {me.idleMinutes} minutes with nothing done, with a one-minute
        warning first. Permissions are re-checked on every action, so a role withdrawn takes effect
        immediately.
      </p>
      <Button
        variant="outline"
        size="sm"
        className="mt-2"
        onClick={() => window.dispatchEvent(new Event(PREVIEW_EVENT))}
      >
        Preview the inactivity warning
      </Button>
    </section>
  );
}
