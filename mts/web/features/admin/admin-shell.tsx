'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useActing } from '@/lib/use-data';
import { SHOW_EXTRAS } from '@/lib/extras';
import { mayOpenAdmin } from '@/lib/permissions';

/**
 * Administration is a group of related screens, not one screen with tabs — the
 * audit trail in particular is a named deliverable ("queryable and exportable"),
 * and burying it in a tab makes it look like an afterthought to a client who is
 * buying accountability.
 */
const TABS: { href: string; label: string; superOnly?: boolean }[] = [
  { href: '/admin/organisations', label: 'Organisations', superOnly: true },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/roles', label: 'Roles' },
  { href: '/admin/rules', label: 'Alert rules' },
  { href: '/admin/stations', label: 'Stations' },
  { href: '/admin/sensors', label: 'Sensor types' },
  { href: '/admin/rain-test', label: 'Rain rule test' },
  { href: '/admin/recipients', label: 'Recipients' },
  { href: '/admin/audit', label: 'Audit trail' },
  { href: '/admin/system', label: 'System & contract' },
];

/** What the proposal shows: Users (Fig 14) and Alert rules (Fig 17), plus the station setup the client asked for on 13 Oct. */
const PROPOSAL_TABS: Record<string, { title: string; intro?: string }> = {
  '/admin/users': { title: 'User management' },
  '/admin/rules': { title: 'Alert & warning rules — configuration' },
  // Client, 9 Nov 2026: "Where do I define these recipients?" — the groups an alert rule sends to.
  '/admin/recipients': { title: 'Recipients' },
  '/admin/stations': { title: 'Stations' },
  // Client, 14 Dec 2026: define types here; a station's sensors are added on its edit page.
  '/admin/sensors': { title: 'Sensor types' },
  // Client, 2 Nov 2026: test cases, a simulation and test data for the 3-day rain rule.
  '/admin/rain-test': { title: '3-day rainfall rule — simulation and test cases' },
};

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isSuperUser } = useActing();
  const tabs = TABS.filter(
    (t) => (SHOW_EXTRAS ? !t.superOnly || isSuperUser : t.href in PROPOSAL_TABS) && mayOpenAdmin(t.href),
  );
  const allowedHere = mayOpenAdmin(pathname);
  const body = allowedHere ? (
    children
  ) : (
    <div className="rounded-lg border bg-card p-6 text-sm">
      <p className="font-medium">Your role cannot open this screen.</p>
      <p className="mt-1 text-muted-foreground">
        {tabs.length
          ? 'Choose one of the screens above, or ask an administrator for access.'
          : 'Administration needs a role that manages users, alert rules or recipients. Ask an administrator.'}
      </p>
    </div>
  );
  if (!SHOW_EXTRAS) {
    const here = Object.entries(PROPOSAL_TABS).find(([href]) => pathname.startsWith(href))?.[1];
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">{here?.title ?? 'Administration'}</h1>
        <nav aria-label="Administration" className="flex flex-wrap gap-1 border-b">
          {tabs.map((t) => {
            const active = pathname.startsWith(t.href);
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  '-mb-px border-b-2 px-3 py-2 text-sm transition-colors',
                  active
                    ? 'border-primary font-medium text-primary-strong'
                    : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
        {body}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Administration</h1>
        <p className="text-sm text-muted-foreground">
          {isSuperUser
            ? 'Signed in as the Super User — every organisation, its users, stations and sensors, and what each organisation’s Administrator may add.'
            : 'MTS manages users, roles, sensors, thresholds, alert wording and recipients directly — no dependency on us for day-to-day changes.'}
        </p>
      </div>
      <nav aria-label="Administration" className="flex flex-wrap gap-1 border-b">
        {tabs.map((t) => {
          const active = pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-sm transition-colors',
                active
                  ? 'border-primary font-medium text-primary-strong'
                  : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {/* Each tab is its own screen, so it gets its own heading rather than
          leaving five different pages all titled "Administration". */}
      <h2 className="sr-only">
        {TABS.find((t) => pathname.startsWith(t.href))?.label ?? 'Administration'}
      </h2>
      {body}
    </div>
  );
}
