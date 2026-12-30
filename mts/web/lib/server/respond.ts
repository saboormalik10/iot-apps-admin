import 'server-only';
import { NextResponse } from 'next/server';
import { HttpError } from './auth';

/** Runs a route body; an HttpError becomes its JSON reply, anything else a 500 that hides details. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError)
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
    console.error('[mts api]', e);
    return NextResponse.json({ error: 'server', message: 'Something went wrong on the server.' }, { status: 500 });
  }
}
