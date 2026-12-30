'use client';

import { useSearchParams } from 'next/navigation';
import { fmtTime } from '@/lib/format';

/** "You can try again at 14:47" — from the time the server locked the account until. */
export function LockedUntil() {
  const until = Number(useSearchParams().get('until'));
  if (!Number.isFinite(until) || until <= 0)
    return <>You can try again after that, or ask an administrator to unlock it now.</>;
  return (
    <>
      You can try again at <strong>{fmtTime(until)}</strong>, or ask an administrator to unlock it
      now.
    </>
  );
}
