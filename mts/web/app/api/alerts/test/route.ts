import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/server/audit';
import { HttpError, requireUser } from '@/lib/server/auth';
import { deliver } from '@/lib/server/notify';
import { handle } from '@/lib/server/respond';
import { savedStore } from '@/lib/server/state';

/**
 * Admin → Recipients → Send test alert: the real delivery path (email and web
 * push) to one group, so both are proven before a real alert depends on them.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const who = await requireUser(req);
    if (!who.permissions.has('Manage alert recipients') && !who.permissions.has('Configure thresholds and alert wording'))
      throw new HttpError(403, 'forbidden', 'Your role does not allow sending test alerts.');
    const { groupId } = (await req.json().catch(() => ({}))) as { groupId?: unknown };
    const group = (await savedStore()).recipientGroups.find((g) => g.id === groupId);
    if (!group) throw new HttpError(400, 'invalid', 'Choose a recipient group.');
    if (!group.memberIds.length) throw new HttpError(400, 'invalid', 'This group has no members yet.');
    const rows = await deliver(
      {
        id: `test-${Date.now()}`,
        severity: 'alert',
        title: `Test alert to ${group.label}`,
        body: `A test from the MTS Weather Monitoring Portal, sent by ${who.user.name}. If you can read this, alerts reach you.`,
        path: '/alerts',
        test: true,
      },
      [group.id],
      ['email', 'push'],
    );
    await audit({
      actorId: who.user._id,
      actor: who.user.name,
      action: 'Test alert sent',
      detail: `${group.label}: ${rows.filter((r) => r.ok).length} sent, ${rows.filter((r) => !r.ok).length} not`,
      category: 'recipients',
    });
    return NextResponse.json({ rows });
  });
}
