import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/server/auth';
import { pushReady } from '@/lib/server/notify';
import { handle } from '@/lib/server/respond';

/** The public half of the push key pair, which a browser needs to subscribe. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requireUser(req);
    return NextResponse.json({ key: pushReady() ? process.env.VAPID_PUBLIC_KEY : null });
  });
}
