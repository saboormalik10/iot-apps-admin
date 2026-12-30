import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/lib/server/db';
import { runEngine } from '@/lib/server/engine';
import { checkIngestToken } from '@/lib/server/ingest';
import { handle } from '@/lib/server/respond';

/**
 * Runs the engine with no new readings — so a vigilance countdown ends on time
 * even when a station goes quiet. For a scheduler (Vercel cron or the upload
 * agent), every few minutes.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    checkIngestToken(req.headers.get('authorization'));
    const stations = await (await db()).collection('readings').distinct('stationId');
    const raised = stations.length ? await runEngine(stations as string[]) : [];
    return NextResponse.json({ stations: stations.length, alerts: raised.map((e) => ({ id: e.id, severity: e.severity, message: e.message })) });
  });
}
