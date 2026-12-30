import 'server-only';
import { db } from './db';
import type { AuditDoc } from './types';

/** Every sign-in, change and acknowledgement, with who and when (proposal §8.4). */
export async function audit(entry: Omit<AuditDoc, 't'>): Promise<void> {
  await (await db()).collection<AuditDoc>('audit').insertOne({ ...entry, t: new Date() });
}
