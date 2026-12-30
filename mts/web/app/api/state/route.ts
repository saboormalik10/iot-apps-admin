import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/server/auth';
import { handle } from '@/lib/server/respond';
import { changesSince, commitChanges, type AuditInput } from '@/lib/server/state';
import type { OverlayOp } from '@/lib/state/overlay';

/** Saved changes since a revision (all of them for 0). The portal asks every 30 seconds. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requireUser(req);
    const since = Math.max(0, Number(req.nextUrl.searchParams.get('since')) || 0);
    return NextResponse.json(await changesSince(since));
  });
}

/** Saves one or more changes together, with the audit entry that describes them. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const who = await requireUser(req);
    const body = (await req.json().catch(() => ({}))) as { ops?: OverlayOp[]; audit?: AuditInput };
    const docs = await commitChanges(who, body.ops ?? [], body.audit);
    return NextResponse.json({ docs });
  });
}
