import { followAuthError } from '@/lib/api/session';
import { applyOverlay, type OverlayDoc } from '@/lib/state/overlay';
import { mutate } from '@/lib/mock/store';

/**
 * Keeps this browser up to date with what everyone has saved: everything once
 * when the portal opens, then what changed, every 30 seconds. A refresh asks
 * for a little more than it needs, because a change saved a moment before
 * another can arrive after it; applying one twice changes nothing.
 */
let rev = 0;
let timer: number | undefined;
const OVERLAP = 50;

async function pull(background: boolean): Promise<boolean> {
  const since = rev === 0 ? 0 : Math.max(0, rev - OVERLAP);
  const r = await fetch(`/api/state?since=${since}`, {
    cache: 'no-store',
    headers: background ? { 'x-mts-background': '1' } : {},
  }).catch(() => null);
  if (!r) return false;
  const body = (await r.json().catch(() => ({}))) as { rev?: number; docs?: OverlayDoc[]; error?: string };
  if (!r.ok) {
    followAuthError(r.status, body.error);
    return false;
  }
  rev = Math.max(rev, body.rev ?? 0);
  const docs = body.docs ?? [];
  mutate((s) => {
    docs.forEach((d) => applyOverlay(s, d));
    s.hydrated = true;
  });
  return true;
}

/** Loads everything, then keeps refreshing. Safe to call more than once. */
export async function startSync(): Promise<void> {
  if (timer === undefined) timer = window.setInterval(() => void pull(true), 30_000);
  await pull(false);
}
