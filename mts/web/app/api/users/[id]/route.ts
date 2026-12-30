import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/server/auth';
import { handle } from '@/lib/server/respond';
import { actOnUser, updateUser, type UserAction } from '@/lib/server/users';

type Ctx = { params: Promise<{ id: string }> };

/** Edits a person's name, email, roles, station access, contact and MFA requirement. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  return handle(async () => {
    const who = await requireUser(req, { permission: 'Manage users and roles' });
    const { id } = await ctx.params;
    return NextResponse.json(await updateUser(who, id, await req.json().catch(() => ({}))));
  });
}

/** suspend · reinstate · remove · unlock · resend-invite · reset-mfa */
export async function POST(req: NextRequest, ctx: Ctx) {
  return handle(async () => {
    const who = await requireUser(req, { permission: 'Manage users and roles' });
    const { id } = await ctx.params;
    const { action } = (await req.json().catch(() => ({}))) as { action?: UserAction };
    await actOnUser(who, id, action as UserAction);
    return NextResponse.json({ ok: true });
  });
}
