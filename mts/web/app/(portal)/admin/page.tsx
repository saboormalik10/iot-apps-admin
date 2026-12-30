'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { mayOpenAdmin } from '@/lib/permissions';

/** Admin opens on the first screen the person's role allows. */
const ORDER = ['/admin/users', '/admin/rules', '/admin/recipients', '/admin/stations', '/admin/sensors', '/admin/rain-test'];

export default function Page() {
  const router = useRouter();
  useEffect(() => {
    router.replace(ORDER.find(mayOpenAdmin) ?? '/');
  }, [router]);
  return null;
}
