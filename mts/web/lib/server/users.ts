import 'server-only';
import type { ChannelId, LocationId, NotifyPrefs, RoleId, Severity, User } from '@/lib/api/types';
import { STATIONS_BY_ID } from '@/lib/mock/seed/stations';
import { audit } from './audit';
import { HttpError, allRoles, endSessions, initialsOf, newId, type Signed } from './auth';
import { db } from './db';
import { appUrl, buttonEmail, sendMail } from './mail';
import { issueToken } from './tokens';
import type { UserDoc } from './types';

/** People: listed, invited, edited, suspended, removed — all by an administrator, all audited. */

export const INVITE_DAYS = 7;
const users = async () => (await db()).collection<UserDoc>('users');
const bad = (m: string): never => {
  throw new HttpError(400, 'invalid', m);
};

/** A person as the Users screen shows them: never their password, codes or secrets. */
export function listed(u: UserDoc): User {
  return {
    id: u._id,
    name: u.name,
    email: u.email,
    initials: u.initials,
    roles: u.roles,
    stationAccess: u.stationAccess,
    status: u.status === 'removed' ? 'suspended' : u.status,
    orgId: 'mts',
    ...(u.lastLoginAt ? { lastLogin: u.lastLoginAt.getTime() } : {}),
    ...(u.phone ? { mobile: u.phone } : {}),
    ...(u.notify ? { notify: u.notify } : {}),
    ...(u.lockedUntil && u.lockedUntil.getTime() > Date.now()
      ? { lockedUntil: u.lockedUntil.getTime() }
      : {}),
    mfa: { enabled: u.mfa.enabled, required: u.mfa.required },
  };
}

export async function listUsers(): Promise<User[]> {
  const all = await (
    await users()
  )
    .find({ status: { $ne: 'removed' } })
    .sort({ name: 1 })
    .toArray();
  return all.map(listed);
}

interface UserInput {
  name?: unknown;
  email?: unknown;
  roles?: unknown;
  stationAccess?: unknown;
  mobile?: unknown;
  notify?: unknown;
  mfaRequired?: unknown;
}

/** Checks the fields an administrator may set; `full` for a new person. */
async function clean(x: UserInput, full: boolean, selfId?: string) {
  const out: Partial<UserDoc> = {};
  if (full || x.name !== undefined) {
    const name = typeof x.name === 'string' ? x.name.trim() : '';
    if (!name || name.length > 80) bad('Enter the full name (at most 80 characters).');
    out.name = name;
    out.initials = initialsOf(name);
  }
  if (full || x.email !== undefined) {
    const email = typeof x.email === 'string' ? x.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120)
      bad('Enter a valid email address.');
    const taken = await (
      await users()
    ).findOne({ email, _id: { $ne: selfId ?? '' }, status: { $ne: 'removed' } });
    if (taken) bad('Another user already has this email.');
    out.email = email;
  }
  if (full || x.roles !== undefined) {
    const known = new Set((await allRoles()).map((r) => r.id));
    const roles = Array.isArray(x.roles)
      ? [...new Set(x.roles.filter((r): r is RoleId => known.has(r as RoleId)))]
      : [];
    if (!roles.length) bad('Choose at least one role.');
    out.roles = roles;
  }
  if (full || x.stationAccess !== undefined) {
    if (x.stationAccess === 'all') out.stationAccess = 'all';
    else {
      const ids = Array.isArray(x.stationAccess)
        ? x.stationAccess.filter(
            (s): s is LocationId =>
              typeof s === 'string' && Boolean(STATIONS_BY_ID[s as LocationId]),
          )
        : [];
      if (!ids.length) bad('Choose at least one station, or all stations.');
      out.stationAccess = [...new Set(ids)];
    }
  }
  if (x.mobile !== undefined) {
    const m = typeof x.mobile === 'string' ? x.mobile.trim() : '';
    if (m.length > 30) bad('The mobile number is too long.');
    out.phone = m || undefined;
  }
  if (x.notify !== undefined && x.notify !== null) out.notify = cleanNotify(x.notify);
  return out;
}

/** How someone wants to be told: only the channels and severities the portal knows. */
export function cleanNotify(raw: unknown): NotifyPrefs {
  const n = (raw ?? {}) as Partial<NotifyPrefs>;
  const channels: ChannelId[] = ['screen', 'push', 'email'];
  const severities: Severity[] = ['alert', 'warning', 'information'];
  return {
    channels: Array.isArray(n.channels)
      ? [...new Set(n.channels.filter((c) => channels.includes(c)))]
      : ['screen'],
    severities: Array.isArray(n.severities)
      ? [...new Set(n.severities.filter((c) => severities.includes(c)))]
      : ['alert'],
    ...(n.quietHours ? { quietHours: { from: '22:00', to: '06:00' } } : {}),
  };
}

/** True when this change would leave no active administrator. */
async function lastAdmin(id: string, stillAdmin: boolean): Promise<boolean> {
  if (stillAdmin) return false;
  const others = await (
    await users()
  ).countDocuments({ _id: { $ne: id }, status: 'active', roles: 'administrator' });
  return others === 0;
}

export async function inviteUser(who: Signed, input: UserInput): Promise<User> {
  const fields = await clean(input, true);
  const user: UserDoc = {
    _id: newId('u'),
    email: fields.email!,
    name: fields.name!,
    initials: fields.initials!,
    roles: fields.roles!,
    stationAccess: fields.stationAccess!,
    ...(fields.phone ? { phone: fields.phone } : {}),
    ...(fields.notify ? { notify: fields.notify } : {}),
    status: 'invited',
    mustChangePassword: false,
    failedLogins: 0,
    mfa: { enabled: false, required: input.mfaRequired === true },
    createdAt: new Date(),
  };
  await (await users()).insertOne(user);
  await sendInvite(user, who.user.name);
  await audit({
    actorId: who.user._id,
    actor: who.user.name,
    action: 'User invited',
    detail: `${user.name} <${user.email}> — ${user.roles.join(', ')}`,
    category: 'user',
  });
  return listed(user);
}

export async function sendInvite(user: UserDoc, from: string): Promise<boolean> {
  const token = await issueToken('invite', user._id, INVITE_DAYS * 24 * 60);
  const url = `${appUrl()}/accept-invite?token=${token}`;
  const footer = [
    `This invitation works once and expires in ${INVITE_DAYS} days.`,
    'If you were not expecting this, you can ignore this email.',
  ];
  return sendMail({
    html: buttonEmail({
      greeting: `Hi ${user.name},`,
      lines: [
        `${from} has invited you to the MTS Weather Monitoring Portal (Sydney Metro M1).`,
        'Click the button below to choose your password and sign in.',
      ],
      button: 'Accept invitation',
      url,
      footer,
    }),
    to: user.email,
    kind: 'invite',
    subject: 'You are invited to the MTS Weather Monitoring Portal',
    text: [
      `Hi ${user.name},`,
      '',
      `${from} has invited you to the MTS Weather Monitoring Portal (Sydney Metro M1).`,
      '',
      'Choose your password here:',
      url,
      '',
      ...footer,
    ].join('\n'),
  });
}

export async function updateUser(who: Signed, id: string, input: UserInput): Promise<User> {
  const coll = await users();
  const before =
    (await coll.findOne({ _id: id, status: { $ne: 'removed' } })) ??
    bad('That user does not exist.');
  const fields = await clean(input, false, id);
  if (
    fields.roles &&
    (await lastAdmin(id, fields.roles.includes('administrator'))) &&
    before!.roles.includes('administrator')
  )
    bad('This is the last administrator. Make someone else an administrator first.');
  if (
    id === who.user._id &&
    fields.roles &&
    !fields.roles.includes('administrator') &&
    before!.roles.includes('administrator')
  )
    bad('You cannot remove your own administrator role.');
  const set: Record<string, unknown> = { ...fields };
  if (input.mfaRequired !== undefined) set['mfa.required'] = input.mfaRequired === true;
  const unset: Record<string, ''> = {};
  if ('phone' in fields && !fields.phone) {
    delete set.phone;
    unset.phone = '';
  }
  await coll.updateOne(
    { _id: id },
    { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
  );
  const changed = Object.keys(set).map((k) =>
    k === 'mfa.required' ? 'MFA requirement' : k === 'stationAccess' ? 'station access' : k,
  );
  await audit({
    actorId: who.user._id,
    actor: who.user.name,
    action: 'User edited',
    detail: `${before!.name} — ${changed.join(', ') || 'no change'}`,
    category: 'user',
  });
  return listed((await coll.findOne({ _id: id }))!);
}

export type UserAction =
  'suspend' | 'reinstate' | 'remove' | 'unlock' | 'resend-invite' | 'reset-mfa';

export async function actOnUser(who: Signed, id: string, action: UserAction): Promise<void> {
  const coll = await users();
  const u =
    (await coll.findOne({ _id: id, status: { $ne: 'removed' } })) ??
    bad('That user does not exist.');
  const user = u!;
  const self = id === who.user._id;
  const log = (a: string, d = user.name) =>
    audit({ actorId: who.user._id, actor: who.user.name, action: a, detail: d, category: 'user' });
  switch (action) {
    case 'suspend':
    case 'remove':
      if (self) bad(`You cannot ${action} yourself.`);
      if (user.roles.includes('administrator') && (await lastAdmin(id, false)))
        bad('This is the last administrator.');
      await coll.updateOne(
        { _id: id },
        {
          $set:
            action === 'suspend'
              ? { status: 'suspended' }
              : // The address is freed for a new account; the old one is kept with the record.
                {
                  status: 'removed',
                  email: `removed-${id}@removed.invalid`,
                  removedEmail: user.email,
                },
        },
      );
      await endSessions(id);
      await log(
        action === 'suspend' ? 'User suspended' : 'User removed',
        action === 'remove' ? `${user.name} — audit history retained` : user.name,
      );
      return;
    case 'reinstate':
      await coll.updateOne(
        { _id: id },
        { $set: { status: user.passwordHash ? 'active' : 'invited' } },
      );
      await log('User reinstated');
      return;
    case 'unlock':
      await coll.updateOne(
        { _id: id },
        { $set: { failedLogins: 0, 'mfa.failures': 0 }, $unset: { lockedUntil: '' } },
      );
      await log('Account unlocked');
      return;
    case 'resend-invite':
      if (user.status !== 'invited')
        bad('Only someone who has not accepted yet can be sent the invitation again.');
      if (!(await sendInvite(user, who.user.name)))
        throw new HttpError(502, 'mail', 'The email could not be sent. Try again in a minute.');
      await log('Invitation sent again', `${user.name} <${user.email}>`);
      return;
    case 'reset-mfa':
      await coll.updateOne(
        { _id: id },
        {
          $set: { 'mfa.enabled': false, 'mfa.failures': 0 },
          $unset: { 'mfa.secret': '', 'mfa.pendingSecret': '', 'mfa.recoveryHashes': '' },
        },
      );
      await endSessions(id);
      await log(
        'MFA reset',
        `${user.name} — must set it up again${user.mfa.required ? ' (required)' : ''}`,
      );
      return;
    default:
      bad('Unknown action.');
  }
}
