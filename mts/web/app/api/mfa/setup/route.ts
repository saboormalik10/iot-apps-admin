import { NextResponse, type NextRequest } from 'next/server';
import QRCode from 'qrcode';
import { HttpError, requireUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { newSecret, otpauthUri, seal } from '@/lib/server/mfa';
import { handle } from '@/lib/server/respond';
import type { UserDoc } from '@/lib/server/types';

/** Starts setting up an authenticator app: a QR code to scan, and the key to type in by hand. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { user } = await requireUser(req, { allowPending: true });
    if (user.mfa.enabled) throw new HttpError(400, 'enabled', 'Two-factor sign-in is already on.');
    const secret = newSecret();
    await (await db()).collection<UserDoc>('users').updateOne({ _id: user._id }, { $set: { 'mfa.pendingSecret': seal(secret) } });
    const uri = otpauthUri(user.email, secret);
    return NextResponse.json({ qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }), secret, uri });
  });
}
