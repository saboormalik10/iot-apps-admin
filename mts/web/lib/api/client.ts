import { followAuthError } from '@/lib/api/session';
import { toast } from '@/lib/hooks/use-toast';
import { applyOverlay, type OverlayDoc, type OverlayOp } from '@/lib/state/overlay';
import { mutate } from '@/lib/mock/store';
import type { AuditEntry } from '@/lib/api/types';

/**
 * Saving a change: sent to the server, which checks who you are, what your role
 * allows and whether the change is valid, saves it and records it in the audit
 * trail. What it saved comes back and is applied here, so the screen shows
 * exactly what the database holds.
 *
 * A refused change shows the server's reason and throws, so a dialog stays open.
 */
export async function commit(
  ops: OverlayOp[],
  audit?: { action: string; detail: string; category: AuditEntry['category'] },
): Promise<OverlayDoc[]> {
  let r: Response;
  try {
    r = await fetch('/api/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ops, audit }),
    });
  } catch {
    toast({ variant: 'error', title: 'Not saved', description: 'The server could not be reached. Check the connection and try again.' });
    throw new Error('offline');
  }
  const body = (await r.json().catch(() => ({}))) as { docs?: OverlayDoc[]; error?: string; message?: string };
  if (!r.ok) {
    if (!followAuthError(r.status, body.error))
      toast({ variant: 'error', title: 'Not saved', description: body.message ?? 'The server refused the change.' });
    throw new Error(body.message ?? body.error ?? 'refused');
  }
  const docs = body.docs ?? [];
  mutate((s) => docs.forEach((d) => applyOverlay(s, d)));
  return docs;
}

/**
 * A request to the server that is not a saved change (users, MFA…): JSON in and
 * out, the session rules applied, and a refusal shown with the server's reason.
 */
export async function api<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, quiet = false): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, {
      method,
      cache: 'no-store',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    if (!quiet) toast({ variant: 'error', title: 'Not done', description: 'The server could not be reached. Check the connection and try again.' });
    throw new Error('offline');
  }
  const data = (await r.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!r.ok) {
    if (!followAuthError(r.status, data.error) && !quiet)
      toast({ variant: 'error', title: 'Not done', description: data.message ?? 'The server refused it.' });
    throw Object.assign(new Error(data.message ?? data.error ?? 'refused'), { code: data.error, status: r.status });
  }
  return data;
}
