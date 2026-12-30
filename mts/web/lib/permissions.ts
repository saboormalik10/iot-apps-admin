import { getStore } from '@/lib/mock/store';

/**
 * What the signed-in person's roles allow, in the words Admin → Roles uses.
 * The server checks the same permission on every change; hiding a button here
 * only spares the person a refusal.
 */
export const P = {
  acknowledge: 'Acknowledge alerts',
  users: 'Manage users and roles',
  rules: 'Configure thresholds and alert wording',
  recipients: 'Manage alert recipients',
  maintenance: 'Maintenance mode',
  calibration: 'Calibration and fault flags',
  export: 'Export data',
  audit: 'View audit trail',
} as const;
export type Permission = (typeof P)[keyof typeof P];

export function may(permission: Permission): boolean {
  const me = getStore().me;
  return Boolean(me?.permissions.includes(permission));
}

/** The Admin screens and what opens each one. */
export const ADMIN_TAB_PERMISSION: Record<string, Permission[]> = {
  '/admin/users': [P.users],
  '/admin/roles': [P.users],
  '/admin/rules': [P.rules],
  '/admin/recipients': [P.recipients],
  '/admin/stations': [P.users, P.calibration],
  '/admin/sensors': [P.users],
  '/admin/rain-test': [P.rules],
  '/admin/audit': [P.audit],
  '/admin/system': [P.users],
  '/admin/organisations': [P.users],
};

/** True when the person may open this Admin screen; `/admin/` asks whether any of them. */
export function mayOpenAdmin(href: string): boolean {
  if (href === '/admin/' || href === '/admin') return Object.values(ADMIN_TAB_PERMISSION).some((need) => need.some(may));
  const need = Object.entries(ADMIN_TAB_PERMISSION).find(([h]) => href.startsWith(h))?.[1];
  return need ? need.some(may) : false;
}
