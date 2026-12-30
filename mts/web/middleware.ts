import { NextResponse, type NextRequest } from 'next/server';
import { PUBLIC_PATHS, SESSION_COOKIE, readSession } from '@/lib/session-token';

/**
 * Nothing is served without a signed-in session. The signed cookie is checked
 * here; the database check (revoked, idle, permissions) happens in every API call.
 *
 * A session waiting for the authenticator code, or for a new password, can reach
 * only the page that finishes it.
 */
const MFA_PATHS = ['/mfa', '/api/mfa/verify', '/api/mfa/setup', '/api/mfa/enable', '/api/logout', '/api/me'];
const PASSWORD_PATHS = ['/set-password', '/api/password', '/api/logout', '/api/me'];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next();

  const claims = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
  const api = pathname.startsWith('/api/');
  if (!claims) {
    if (api) return NextResponse.json({ error: 'signed-out' }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' && !search ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  const only = claims.mfa === 'pending' ? MFA_PATHS : claims.pwd === 'change' ? PASSWORD_PATHS : null;
  if (only && !only.includes(pathname)) {
    if (api) return NextResponse.json({ error: claims.mfa ? 'mfa-required' : 'password-change-required' }, { status: 403 });
    const url = req.nextUrl.clone();
    url.pathname = only[0];
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|robots.txt).*)'],
};
