// Unit tests for the engine proxy boundary (route.ts). They run the
// REAL route handlers with a stubbed global fetch, so the guards (host
// pinning, same-origin writes) and the bearer pass-through are
// exercised exactly as Next invokes them — no server, no engine.
//
//   bun test            (from web/console/)
//
// The stub records every (url, init) it receives and answers 200 with
// the headers it got, so each assertion can check both what was
// forwarded and whether anything was forwarded at all.

import { describe, expect, test, beforeEach, afterEach } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, pbkdf2Sync } from 'node:crypto'
import { resetUsersCache } from '@/lib/users'

type Captured = { url: string; init: RequestInit }

let captured: Captured[] = []

const realFetch = globalThis.fetch

function stubFetch() {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    captured.push({
      url: String(input),
      init: init ?? {},
    })
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
}

// Import the route module fresh with the env already in place: the
// ENGINE_URL constant is read at module load, the guards read their
// env per request.
async function loadRoute() {
  return import('./route')
}

const ENV_KEYS = [
  'SF_API_TOKEN',
  'CONSOLE_ALLOWED_HOSTS',
  'ENGINE_API_URL',
  'CONSOLE_ACCESS_TOKEN',
  'CONSOLE_ALLOW_UNAUTHENTICATED',
  'CONSOLE_USERS_FILE',
  'CONSOLE_AUDIT_FILE',
] as const

const basic = (password: string, user = 'ana') => 'Basic ' + btoa(`${user}:${password}`)
const savedEnv: Record<string, string | undefined> = {}

describe('engine proxy boundary', () => {
  beforeEach(() => {
    captured = []
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k]
      delete process.env[k]
    }
    stubFetch()
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
  })

  const triageUrl = 'http://127.0.0.1:3000/api/engine/api/alerts/0123456789abcdef/status'

  test('a surface the engine was not started with answers 200 and names its status', async () => {
    const { GET } = await loadRoute()
    const answer = (status: number) => {
      globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'x' }), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    }
    answer(404)
    for (const path of ['/api/respond/state', '/api/respond/audit']) {
      const res = await GET(new Request('http://127.0.0.1:3000/api/engine' + path + '?limit=5'))
      expect(res.status).toBe(200)
      expect(res.headers.get('x-sf-unarmed')).toBe('404')
    }
    // any other 404 is a real "not found"
    const missing = await GET(new Request('http://127.0.0.1:3000/api/engine/api/alerts/0123456789abcdef'))
    expect(missing.status).toBe(404)
    expect(missing.headers.get('x-sf-unarmed')).toBeNull()
    answer(501)
    const ad = await GET(new Request('http://127.0.0.1:3000/api/engine/api/settings/ad'))
    expect(ad.status).toBe(200)
    expect(ad.headers.get('x-sf-unarmed')).toBe('501')
    expect(await ad.json()).toEqual({ error: 'x' })
  })

  test('GET loopback is forwarded with no authorization when no token is set', async () => {
    const { GET } = await loadRoute()
    const res = await GET(new Request('http://127.0.0.1:3000/api/engine/api/stats'))
    expect(res.status).toBe(200)
    expect(captured).toHaveLength(1)
    expect(captured[0].url).toBe('http://127.0.0.1:7778/api/stats')
    expect((captured[0].init.headers as Record<string, string>).authorization).toBeUndefined()
    expect(captured[0].init.body).toBeUndefined()
    expect(captured[0].init.signal).toBeDefined()
  })

  test('SF_API_TOKEN rides every forwarded request (the README promise)', async () => {
    process.env.SF_API_TOKEN = 'secret-token'
    const { GET, POST } = await loadRoute()
    await GET(new Request('http://127.0.0.1:3000/api/engine/api/stats'))
    expect((captured[0].init.headers as Record<string, string>).authorization).toBe('Bearer secret-token')
    const res = await POST(
      new Request(triageUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000' },
        body: JSON.stringify({ status: 'closed' }),
      }),
    )
    expect(res.status).toBe(200)
    expect((captured[1].init.headers as Record<string, string>).authorization).toBe('Bearer secret-token')
    expect(captured[1].init.body).toBe(JSON.stringify({ status: 'closed' }))
  })

  test('non-loopback host is refused loud (fail-loud, names the escape hatch)', async () => {
    const { GET } = await loadRoute()
    const res = await GET(new Request('http://evil.example:3000/api/engine/api/stats'))
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: string; hint: string }
    expect(body.error).toBe('host_not_allowed')
    expect(body.hint).toContain('CONSOLE_ALLOWED_HOSTS')
    expect(captured).toHaveLength(0) // nothing reached the engine
  })

  test('CONSOLE_ALLOWED_HOSTS opens a non-loopback host only with credentials', async () => {
    process.env.CONSOLE_ALLOWED_HOSTS = 'lab.example'
    const { GET } = await loadRoute()
    // exposed beyond loopback with no credential configured: refused
    let res = await GET(new Request('http://lab.example:3000/api/engine/api/stats'))
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error: string }).error).toBe('console_auth_not_configured')
    // ...and that refusal covers spoofed loopback Host headers too
    res = await GET(new Request('http://lab.example:3000/api/engine/api/stats', { headers: { host: 'localhost' } }))
    expect(res.status).toBe(403)
    expect(captured).toHaveLength(0)
    // with a console token the host is served to authenticated callers
    process.env.CONSOLE_ACCESS_TOKEN = 'console-secret'
    res = await GET(new Request('http://lab.example:3000/api/engine/api/stats', { headers: { authorization: basic('console-secret') } }))
    expect(res.status).toBe(200)
    expect(captured).toHaveLength(1)
  })

  test('CONSOLE_ALLOW_UNAUTHENTICATED declares an authenticating front end', async () => {
    process.env.CONSOLE_ALLOWED_HOSTS = 'lab.example'
    process.env.CONSOLE_ALLOW_UNAUTHENTICATED = '1'
    const { GET } = await loadRoute()
    const res = await GET(new Request('http://lab.example:3000/api/engine/api/stats'))
    expect(res.status).toBe(200)
    expect(captured).toHaveLength(1)
  })

  test('CONSOLE_ACCESS_TOKEN gates every request, spoofed loopback Host included', async () => {
    process.env.CONSOLE_ACCESS_TOKEN = 'console-secret'
    process.env.SF_API_TOKEN = 'engine-secret'
    const { GET, POST } = await loadRoute()
    for (const authorization of [undefined, basic('wrong'), 'Bearer console-secret', 'Basic !!!']) {
      const headers: Record<string, string> = { host: 'localhost:3000' }
      if (authorization) headers.authorization = authorization
      const res = await GET(new Request('http://127.0.0.1:3000/api/engine/api/alerts', { headers }))
      expect(res.status).toBe(401)
      // no Basic challenge: browsers sign in on /login, never the native prompt
      expect(res.headers.get('www-authenticate')).toBeNull()
      expect((await res.json()).hint).toContain('/login')
    }
    const post = await POST(new Request(triageUrl, { method: 'POST', body: JSON.stringify({ status: 'closed' }) }))
    expect(post.status).toBe(401)
    expect(captured).toHaveLength(0) // the engine token never left the console
    const ok = await GET(new Request('http://127.0.0.1:3000/api/engine/api/alerts', { headers: { authorization: basic('console-secret', 'any user') } }))
    expect(ok.status).toBe(200)
    expect((captured[0].init.headers as Record<string, string>).authorization).toBe('Bearer engine-secret')
  })

  test('IPv6 loopback and normalized DNS loopback are accepted', async () => {
    const { GET } = await loadRoute()
    for (const host of ['[::1]:3000', 'LOCALHOST.:3000', '127.0.0.1:3000']) {
      const res = await GET(new Request('http://localhost:3000/api/engine/api/stats', { headers: { host } }))
      expect(res.status).toBe(200)
    }
    expect(captured).toHaveLength(3)
  })

  test('malformed authorities and lookalike loopback hosts fail closed', async () => {
    const { GET } = await loadRoute()
    for (const host of ['localhost@evil.example', 'localhost.evil.example', 'localhost/path', 'localhost?x=1', '[::1', 'localhost:bad']) {
      const res = await GET(new Request('http://localhost:3000/api/engine/api/stats', { headers: { host } }))
      expect(res.status).toBe(403)
    }
    expect(captured).toHaveLength(0)
  })

  test('oversized triage is refused before forwarding, including multibyte text', async () => {
    const { POST } = await loadRoute()
    for (const body of ['x'.repeat(8193), '€'.repeat(3000)]) {
      const res = await POST(new Request(triageUrl, { method: 'POST', body }))
      expect(res.status).toBe(413)
    }
    expect(captured).toHaveLength(0)
  })

  test('cross-site triage POST is refused before anything is forwarded', async () => {
    const { POST } = await loadRoute()
    const res = await POST(
      new Request(triageUrl, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', origin: 'http://evil.example' },
        body: JSON.stringify({ status: 'closed' }),
      }),
    )
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('cross_site_write')
    expect(captured).toHaveLength(0)
  })

  test('sec-fetch-site cross-site is refused even with a matching origin-less request', async () => {
    const { POST } = await loadRoute()
    const res = await POST(
      new Request(triageUrl, {
        method: 'POST',
        headers: { 'sec-fetch-site': 'cross-site' },
        body: JSON.stringify({ status: 'closed' }),
      }),
    )
    expect(res.status).toBe(403)
    expect(captured).toHaveLength(0)
  })

  test('an opaque origin (Origin: null from a sandboxed frame) is refused', async () => {
    const { POST } = await loadRoute()
    for (const site of ['cross-site', '']) {
      const res = await POST(
        new Request(triageUrl, {
          method: 'POST',
          headers: { origin: 'null', 'sec-fetch-site': site },
          body: JSON.stringify({ status: 'closed' }),
        }),
      )
      expect(res.status).toBe(403)
    }
    expect(captured).toHaveLength(0)
  })

  test('headerless clients (curl, smokes) keep forwarding the triage POST', async () => {
    const { POST } = await loadRoute()
    const res = await POST(
      new Request(triageUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'acknowledged', note: 'from the dev smoke' }),
      }),
    )
    expect(res.status).toBe(200)
    expect(captured).toHaveLength(1)
    expect(captured[0].url).toBe('http://127.0.0.1:7778/api/alerts/0123456789abcdef/status')
  })

  test('same-origin POST (the console itself) still works', async () => {
    const { POST } = await loadRoute()
    const res = await POST(
      new Request(triageUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000' },
        body: JSON.stringify({ status: 'closed' }),
      }),
    )
    expect(res.status).toBe(200)
    expect(captured).toHaveLength(1)
  })

  // The default console (loopback, no credentials) answers whoever asks:
  // a page on another site must not be able to make it query the engine.
  test('a cross-site GET is refused before anything is forwarded', async () => {
    const { GET } = await loadRoute()
    const url = 'http://localhost:3000/api/engine/api/reputation?ip=203.0.113.7'
    const cross: Record<string, string>[] = [
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' },
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
      { origin: 'https://evil.example' },
      { origin: 'null' },
    ]
    for (const headers of cross) {
      const res = await GET(new Request(url, { headers: { host: 'localhost:3000', ...headers } }))
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error: string }).error).toBe('cross_site_read')
    }
    expect(captured).toHaveLength(0)
  })

  test('the console itself, a typed address and headerless clients keep reading', async () => {
    const { GET } = await loadRoute()
    const url = 'http://localhost:3000/api/engine/api/alerts/export?format=csv'
    const own: Record<string, string>[] = [
      {}, // curl, the dev-tests smokes
      { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' }, // fetch and EventSource of the console
      { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' }, // an export link clicked in the console
      { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' }, // address bar, bookmark
      { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:3000' },
    ]
    for (const headers of own) {
      const res = await GET(new Request(url, { headers: { host: 'localhost:3000', ...headers } }))
      expect(res.status).toBe(200)
    }
    expect(captured).toHaveLength(own.length)
  })

  test('malformed Origin is never forwarded on', async () => {
    const { POST } = await loadRoute()
    const res = await POST(
      new Request(triageUrl, {
        method: 'POST',
        headers: { origin: 'not-a-url' },
        body: JSON.stringify({ status: 'closed' }),
      }),
    )
    expect(res.status).toBe(403)
    expect(captured).toHaveLength(0)
  })

  test('the write allowlist forwards each console write with its own method', async () => {
    const { POST, PATCH, DELETE } = await loadRoute()
    const base = 'http://127.0.0.1:3000/api/engine'
    const calls: [typeof POST, string, string][] = [
      [POST, 'POST', '/api/incidents'],
      [PATCH, 'PATCH', '/api/incidents/0123456789abcdef'],
      [POST, 'POST', '/api/incidents/0123456789abcdef/alerts'],
      [POST, 'POST', '/api/incidents/0123456789abcdef/notes'],
      [POST, 'POST', '/api/rules/test'],
      [POST, 'POST', '/api/suppressions'],
      [DELETE, 'DELETE', '/api/suppressions?rule_id=r&host=lab'],
      [POST, 'POST', '/api/scenarios/run'],
    ]
    for (const [handler, method, path] of calls) {
      const res = await handler(new Request(base + path, {
        method,
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000' },
        body: method === 'DELETE' ? undefined : JSON.stringify({ title: 'x' }),
      }))
      expect(res.status).toBe(200)
    }
    expect(captured.map((c) => `${c.init.method} ${new URL(c.url).pathname}`)).toEqual(
      calls.map(([, method, path]) => `${method} ${path.split('?')[0]}`),
    )
    expect(captured[6].url).toContain('?rule_id=r&host=lab')
    expect(captured[7].url).toBe('http://127.0.0.1:7778/api/scenarios/run')
  })

  test('assignment writes (TEAM-3) travel the proxy like the status route', async () => {
    const { POST } = await loadRoute()
    const res = await POST(
      new Request('http://127.0.0.1:3000/api/engine/api/alerts/0123456789abcdef/assign', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000' },
        body: JSON.stringify({ assignee: 'luis', by: 'consola' }),
      }),
    )
    expect(res.status).toBe(200)
    expect(captured[0].url).toBe('http://127.0.0.1:7778/api/alerts/0123456789abcdef/assign')
    expect(captured[0].init.body).toBe(JSON.stringify({ assignee: 'luis', by: 'consola' }))
    const batch = await POST(
      new Request('http://127.0.0.1:3000/api/engine/api/alerts/assign-batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000' },
        body: JSON.stringify({ ids: ['0123456789abcdef', 'fedcba9876543210'], assignee: '', by: 'consola' }),
      }),
    )
    expect(batch.status).toBe(200)
    expect(captured[1].url).toBe('http://127.0.0.1:7778/api/alerts/assign-batch')
    // the same 8 KiB cap as the engine stops oversized batches here
    const big = await POST(
      new Request('http://127.0.0.1:3000/api/engine/api/alerts/assign-batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000' },
        body: 'x'.repeat(8193),
      }),
    )
    expect(big.status).toBe(413)
    expect(captured).toHaveLength(2)
  })

  test('the operator credential is forwarded on the kill route only', async () => {
    const { POST } = await loadRoute()
    const headers = { 'content-type': 'application/json', 'x-sf-operator-token': 'operator-secret' }
    await POST(new Request('http://127.0.0.1:3000/api/engine/api/respond/kill', { method: 'POST', headers, body: '{}' }))
    await POST(new Request('http://127.0.0.1:3000/api/engine/api/incidents', { method: 'POST', headers, body: '{}' }))
    const sent: (string | undefined)[] = captured.map((c) => (c.init.headers as Record<string, string | undefined>)['x-sf-operator-token'])
    expect(sent).toEqual(['operator-secret', undefined])
  })

  test('PATCH outside incidents, unknown ids and oversized incident bodies are refused', async () => {
    const { PATCH, POST, DELETE } = await loadRoute()
    const base = 'http://127.0.0.1:3000/api/engine'
    expect((await PATCH(new Request(base + '/api/rules', { method: 'PATCH', body: '{}' }))).status).toBe(405)
    expect((await PATCH(new Request(base + '/api/incidents/NOT-AN-ID', { method: 'PATCH', body: '{}' }))).status).toBe(405)
    expect((await DELETE(new Request(base + '/api/incidents/0123456789abcdef', { method: 'DELETE' }))).status).toBe(405)
    const big = await POST(new Request(base + '/api/incidents', { method: 'POST', body: 'x'.repeat(33 * 1024) }))
    expect(big.status).toBe(413)
    expect(captured).toHaveLength(0)
  })

  test('cross-site PATCH and DELETE are refused like POST', async () => {
    const { PATCH, DELETE } = await loadRoute()
    const base = 'http://127.0.0.1:3000/api/engine'
    const cross = { 'sec-fetch-site': 'cross-site' }
    expect((await PATCH(new Request(base + '/api/incidents/0123456789abcdef', { method: 'PATCH', headers: cross, body: '{}' }))).status).toBe(403)
    expect((await DELETE(new Request(base + '/api/suppressions?rule_id=r', { method: 'DELETE', headers: cross }))).status).toBe(403)
    expect(captured).toHaveLength(0)
  })

  test('the read-only contract is untouched: non-triage POST answers 405', async () => {
    const { POST } = await loadRoute()
    const res = await POST(
      new Request('http://127.0.0.1:3000/api/engine/api/rules', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rule: 'x' }),
      }),
    )
    expect(res.status).toBe(405)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('read_only')
    expect(captured).toHaveLength(0)
  })
})

describe('engine proxy with analyst accounts', () => {
  const SALT = Buffer.from('fedcba9876543210')
  const account = (user: string, role: string) => ({
    user,
    role,
    password: `pbkdf2-sha256$100000$${SALT.toString('base64url')}$${pbkdf2Sync(`clave-de-${user}`, SALT, 100_000, 32, 'sha256').toString('base64url')}`,
  })
  const as = (user: string) => ({ authorization: basic(`clave-de-${user}`, user), 'content-type': 'application/json' })
  const base = 'http://127.0.0.1:3000/api/engine'
  let audit = ''

  beforeEach(() => {
    captured = []
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k]
      delete process.env[k]
    }
    const dir = mkdtempSync(join(tmpdir(), 'sf-route-users-'))
    const users = join(dir, 'users.json')
    writeFileSync(users, JSON.stringify({ users: [account('ana', 'analyst'), account('luis', 'viewer'), account('jefa', 'admin')] }))
    audit = join(dir, 'audit.jsonl')
    process.env.CONSOLE_USERS_FILE = users
    process.env.CONSOLE_AUDIT_FILE = audit
    resetUsersCache()
    stubFetch()
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
  })

  test('reads need an account', async () => {
    const { GET } = await loadRoute()
    expect((await GET(new Request(base + '/api/stats'))).status).toBe(401)
    expect((await GET(new Request(base + '/api/stats', { headers: as('luis') }))).status).toBe(200)
    expect(captured).toHaveLength(1)
  })

  test('administration reads need an administrator; telemetry reads stay open to every account', async () => {
    const { GET } = await loadRoute()
    const admin = ['/api/settings/notify', '/api/settings/ad', '/api/settings/groups', '/api/enroll', '/api/respond/audit?limit=50', '/metrics']
    for (const path of admin) {
      for (const user of ['luis', 'ana']) {
        const res = await GET(new Request(base + path, { headers: as(user) }))
        expect(res.status).toBe(403)
        const body = (await res.json()) as { error: string; hint: string }
        expect(body.error).toBe('role_forbidden')
        expect(body.hint).toContain('administrador')
      }
      expect(captured).toHaveLength(0)
      expect((await GET(new Request(base + path, { headers: as('jefa') }))).status).toBe(200)
      expect(captured.pop()?.url).toBe('http://127.0.0.1:7778' + path)
    }
    // what the console shows a viewer keeps working
    const open = ['/api/stats', '/api/alerts?limit=5', '/api/events', '/api/rules', '/api/stream', '/api/suppressions', '/api/sequences',
      '/api/respond/state', '/api/groups', '/api/fleet', '/api/incidents', '/api/ad/status', '/api/ad/objects/users?q=ana', '/api/reputation?ip=203.0.113.7']
    for (const path of open) {
      expect((await GET(new Request(base + path, { headers: as('luis') }))).status).toBe(200)
    }
    expect(captured).toHaveLength(open.length)
  })

  test('a spelling the engine would still route does not get around the read table', async () => {
    const { GET } = await loadRoute()
    const { readRole } = await import('@/lib/engine-reads')
    const spellings = ['/api/%73ettings/ad', '/api//settings/ad', '/api/settings//notify', '/api/settings/', '/api/enroll/', '/%6detrics', '/api/respond/%61udit', '/api\\settings/ad']
    for (const path of spellings) {
      expect(readRole(path)).toBe('admin')
      expect((await GET(new Request(base + path, { headers: as('luis') }))).status).toBe(403)
    }
    for (const path of ['/api/%zz', '/api/x/%2e%2e/settings/ad', '/api/./settings/ad']) expect(readRole(path)).toBe('malformed')
    expect((await GET(new Request(base + '/api/x/%2e%2e/settings/ad', { headers: as('luis') }))).status).not.toBe(200)
    // near misses are not administration reads
    for (const path of ['/api/settingsx', '/api/enrollment', '/api/respond/state', '/api/respond/auditx', '/metricsx', '/api/stats']) expect(readRole(path)).toBeNull()
    expect(captured).toHaveLength(0)
    // refused reads are not written to the audit trail (it records writes)
    expect(() => readFileSync(audit, 'utf8')).toThrow()
  })

  test('accounts are a credential: a phone reaches the console by name without the shared token', async () => {
    process.env.CONSOLE_ALLOWED_HOSTS = 'soc.acme.local'
    const { GET } = await loadRoute()
    const phone = (headers: Record<string, string> = {}) => new Request('http://soc.acme.local/api/engine/api/stats', { headers: { host: 'soc.acme.local', ...headers } })
    // no session, no account credential: refused as unauthenticated, never forwarded
    expect((await GET(phone())).status).toBe(401)
    // a signed-in account is served on the allowed name
    expect((await GET(phone(as('luis')))).status).toBe(200)
    expect(captured).toHaveLength(1)
    // a name that is not allowed still is not
    expect((await GET(new Request('http://otro.acme.local/api/engine/api/stats', { headers: { host: 'otro.acme.local', ...as('luis') } }))).status).toBe(403)
  })

  test('the account name replaces "by" on attributed writes', async () => {
    const { POST } = await loadRoute()
    const res = await POST(new Request(base + '/api/alerts/0123456789abcdef/status', { method: 'POST', headers: as('ana'), body: JSON.stringify({ status: 'closed', by: 'consola' }) }))
    expect(res.status).toBe(200)
    expect(JSON.parse(String(captured[0].init.body))).toEqual({ status: 'closed', by: 'ana' })
    await POST(new Request(base + '/api/incidents/0123456789abcdef/notes', { method: 'POST', headers: as('ana'), body: JSON.stringify({ text: 'revisado', by: 'otra persona' }) }))
    expect(JSON.parse(String(captured[1].init.body)).by).toBe('ana')
  })

  test('assignment is analyst-only and attributed like triage', async () => {
    const { POST } = await loadRoute()
    // a viewer cannot assign, single or batch
    const denied = await POST(new Request(base + '/api/alerts/0123456789abcdef/assign', { method: 'POST', headers: as('luis'), body: '{"assignee":"luis"}' }))
    expect(denied.status).toBe(403)
    expect(((await denied.json()) as { error: string }).error).toBe('role_forbidden')
    expect((await POST(new Request(base + '/api/alerts/assign-batch', { method: 'POST', headers: as('luis'), body: '{"ids":["0123456789abcdef"],"assignee":"luis"}' }))).status).toBe(403)
    expect(captured).toHaveLength(0)
    // the analyst's account name replaces "by"; the assignee (the
    // recipient) survives untouched, including the empty unassign
    const ok = await POST(new Request(base + '/api/alerts/0123456789abcdef/assign', { method: 'POST', headers: as('ana'), body: JSON.stringify({ assignee: 'luis', by: 'otra persona' }) }))
    expect(ok.status).toBe(200)
    expect(JSON.parse(String(captured[0].init.body))).toEqual({ assignee: 'luis', by: 'ana' })
    const batch = await POST(new Request(base + '/api/alerts/assign-batch', { method: 'POST', headers: as('ana'), body: JSON.stringify({ ids: ['0123456789abcdef'], assignee: '', by: 'otra' }) }))
    expect(batch.status).toBe(200)
    expect(JSON.parse(String(captured[1].init.body))).toEqual({ ids: ['0123456789abcdef'], assignee: '', by: 'ana' })
  })

  test('a viewer cannot triage, an analyst cannot kill, and both are audited', async () => {
    const { POST, DELETE } = await loadRoute()
    const denied = await POST(new Request(base + '/api/alerts/0123456789abcdef/status', { method: 'POST', headers: as('luis'), body: '{"status":"closed"}' }))
    expect(denied.status).toBe(403)
    expect(((await denied.json()) as { error: string }).error).toBe('role_forbidden')
    expect((await DELETE(new Request(base + '/api/suppressions?rule_id=r', { method: 'DELETE', headers: as('luis') }))).status).toBe(403)
    expect((await POST(new Request(base + '/api/scenarios/run', { method: 'POST', headers: as('luis'), body: '{}' }))).status).toBe(403)
    expect((await POST(new Request(base + '/api/respond/kill', { method: 'POST', headers: as('ana'), body: '{}' }))).status).toBe(403)
    expect(captured).toHaveLength(0)
    // a viewer may still dry-run a rule: it changes nothing
    expect((await POST(new Request(base + '/api/rules/test', { method: 'POST', headers: as('luis'), body: '{}' }))).status).toBe(200)
    expect((await POST(new Request(base + '/api/respond/kill', { method: 'POST', headers: as('jefa'), body: '{}' }))).status).toBe(200)
    const lines = readFileSync(audit, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines.map((l) => `${l.user}:${l.outcome}`)).toEqual(['luis:denied', 'luis:denied', 'luis:denied', 'ana:denied', 'luis:ok', 'jefa:ok'])
    expect(lines[5]).toMatchObject({ method: 'POST', path: '/api/respond/kill', role: 'admin', status: 200 })
  })

  test('only an administrator enrolls machines, under their own name', async () => {
    const { POST } = await loadRoute()
    const approve = base + '/api/enroll/hosts/enr-pc-aula3-01-a1b2c3/approve'
    expect((await POST(new Request(base + '/api/enroll/tokens', { method: 'POST', headers: as('ana'), body: '{}' }))).status).toBe(403)
    expect((await POST(new Request(approve, { method: 'POST', headers: as('ana'), body: '{}' }))).status).toBe(403)
    expect(captured).toHaveLength(0)
    expect((await POST(new Request(base + '/api/enroll/tokens', { method: 'POST', headers: as('jefa'), body: JSON.stringify({ label: 'aula 3', by: 'otra' }) }))).status).toBe(200)
    expect(JSON.parse(String(captured[0].init.body))).toEqual({ label: 'aula 3', by: 'jefa' })
    expect((await POST(new Request(approve, { method: 'POST', headers: as('jefa'), body: '{}' }))).status).toBe(200)
    expect((await POST(new Request(base + '/api/enroll/tokens/0a1b2c3d/revoke', { method: 'POST', headers: as('jefa'), body: '{}' }))).status).toBe(200)
    // any other shape never reaches the engine
    for (const path of ['/api/enroll/hosts/enr-pc-1-a1b2c3/delete', '/api/enroll/hosts/../tokens/approve', '/api/enroll/tokens/xyz/revoke']) {
      expect((await POST(new Request(base + path, { method: 'POST', headers: as('jefa'), body: '{}' }))).status).toBe(405)
    }
    expect(captured).toHaveLength(3)
    const lines = readFileSync(audit, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines.map((l) => `${l.user}:${l.outcome}`)).toEqual(['ana:denied', 'ana:denied', 'jefa:ok', 'jefa:ok', 'jefa:ok'])
  })

  test('only an administrator saves the AD connector and the host groups (PUT travels the proxy)', async () => {
    const { POST, PUT } = await loadRoute()
    const writes: [typeof POST, string, string][] = [
      [PUT, 'PUT', '/api/settings/ad'],
      [POST, 'POST', '/api/ad/test'],
      [PUT, 'PUT', '/api/settings/groups'],
    ]
    for (const [handler, method, path] of writes) {
      expect((await handler(new Request(base + path, { method, headers: as('ana'), body: '{}' }))).status).toBe(403)
    }
    expect(captured).toHaveLength(0)
    for (const [handler, method, path] of writes) {
      expect((await handler(new Request(base + path, { method, headers: as('jefa'), body: '{"groups":[]}' }))).status).toBe(200)
    }
    expect(captured.map((c) => `${c.init.method} ${new URL(c.url).pathname}`)).toEqual(['PUT /api/settings/ad', 'POST /api/ad/test', 'PUT /api/settings/groups'])
    // any other PUT stays read-only
    expect((await PUT(new Request(base + '/api/rules', { method: 'PUT', headers: as('jefa'), body: '{}' }))).status).toBe(405)
    // the groups body may be large, but not unbounded
    const huge = JSON.stringify({ groups: [{ name: 'a', hosts: ['x'.repeat(300 * 1024)] }] })
    expect((await PUT(new Request(base + '/api/settings/groups', { method: 'PUT', headers: as('jefa'), body: huge }))).status).toBe(413)
  })

  test('only an administrator saves and tests the notification channels', async () => {
    const { POST, PUT } = await loadRoute()
    const writes: [typeof POST, string, string][] = [
      [PUT, 'PUT', '/api/settings/notify'],
      [POST, 'POST', '/api/notify/test'],
    ]
    for (const [handler, method, path] of writes) {
      expect((await handler(new Request(base + path, { method, headers: as('ana'), body: '{}' }))).status).toBe(403)
    }
    expect(captured).toHaveLength(0)
    for (const [handler, method, path] of writes) {
      expect((await handler(new Request(base + path, { method, headers: as('jefa'), body: '{"channels":[]}' }))).status).toBe(200)
    }
    expect(captured.map((c) => `${c.init.method} ${new URL(c.url).pathname}`)).toEqual(['PUT /api/settings/notify', 'POST /api/notify/test'])
    // the body cap mirrors the engine's (32 KiB)
    const huge = JSON.stringify({ channels: [{ type: 'slack', name: 'x'.repeat(33 * 1024) }] })
    expect((await PUT(new Request(base + '/api/settings/notify', { method: 'PUT', headers: as('jefa'), body: huge }))).status).toBe(413)
  })

  test('only an administrator sends the M-4 SQL console, body verbatim', async () => {
    const { POST } = await loadRoute()
    const body = JSON.stringify({ sql: 'SELECT alert_id FROM alerts LIMIT 1' })
    // analyst is refused before the engine sees anything; admin travels
    expect((await POST(new Request(base + '/api/db/query', { method: 'POST', headers: as('ana'), body }))).status).toBe(403)
    expect(captured).toHaveLength(0)
    expect((await POST(new Request(base + '/api/db/query', { method: 'POST', headers: as('jefa'), body }))).status).toBe(200)
    expect(captured).toHaveLength(1)
    // the query surface has no by/assignee to attribute: verbatim body
    expect(String(captured[0].init.body)).toBe(body)
    expect(new URL(captured[0].url).pathname).toBe('/api/db/query')
    // the body cap mirrors the engine's dbQueryBodyCap (64 KiB)
    const huge = JSON.stringify({ sql: `SELECT '${'x'.repeat(65 * 1024)}'` })
    expect((await POST(new Request(base + '/api/db/query', { method: 'POST', headers: as('jefa'), body: huge }))).status).toBe(413)
    // near-miss shapes stay closed
    expect((await POST(new Request(base + '/api/db/query/all', { method: 'POST', headers: as('jefa'), body: '{}' }))).status).toBe(405)
  })
})

describe('engine proxy with accounts limited to host groups', () => {
  const SALT = Buffer.from('fedcba9876543210')
  const account = (user: string, role: string, groups?: string[]) => ({
    user,
    role,
    password: `pbkdf2-sha256$100000$${SALT.toString('base64url')}$${pbkdf2Sync(`clave-de-${user}`, SALT, 100_000, 32, 'sha256').toString('base64url')}`,
    ...(groups ? { groups } : {}),
  })
  const as = (user: string, extra: Record<string, string> = {}) => ({ authorization: basic(`clave-de-${user}`, user), 'content-type': 'application/json', ...extra })
  const base = 'http://127.0.0.1:3000/api/engine'
  const scopeSent = (): (string | null)[] => captured.map((c) => (c.init.headers as Record<string, string>)['x-sf-scope'] ?? null)

  beforeEach(() => {
    captured = []
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k]
      delete process.env[k]
    }
    const dir = mkdtempSync(join(tmpdir(), 'sf-route-scope-'))
    const users = join(dir, 'users.json')
    writeFileSync(users, JSON.stringify({ users: [
      account('ana', 'analyst', ['madrid', 'servidores']),
      account('luis', 'viewer'),
      // groups on an administrator change nothing
      account('jefa', 'admin', ['madrid']),
    ] }))
    process.env.CONSOLE_USERS_FILE = users
    resetUsersCache()
    stubFetch()
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
  })

  test('reads and writes of a limited account carry its groups; the others carry none', async () => {
    const { GET, POST } = await loadRoute()
    for (const user of ['ana', 'luis', 'jefa']) {
      expect((await GET(new Request(base + '/api/alerts', { headers: as(user) }))).status).toBe(200)
    }
    expect((await POST(new Request(base + '/api/alerts/0123456789abcdef/status', { method: 'POST', headers: as('ana'), body: '{"status":"closed"}' }))).status).toBe(200)
    expect(scopeSent()).toEqual(['madrid,servidores', null, null, 'madrid,servidores'])
  })

  test('the browser cannot choose the scope', async () => {
    const { GET } = await loadRoute()
    await GET(new Request(base + '/api/alerts', { headers: as('ana', { 'x-sf-scope': 'todo' }) }))
    await GET(new Request(base + '/api/alerts', { headers: as('luis', { 'x-sf-scope': 'madrid' }) }))
    expect(scopeSent()).toEqual(['madrid,servidores', null])
  })

  // SEC-9: the engine audits who consults a user's directory record,
  // so every forwarded request declares the session account — built
  // here, never copied from the browser.
  test('every forwarded request declares the session account', async () => {
    const { GET } = await loadRoute()
    await GET(new Request(base + '/api/ad/objects/user?q=ana', { headers: as('ana', { 'x-sf-account': 'otro' }) }))
    await GET(new Request(base + '/api/alerts', { headers: as('luis') }))
    expect(captured.map((c) => (c.init.headers as Record<string, string>)['x-sf-account'])).toEqual(['ana', 'luis'])
  })
})

describe('engine exports through the proxy (chain of custody)', () => {
  let auditPath = ''
  beforeEach(() => {
    captured = []
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k]
      delete process.env[k]
    }
    auditPath = join(mkdtempSync(join(tmpdir(), 'sf-proxy-custody-')), 'audit.jsonl')
    process.env.CONSOLE_AUDIT_FILE = auditPath
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
  })

  const CSV = 'id,severity\n0123456789abcdef,critical\n'
  const engineAnswers = (status: number, body: string, headers: Record<string, string> = {}) => {
    globalThis.fetch = (async () => new Response(body, { status, headers: { 'content-type': 'text/csv', ...headers } })) as unknown as typeof fetch
  }
  const lines = () => {
    try {
      return readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    } catch {
      return []
    }
  }

  test('an export passes byte for byte and leaves one line with its SHA-256', async () => {
    const { GET } = await loadRoute()
    engineAnswers(200, CSV, { 'content-disposition': 'attachment; filename="alerts-20261217-145501.csv"' })
    const res = await GET(
      new Request('http://127.0.0.1:3000/api/engine/api/alerts/export?format=csv&since=168h', { headers: { 'x-sf-export': 'alerts', 'x-sf-export-file': 'alerts.csv' } }),
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('x-sf-custody')).toBe('on')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="alerts-20261217-145501.csv"')
    expect(await res.text()).toBe(CSV)
    await new Promise((r) => setTimeout(r, 0))
    const [line, ...rest] = lines()
    expect(rest).toHaveLength(0)
    expect(line).toMatchObject({
      user: 'local',
      method: 'EXPORT',
      path: '/api/alerts/export?format=csv&since=168h',
      kind: 'alerts',
      file: 'alerts-20261217-145501.csv',
      bytes: Buffer.byteLength(CSV),
      sha256: createHash('sha256').update(CSV).digest('hex'),
      source: 'engine',
      outcome: 'ok',
    })
  })

  test("a scheduled report keeps the engine's own hash header for the client to check", async () => {
    const { GET } = await loadRoute()
    const hash = createHash('sha256').update(CSV).digest('hex')
    engineAnswers(200, CSV, { 'content-type': 'text/markdown', 'x-sf-sha256': hash, 'content-disposition': 'attachment; filename="executive-20261217-2330.md"' })
    const res = await GET(new Request('http://127.0.0.1:3000/api/engine/api/reports/scheduled/executive-20261217-2330.md', { headers: { 'x-sf-export': 'scheduled-report' } }))
    expect(res.headers.get('x-sf-sha256')).toBe(hash)
    await res.text()
    await new Promise((r) => setTimeout(r, 0))
    expect(lines()[0]).toMatchObject({ kind: 'scheduled-report', file: 'executive-20261217-2330.md', sha256: hash })
  })

  test('without a file name from the engine the console keeps the one it asked for', async () => {
    const { GET } = await loadRoute()
    engineAnswers(200, '{"kind":"executive"}', { 'content-type': 'application/json' })
    const res = await GET(new Request('http://127.0.0.1:3000/api/engine/api/reports/executive?window=7d', { headers: { 'x-sf-export': 'report', 'x-sf-export-file': 'executive-2026.json' } }))
    await res.text()
    await new Promise((r) => setTimeout(r, 0))
    expect(lines()[0]).toMatchObject({ kind: 'report', file: 'executive-2026.json', path: '/api/reports/executive?window=7d' })
  })

  test('a failed export, an unknown kind or an ordinary read records nothing', async () => {
    const { GET } = await loadRoute()
    engineAnswers(501, '{"error":"no store"}', { 'content-type': 'application/json' })
    const failed = await GET(new Request('http://127.0.0.1:3000/api/engine/api/events/export?format=jsonl', { headers: { 'x-sf-export': 'events' } }))
    // an export keeps its real status: the browser asked for a file
    expect(failed.status).toBe(501)
    await failed.text()
    engineAnswers(200, CSV)
    await (await GET(new Request('http://127.0.0.1:3000/api/engine/api/alerts/export?format=csv', { headers: { 'x-sf-export': 'secrets' } }))).text()
    await (await GET(new Request('http://127.0.0.1:3000/api/engine/api/alerts/export?format=csv'))).text()
    await new Promise((r) => setTimeout(r, 0))
    expect(lines()).toHaveLength(0)
  })

  test('without an audit trail the export still flows and says so', async () => {
    delete process.env.CONSOLE_AUDIT_FILE
    const { GET } = await loadRoute()
    engineAnswers(200, CSV)
    const res = await GET(new Request('http://127.0.0.1:3000/api/engine/api/alerts/export?format=csv', { headers: { 'x-sf-export': 'alerts' } }))
    expect(res.headers.get('x-sf-custody')).toBe('off')
    expect(await res.text()).toBe(CSV)
  })
})
