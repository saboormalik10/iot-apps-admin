import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/lib/server/db';
import { handle } from '@/lib/server/respond';
import { peekToken } from '@/lib/server/tokens';
import type { UserDoc } from '@/lib/server/types';

/** Whether an invitation link is still good, and who it is for — to greet them by name. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const id = await peekToken('invite', req.nextUrl.searchParams.get('token') ?? '');
    const user = id ? await (await db()).collection<UserDoc>('users').findOne({ _id: id, status: 'invited' }) : null;
    return NextResponse.json(user ? { valid: true, name: user.name, email: user.email } : { valid: false });
  });
}
