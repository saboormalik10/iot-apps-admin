import { NextResponse, type NextRequest } from 'next/server';
import { runEngine } from '@/lib/server/engine';
import { checkIngestToken, ingest } from '@/lib/server/ingest';
import { handle } from '@/lib/server/respond';

/** Readings from the upload agent; the alert engine runs on them straight away. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    checkIngestToken(req.headers.get('authorization'));
    const result = await ingest(await req.json().catch(() => null));
    const raised = result.accepted ? await runEngine(result.stations) : [];
    return NextResponse.json({ ...result, alerts: raised.map((e) => ({ id: e.id, severity: e.severity, message: e.message })) });
  });
}
