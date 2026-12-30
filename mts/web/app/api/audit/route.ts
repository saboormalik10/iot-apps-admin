import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { handle } from '@/lib/server/respond';
import type { AuditDoc } from '@/lib/server/types';

/** The audit trail as recorded by the server, newest first (proposal §8.4). */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requireUser(req, { permission: 'View audit trail' });
    const limit = Math.min(2000, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 500));
    const rows = await (await db())
      .collection<AuditDoc & { _id: unknown }>('audit')
      .find()
      .sort({ t: -1 })
      .limit(limit)
      .toArray();
    return NextResponse.json(
      rows.map((r) => ({ id: String(r._id), t: r.t.getTime(), actor: r.actor, action: r.action, detail: r.detail, category: r.category })),
    );
  });
}
