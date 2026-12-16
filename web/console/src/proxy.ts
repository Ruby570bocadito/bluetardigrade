// Next.js request proxy (formerly "middleware"): the console-wide
// access gate plus the per-request content security policy. Every
// page, asset and API route passes through here first; see
// lib/access.ts for the access threat model.
//
// CSP: the console renders attacker-controllable telemetry (command
// lines, file paths, registry values) fetched from monitored endpoints.
// React escapes text nodes, but defense in depth demands the browser
// itself refuse anything the app did not ask for. Production script-src
// is nonce-based: this proxy mints a fresh nonce per request, publishes
// the policy on the REQUEST headers (Next.js parses it and signs its
// bootstrap/flight scripts with the same nonce) and on the response.
// 'strict-dynamic' lets the signed bootstrap load its own chunks while
// every external script origin stays blocked. The one hand-written
// inline script (theme boot in app/layout.tsx) carries the nonce via
// the x-nonce request header. Dev keeps 'unsafe-inline'/'unsafe-eval'
// for the React refresh runtime. style-src stays 'unsafe-inline':
// Tailwind + component-level inline styles and the reactbits
// animation keyframes.
// The engine stays same-origin; the local analyst hub has its own port.
// Keep HTTP polling and WebSocket origins aligned with the client URL
// (NEXT_PUBLIC_CONSOLE_URL, same value the client bundle inlines).
//   - img-src data:: inline chart markers and data URIs.
// X-Frame-Options + frame-ancestors (next.config.ts): the console must
// never be framed (clickjacking on a kill-adjacent UI).
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { authorized, unauthorizedResponse } from './lib/access'
import { legacyTarget } from './lib/legacy-links'
import { safeNext } from './lib/login'
import { requestIsHttps } from './lib/sessions'

// Reachable without a session: the sign-in page, its form target, the
// favicon and what installing the console as an app needs (the web app
// manifest and its icons: the browser fetches them without the session
// cookie, and they say nothing the sign-in page does not). Everything
// else, the bundle under /_next included, stays behind the gate.
const PUBLIC_PATHS = new Set([
  '/login', '/api/console/login', '/icon.svg', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png',
])

// A browser opening a console page without a session is sent to the
// sign-in page (keeping where it was going); API calls, assets and
// non-browser clients get the 401 JSON instead of a redirect.
function refuse(request: NextRequest): Response | NextResponse {
  const { pathname, search } = request.nextUrl
  const page = request.method === 'GET' && !pathname.startsWith('/api/') && !pathname.startsWith('/_next/') &&
    (request.headers.get('accept') ?? '').includes('text/html')
  if (!page) return unauthorizedResponse()
  // the proxy must answer with an absolute Location (a relative one is
  // a 500 here, unlike in route handlers): built on the request's own URL
  const target = request.nextUrl.clone()
  target.pathname = '/login'
  target.search = `?next=${encodeURIComponent(safeNext(pathname + search))}`
  const res = NextResponse.redirect(target, 303)
  res.headers.set('cache-control', 'no-store')
  return res
}

const isDev = process.env.NODE_ENV !== 'production'

const hubUrl = new URL(process.env.NEXT_PUBLIC_CONSOLE_URL || 'http://localhost:3003', 'http://localhost:3000')
if (!['http:', 'https:'].includes(hubUrl.protocol)) throw new Error('NEXT_PUBLIC_CONSOLE_URL must use HTTP(S)')
const hubOrigin = hubUrl.origin
const hubSocketOrigin = hubOrigin.replace(/^http/, 'ws')

function contentSecurityPolicy(nonce: string): string {
  const scriptSrc = isDev
    ? "'self' 'unsafe-inline' 'unsafe-eval'"
    : `'self' 'nonce-${nonce}' 'strict-dynamic'`
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src 'self' ${hubOrigin} ${hubSocketOrigin}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

// HSTS only when the console is reached over HTTPS (a TLS front end
// sets X-Forwarded-Proto): browsers ignore it over plain HTTP, and a
// loopback console has no certificate to pin. No includeSubDomains:
// the console does not own its parent domain.
function withTransportSecurity<T extends Response>(request: NextRequest, response: T): T {
  if (requestIsHttps(request)) response.headers.set('Strict-Transport-Security', 'max-age=31536000')
  return response
}

// An old console link (the classic /?view=…, /v2/…, /movil) goes where
// the same thing lives now (lib/legacy-links), permanently. It runs after
// the access gate, so a link that has to sign in first keeps its
// destination in ?next= and is redirected once the session exists.
function legacyRedirect(request: NextRequest): NextResponse | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const target = legacyTarget(request.nextUrl.pathname, request.nextUrl.search)
  if (!target) return null
  const url = request.nextUrl.clone()
  const query = target.indexOf('?')
  url.pathname = query < 0 ? target : target.slice(0, query)
  url.search = query < 0 ? '' : target.slice(query)
  return NextResponse.redirect(url, 308)
}

export async function proxy(request: NextRequest) {
  if (!PUBLIC_PATHS.has(request.nextUrl.pathname) && !(await authorized(request))) {
    return withTransportSecurity(request, refuse(request))
  }
  const moved = legacyRedirect(request)
  if (moved) return withTransportSecurity(request, moved)
  // 122 bits of entropy from randomUUID, base64url-free ASCII (48 chars,
  // no padding): safe inside a header and a quoted CSP source list.
  const nonce = btoa(crypto.randomUUID())
  const policy = contentSecurityPolicy(nonce)
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  // Request-header copy: Next.js reads it to sign its own bootstrap
  // scripts. Response copy: what the browser actually enforces.
  requestHeaders.set('Content-Security-Policy', policy)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', policy)
  return withTransportSecurity(request, response)
}

export const config = {
  // everything, including /_next assets: a gated console must not leak
  // its bundle (which names the hub URL and the API surface) either
  matcher: '/:path*',
}
