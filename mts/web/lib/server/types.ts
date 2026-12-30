import type { LocationId, NotifyPrefs, RoleId } from '@/lib/api/types';

/** A person who can sign in. The password and MFA secret never leave the server. */
export interface UserDoc {
  _id: string;
  email: string;
  name: string;
  initials: string;
  phone?: string;
  /** Which channels and severities reach them (Admin → Users). */
  notify?: NotifyPrefs;
  roles: RoleId[];
  stationAccess: 'all' | LocationId[];
  status: 'active' | 'invited' | 'suspended' | 'removed';
  passwordHash?: string;
  /** The last five password hashes, newest first: none may be used again. */
  passwordHistory?: string[];
  /** Set for a temporary password: the next sign-in must choose a new one. */
  mustChangePassword: boolean;
  failedLogins: number;
  lockedUntil?: Date;
  mfa: {
    enabled: boolean;
    /** An administrator requires it: they must set it up at their next sign-in. */
    required: boolean;
    /** Encrypted with MFA_KEY (lib/server/mfa.ts). */
    secret?: string;
    /** Being set up, not yet confirmed with a code. */
    pendingSecret?: string;
    recoveryHashes?: string[];
    /** Wrong codes in a row; five lock the account like five wrong passwords. */
    failures?: number;
  };
  createdAt: Date;
  lastLoginAt?: Date;
}

export interface SessionDoc {
  _id: string;
  userId: string;
  createdAt: Date;
  /** The last thing the person did, not the last background refresh. */
  lastActiveAt: Date;
  expiresAt: Date;
  revokedAt?: Date;
  /** Signed in with a password, waiting for the authenticator code. */
  mfaPending: boolean;
  remember: boolean;
}

export interface AuditDoc {
  t: Date;
  actorId?: string;
  actor: string;
  action: string;
  detail: string;
  category: 'user' | 'role' | 'rule' | 'alert' | 'pump' | 'auth' | 'maintenance' | 'organisation' | 'station' | 'recipients';
}
