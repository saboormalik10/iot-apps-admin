import { NextResponse, type NextRequest } from 'next/server';
import { HttpError, requireUser } from '@/lib/server/auth';
import { handle } from '@/lib/server/respond';
import { inviteUser, listUsers } from '@/lib/server/users';

/** The people: for managing users, and for choosing alert recipients. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const who = await requireUser(req);
    if (!who.permissions.has('Manage users and roles') && !who.permissions.has('Manage alert recipients'))
      throw new HttpError(403, 'forbidden', 'Your role does not allow seeing the user list.');
    return NextResponse.json(await listUsers());
  });
}

/** Invites someone: they get an email with a link to choose their password. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const who = await requireUser(req, { permission: 'Manage users and roles' });
    return NextResponse.json(await inviteUser(who, await req.json().catch(() => ({}))));
  });
}
