'use client';

import { Clock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { loadMe } from '@/lib/api/session';
import { useActing } from '@/lib/use-data';
import { getStore } from '@/lib/mock/store';

/**
 * §8.4: "automatic inactivity timeout". A portal that may hold control functions
 * cannot stay signed in on an unattended desk — but signing a controller out
 * mid-event without warning is its own hazard. So a minute's notice comes first,
 * with the choice to stay.
 *
 * The server keeps the real clock: a session idle for 15 minutes is refused on
 * its next call whatever this page does. Activity here tells the server the
 * person is still there (at most every two minutes), so a controller reading the
 * map without clicking anything else is not signed out behind their back.
 */
const WARN_S = 60;
const PING_MS = 2 * 60_000;
export const PREVIEW_EVENT = 'mts:inactivity-preview';

function signOut(why: 'idle' | 'user') {
  const f = document.createElement('form');
  f.method = 'post';
  f.action = why === 'idle' ? '/api/logout?why=idle' : '/api/logout';
  document.body.appendChild(f);
  f.submit();
}

export function InactivityWarning() {
  useActing(); // re-render when the signed-in person (and their idle time) loads
  const idleMs = (getStore().me?.idleMinutes ?? 15) * 60_000;
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(WARN_S);
  const lastPing = useRef(Date.now());

  useEffect(() => {
    let timer = window.setTimeout(() => setOpen(true), idleMs - WARN_S * 1000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setOpen(true), idleMs - WARN_S * 1000);
      if (Date.now() - lastPing.current > PING_MS) {
        lastPing.current = Date.now();
        void loadMe();
      }
    };
    const preview = () => setOpen(true);
    const events = ['pointerdown', 'keydown', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    window.addEventListener(PREVIEW_EVENT, preview);
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
      window.removeEventListener(PREVIEW_EVENT, preview);
    };
  }, [idleMs]);

  useEffect(() => {
    if (!open) return;
    setLeft(WARN_S);
    const id = window.setInterval(
      () =>
        setLeft((s) => {
          if (s <= 1) {
            window.clearInterval(id);
            signOut('idle');
            return 0;
          }
          return s - 1;
        }),
      1000,
    );
    return () => window.clearInterval(id);
  }, [open]);

  const stay = () => {
    setOpen(false);
    lastPing.current = Date.now();
    void loadMe();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : stay())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-sev-warning-strong" aria-hidden /> Are you still there?
          </DialogTitle>
          <DialogDescription>
            You will be signed out in{' '}
            <span className="tabular font-semibold text-foreground">{left} s</span> because the portal
            has been idle. Anything you have not saved will be lost.
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => signOut('user')}>
            Sign out now
          </Button>
          <Button onClick={stay}>Stay signed in</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
