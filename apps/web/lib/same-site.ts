/**
 * CSRF guard for the cookie-authenticated API routes (docs/security-review.md SEC-08). SameSite=Lax already stops most
 * cross-site POSTs; this also refuses them from sibling subdomains and older browsers. Bearer callers (mobile apps,
 * webhooks) are not affected.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { isCrossSiteCookieWrite } from '@autoed/shared/security';

const hostOf = (req: NextRequest) => req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || req.headers.get('host');

export function crossSiteRefusal(req: NextRequest, cookieName: string | null): NextResponse | null {
  // cookieName null: the route SETS the cookie (login), so treat every browser POST as cookie-bound (login CSRF)
  const usesCookie = !req.headers.get('authorization') && (cookieName === null || !!req.cookies.get(cookieName)?.value);
  if (!isCrossSiteCookieWrite({ method: req.method, usesCookie, origin: req.headers.get('origin'), host: hostOf(req), secFetchSite: req.headers.get('sec-fetch-site') })) return null;
  return NextResponse.json({ error: 'cross_site_request' }, { status: 403 });
}
