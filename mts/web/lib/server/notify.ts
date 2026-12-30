import 'server-only';
import webpush, { type PushSubscription } from 'web-push';
import type { ChannelId, NotifyPrefs, Severity } from '@/lib/api/types';
import { db } from './db';
import { appUrl, sendMail } from './mail';
import { savedStore } from './state';
import type { UserDoc } from './types';

/**
 * Telling people about an alert: email and web push, to the members of the
 * recipient groups a rule names, by the channels the group uses and each
 * person's own preferences (Settings → How you are notified).
 *
 * Another way to send — SMS later (proposal §10) — is one more entry in SENDERS.
 */

export interface Notice {
  /** The alert id — the notification links to it. */
  id: string;
  severity: Severity;
  title: string;
  body: string;
  /** Where tapping it goes, e.g. /alerts/<id>. */
  path: string;
  /** A test from Admin: says so, and ignores the person's severity choice. */
  test?: boolean;
}

export interface PushSubDoc {
  _id: string;
  userId: string;
  sub: PushSubscription;
  device: string;
  createdAt: Date;
  lastOkAt?: Date;
}

export interface DeliveryRow {
  userId: string;
  name: string;
  channel: ChannelId;
  ok: boolean;
  detail?: string;
}

const DEFAULT_PREFS: NotifyPrefs = { channels: ['screen', 'push'], severities: ['alert', 'warning'] };

let vapidSet = false;
export function pushReady(): boolean {
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: subject } = process.env;
  if (!pub || !priv) return false;
  if (!vapidSet) {
    webpush.setVapidDetails(subject || 'mailto:alerts@example.com', pub, priv);
    vapidSet = true;
  }
  return true;
}

/** Quiet hours are 22:00–06:00 Sydney time; alerts always come through. */
function quietNow(prefs: NotifyPrefs, severity: Severity): boolean {
  if (!prefs.quietHours || severity === 'alert') return false;
  const hour = Number(new Intl.DateTimeFormat('en-AU', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Australia/Sydney' }).format(new Date()));
  return hour >= 22 || hour < 6;
}

type Sender = (user: UserDoc, n: Notice) => Promise<{ ok: boolean; detail?: string }>;

const SENDERS: Partial<Record<ChannelId, Sender>> = {
  email: async (user, n) => {
    const mail = {
      to: user.email,
      subject: `${n.test ? '[TEST] ' : ''}${n.severity.toUpperCase()} — ${n.title}`,
      text: `${n.body}\n\nOpen it: ${appUrl()}${n.path}\n\n${n.test ? 'This is a test from MTS Weather Monitoring Portal → Admin. No action needed.\n' : ''}You receive this because you are in an alert recipient group. Change how you are told in the portal: Settings → How you are notified.`,
      kind: n.test ? 'alert-test' : 'alert',
    };
    // A failed send is tried twice more; each attempt is in the outbox.
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (await sendMail(mail)) return { ok: true, detail: attempt > 1 ? `sent on attempt ${attempt}` : undefined };
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
    }
    return { ok: false, detail: 'email not sent after 3 attempts' };
  },
  push: async (user, n) => {
    if (!pushReady()) return { ok: false, detail: 'web push is not set up on the server' };
    const subs = (await db()).collection<PushSubDoc>('pushSubs');
    const mine = await subs.find({ userId: user._id }).toArray();
    if (!mine.length) return { ok: false, detail: 'no device has alerts turned on' };
    const payload = JSON.stringify({ title: `${n.test ? '[TEST] ' : ''}${n.title}`, body: n.body, url: n.path, tag: n.id, severity: n.severity });
    let sent = 0;
    for (const s of mine) {
      try {
        await webpush.sendNotification(s.sub, payload, { TTL: 3600, urgency: n.severity === 'alert' ? 'high' : 'normal' });
        sent++;
        await subs.updateOne({ _id: s._id }, { $set: { lastOkAt: new Date() } });
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // The browser threw the subscription away (app removed, permission withdrawn).
        if (code === 404 || code === 410) await subs.deleteOne({ _id: s._id });
        else console.error('[mts push]', code, (e as Error).message);
      }
    }
    return sent ? { ok: true, detail: `${sent} device${sent === 1 ? '' : 's'}` } : { ok: false, detail: 'no device accepted it' };
  },
};

/**
 * Sends `n` to the members of `groupIds`, on `channels` (the rule's), each
 * person's preferences allowing. Every attempt is recorded in `deliveries`.
 */
export async function deliver(n: Notice, groupIds: string[], channels: ChannelId[]): Promise<DeliveryRow[]> {
  const store = await savedStore();
  const groups = store.recipientGroups.filter((g) => groupIds.includes(g.id));
  // Who gets it by which channel: the group's channels, limited by the rule's.
  const want = new Map<string, Set<ChannelId>>();
  for (const g of groups)
    for (const m of g.memberIds)
      for (const c of g.channels)
        if (channels.includes(c)) (want.get(m) ?? want.set(m, new Set()).get(m)!).add(c);
  if (!want.size) return [];

  const people = await (await db())
    .collection<UserDoc>('users')
    .find({ _id: { $in: [...want.keys()] }, status: 'active' })
    .toArray();
  const rows: DeliveryRow[] = [];
  for (const user of people) {
    const prefs = user.notify ?? DEFAULT_PREFS;
    if (!n.test && !prefs.severities.includes(n.severity)) continue;
    if (!n.test && quietNow(prefs, n.severity)) continue;
    for (const c of want.get(user._id)!) {
      const send = SENDERS[c];
      if (!send) continue; // "On screen" needs no sending: the portal shows it.
      if (!prefs.channels.includes(c)) {
        rows.push({ userId: user._id, name: user.name, channel: c, ok: false, detail: 'turned off in their settings' });
        continue;
      }
      const r = await send(user, n);
      rows.push({ userId: user._id, name: user.name, channel: c, ...r });
    }
  }
  await (await db()).collection('deliveries').insertOne({ alertId: n.id, test: Boolean(n.test), at: new Date(), rows });
  return rows;
}
