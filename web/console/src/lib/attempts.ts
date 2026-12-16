// Attempt limit for the shared console token (CONSOLE_ACCESS_TOKEN).
// Server-only.
//
// Accounts have a lockout per account (lib/users.ts). The shared token
// has no account to lock, so a console gated by it alone would let
// anyone who reaches it guess without end, at the sign-in form or with
// HTTP Basic. Failures are counted per client and across all clients.
//
// Which client: Next fills X-Forwarded-For with the socket address only
// when a request arrives without one, so whoever reaches the console
// directly can write any address there, and a limit keyed on it could be
// dodged by changing it on every guess (or aimed at someone else's
// address). The header names the client only through reverse proxies
// the operator declares with CONSOLE_TRUSTED_PROXY_HOPS: the address the
// outermost of them saw. Without a declared proxy every token attempt
// shares one count, which is also what a console bound to loopback (the
// launcher's default) sees anyway. The global ceiling holds either way.
//
// A limit that is reached refuses new token checks until its window
// passes; sessions already open keep working (they do not present the
// token). The counters live on globalThis for the same reason the
// sessions do (lib/sessions.ts): the request proxy and the route
// handlers are bundled separately and each would otherwise count alone.

export const TOKEN_FAIL_LIMIT = 10
export const TOKEN_GLOBAL_FAIL_LIMIT = 200
export const TOKEN_FAIL_WINDOW_MS = 5 * 60 * 1000
const MAX_CLIENTS = 2048
const UNKNOWN_CLIENT = 'unknown'
// every attempt when no reverse proxy is declared
export const DIRECT_CLIENT = 'direct'
const MAX_PROXY_HOPS = 8
const ADDRESS_RE = /^[0-9a-f.:[\]%a-z-]+$/

type Count = { count: number; since: number }
type Store = { clients: Map<string, Count>; all: Count }

const shared = globalThis as typeof globalThis & { __sfConsoleTokenAttempts?: Store }

function store(): Store {
  if (!shared.__sfConsoleTokenAttempts) shared.__sfConsoleTokenAttempts = { clients: new Map(), all: { count: 0, since: 0 } }
  return shared.__sfConsoleTokenAttempts
}

const live = (c: Count | undefined, now: number): c is Count => c !== undefined && now - c.since < TOKEN_FAIL_WINDOW_MS

// trustedProxyHops reads CONSOLE_TRUSTED_PROXY_HOPS: how many reverse
// proxies in front of the console append to X-Forwarded-For (0 to 8).
// Anything else means none: the header is then not trusted at all.
export function trustedProxyHops(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.CONSOLE_TRUSTED_PROXY_HOPS ?? '').trim()
  if (!/^\d{1,2}$/.test(raw)) return 0
  const hops = Number(raw)
  return hops <= MAX_PROXY_HOPS ? hops : 0
}

const shown = globalThis as typeof globalThis & { __sfForwardedWarned?: boolean }

// clientAddress names the sender for the per-client count. With N
// declared proxies it is the N-th address from the right of
// X-Forwarded-For (each proxy appends the address it received the
// request from), bounded and lower-cased; a header shorter than that or
// an odd value shares one bucket. With none it is DIRECT_CLIENT.
export function clientAddress(request: Request, hops = trustedProxyHops()): string {
  const header = request.headers.get('x-forwarded-for') ?? ''
  if (hops === 0) {
    if (header.includes(',') && !shown.__sfForwardedWarned) {
      shown.__sfForwardedWarned = true
      console.warn('[console] X-Forwarded-For carries several addresses but CONSOLE_TRUSTED_PROXY_HOPS is not set: wrong-token attempts share one limit. Declare the reverse proxies in front of the console with CONSOLE_TRUSTED_PROXY_HOPS.')
    }
    return DIRECT_CLIENT
  }
  const entries = header.split(',').map((e) => e.trim().toLowerCase())
  const client = entries.length >= hops ? entries[entries.length - hops] : ''
  return client && client.length <= 64 && ADDRESS_RE.test(client) ? client : UNKNOWN_CLIENT
}

// tokenAttemptAllowed says whether a token may be checked for this
// client now. Call it before comparing; a refused attempt is not
// compared at all, so a locked-out guess learns nothing.
export function tokenAttemptAllowed(client: string, now = Date.now()): boolean {
  const s = store()
  if (live(s.all, now) && s.all.count >= TOKEN_GLOBAL_FAIL_LIMIT) return false
  const mine = s.clients.get(client)
  return !(live(mine, now) && mine.count >= TOKEN_FAIL_LIMIT)
}

export function tokenAttemptFailed(client: string, now = Date.now()): void {
  const s = store()
  s.all = live(s.all, now) ? { count: s.all.count + 1, since: s.all.since } : { count: 1, since: now }
  let key = client
  if (!s.clients.has(key) && s.clients.size >= MAX_CLIENTS) {
    for (const [k, c] of s.clients) if (!live(c, now)) s.clients.delete(k)
    // still full of live entries: the newcomers share one bucket rather
    // than pushing out the counts of clients already being limited
    if (s.clients.size >= MAX_CLIENTS) key = UNKNOWN_CLIENT
  }
  const mine = s.clients.get(key)
  s.clients.set(key, live(mine, now) ? { count: mine.count + 1, since: mine.since } : { count: 1, since: now })
}

// A correct token clears the client's own count. The global one only
// ages out: one valid sign-in must not reset a guessing run in progress
// from other addresses.
export function tokenAttemptSucceeded(client: string): void {
  store().clients.delete(client)
}

// test hook
export function resetTokenAttempts(): void {
  shared.__sfConsoleTokenAttempts = undefined
}
