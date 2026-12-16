import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pbkdf2Sync } from 'node:crypto'
import { NextRequest } from 'next/server'
import { principalFor } from '@/lib/access'
import { resetTokenAttempts } from '@/lib/attempts'
import { safeNext } from '@/lib/login'
import { resetSessions } from '@/lib/sessions'
import { resetUsersCache } from '@/lib/users'
import { proxy } from '@/proxy'
import { POST as login } from './route'
import { POST as logout } from '../logout/route'
import { GET as loginPage } from '../../../login/route'

const KEYS = ['CONSOLE_USERS_FILE', 'CONSOLE_ACCESS_TOKEN', 'CONSOLE_AUDIT_FILE', 'CONSOLE_ALLOWED_HOSTS', 'CONSOLE_DOMAIN_AUTH', 'CONSOLE_TRUSTED_PROXY_HOPS', 'SF_API_TOKEN'] as const
const saved: Record<string, string | undefined> = {}
let dir = ''

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  dir = mkdtempSync(join(tmpdir(), 'sf-login-'))
  resetUsersCache()
  resetSessions()
  resetTokenAttempts()
})
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  // the attempt limits these tests exhaust are shared with every other
  // test file of the run (globalThis)
  resetTokenAttempts()
})

const SALT = Buffer.from('0123456789abcdef')
const entry = (user: string, role: string, password: string) => ({
  user,
  role,
  password: `pbkdf2-sha256$100000$${SALT.toString('base64url')}$${pbkdf2Sync(password, SALT, 100_000, 32, 'sha256').toString('base64url')}`,
})
function withAccounts() {
  const file = join(dir, 'console-users.json')
  writeFileSync(file, JSON.stringify({ users: [entry('ana', 'analyst', 'contraseña-de-ana')] }))
  process.env.CONSOLE_USERS_FILE = file
  process.env.CONSOLE_AUDIT_FILE = join(dir, 'audit.jsonl')
}
const auditLines = () => readFileSync(process.env.CONSOLE_AUDIT_FILE as string, 'utf8').trim().split('\n').map((l) => JSON.parse(l))

const BASE = 'http://127.0.0.1:3000'
function formPost(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  return new Request(BASE + path, {
    method: 'POST',
    headers: { host: '127.0.0.1:3000', origin: BASE, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  })
}
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0]
const asBrowser = (cookie: string) => new Request(BASE + '/', { headers: { cookie } })

describe('POST /api/console/login', () => {
  test('a valid account gets a session cookie and goes where it was heading', async () => {
    withAccounts()
    const res = await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana', next: '/?view=alertas' }))
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/?view=alertas')
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Strict')
    expect(await principalFor(asBrowser(cookieOf(res)))).toEqual({ name: 'ana', role: 'analyst', mode: 'users' })
    expect(auditLines().at(-1)).toMatchObject({ user: 'ana', role: 'analyst', path: '/login', outcome: 'ok' })
  })

  test('a wrong password goes back to the form, sets nothing and is audited without a role', async () => {
    withAccounts()
    const res = await login(formPost('/api/console/login', { user: 'ana', password: 'mala', next: '/' }))
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/login?error=credenciales&next=%2F')
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(auditLines().at(-1)).toMatchObject({ user: 'ana', role: '', path: '/login', outcome: 'denied', status: 401 })
  })

  test('another site cannot sign the browser in', async () => {
    withAccounts()
    const fromElsewhere = await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' }, { origin: 'https://evil.example' }))
    expect(fromElsewhere.headers.get('location')).toContain('error=origen')
    expect(fromElsewhere.headers.get('set-cookie')).toBeNull()
    const rebound = await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' }, { host: 'evil.example', origin: 'http://evil.example' }))
    expect(rebound.headers.get('location')).toContain('error=origen')
    // an opaque origin (sandboxed frame, data: URL) sends null too, but
    // never with Sec-Fetch-Site: same-origin
    for (const site of ['cross-site', 'same-site', 'none', '']) {
      const opaque = await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' }, { origin: 'null', 'sec-fetch-site': site }))
      expect(opaque.headers.get('set-cookie')).toBeNull()
    }
  })

  test("the console's own form signs in: Origin null under no-referrer, Sec-Fetch-Site same-origin", async () => {
    withAccounts()
    const res = await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' }, { origin: 'null', 'sec-fetch-site': 'same-origin' }))
    expect(res.headers.get('location')).toBe('/')
    expect(res.headers.get('set-cookie')).toContain('sf_session=')
  })

  test('the redirect after signing in never leaves the console', async () => {
    withAccounts()
    for (const next of ['//evil.example/x', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)', '/login?next=/']) {
      const res = await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana', next }))
      expect(res.headers.get('location')).toBe('/')
    }
    expect(safeNext('/?view=equipos&host=PC-1')).toBe('/?view=equipos&host=PC-1')
    expect(safeNext('/a\u0000b')).toBe('/')
    expect(safeNext('/' + 'x'.repeat(600))).toBe('/')
  })

  test('the shared token signs in as admin under the name the operator typed', async () => {
    process.env.CONSOLE_ACCESS_TOKEN = 'console-secret'
    const res = await login(formPost('/api/console/login', { user: 'marta', password: 'console-secret' }))
    expect(await principalFor(asBrowser(cookieOf(res)))).toEqual({ name: 'marta', role: 'admin', mode: 'token' })
    const bad = await login(formPost('/api/console/login', { user: 'marta', password: 'nope' }))
    expect(bad.headers.get('set-cookie')).toBeNull()
  })

  test('the shared token has an attempt limit: after it, the right token is refused too', async () => {
    process.env.CONSOLE_ACCESS_TOKEN = 'console-secret'
    process.env.CONSOLE_AUDIT_FILE = join(dir, 'audit.jsonl')
    // one declared reverse proxy: the forwarded address names the client
    process.env.CONSOLE_TRUSTED_PROXY_HOPS = '1'
    const from = { 'x-forwarded-for': '203.0.113.7' }
    for (let i = 0; i < 10; i++) {
      const bad = await login(formPost('/api/console/login', { user: 'marta', password: `guess-${i}` }, from))
      expect(bad.headers.get('location')).toContain('error=credenciales')
    }
    const locked = await login(formPost('/api/console/login', { user: 'marta', password: 'console-secret' }, from))
    expect(locked.headers.get('set-cookie')).toBeNull()
    expect(locked.headers.get('location')).toContain('error=intentos')
    expect(auditLines().at(-1)).toMatchObject({ path: '/login', status: 429, outcome: 'denied' })
    const json = await login(new Request(BASE + '/api/console/login', {
      method: 'POST',
      headers: { host: '127.0.0.1:3000', origin: BASE, 'content-type': 'application/json', ...from },
      body: JSON.stringify({ user: 'marta', password: 'console-secret' }),
    }))
    expect(json.status).toBe(429)
    // another address is not locked out by this one
    const other = await login(formPost('/api/console/login', { user: 'marta', password: 'console-secret' }, { 'x-forwarded-for': '203.0.113.8' }))
    expect(other.headers.get('set-cookie')).toContain('sf_session=')
  })

  test('without a declared proxy, a new forwarded address does not buy new guesses', async () => {
    process.env.CONSOLE_ACCESS_TOKEN = 'console-secret'
    for (let i = 0; i < 10; i++) {
      const bad = await login(formPost('/api/console/login', { user: 'marta', password: `guess-${i}` }, { 'x-forwarded-for': `203.0.113.${i}` }))
      expect(bad.headers.get('location')).toContain('error=credenciales')
    }
    const rotated = await login(formPost('/api/console/login', { user: 'marta', password: 'console-secret' }, { 'x-forwarded-for': '203.0.113.99' }))
    expect(rotated.headers.get('set-cookie')).toBeNull()
    expect(rotated.headers.get('location')).toContain('error=intentos')
  })

  test('JSON clients get JSON, oversized bodies are refused before parsing', async () => {
    withAccounts()
    const ok = await login(new Request(BASE + '/api/console/login', {
      method: 'POST', headers: { host: '127.0.0.1:3000', 'content-type': 'application/json' },
      body: JSON.stringify({ user: 'ana', password: 'contraseña-de-ana' }),
    }))
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ ok: true, name: 'ana', role: 'analyst' })
    const big = await login(new Request(BASE + '/api/console/login', {
      method: 'POST', headers: { host: '127.0.0.1:3000', 'content-type': 'application/json' },
      body: JSON.stringify({ user: 'ana', password: 'x'.repeat(10_000) }),
    }))
    expect(big.status).toBe(401)
  })

  test('a console without credentials has nothing to sign in to', async () => {
    const res = await login(formPost('/api/console/login', { user: 'x', password: 'y', next: '/?view=flujo' }))
    expect(res.headers.get('location')).toBe('/?view=flujo')
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})

describe('POST /api/console/logout', () => {
  test('ends the session, clears the cookie and is audited', async () => {
    withAccounts()
    const cookie = cookieOf(await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' })))
    const res = await logout(new Request(BASE + '/api/console/logout', { method: 'POST', headers: { host: '127.0.0.1:3000', origin: BASE, cookie } }))
    expect(res.headers.get('location')).toBe('/login')
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0')
    expect(await principalFor(asBrowser(cookie))).toBeNull()
    expect(auditLines().at(-1)).toMatchObject({ user: 'ana', path: '/logout', outcome: 'ok' })
    // the session dialog's form posts with Origin null (no-referrer)
    const again = cookieOf(await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' })))
    const fromForm = await logout(new Request(BASE + '/api/console/logout', { method: 'POST', headers: { host: '127.0.0.1:3000', origin: 'null', 'sec-fetch-site': 'same-origin', cookie: again } }))
    expect(fromForm.status).toBe(303)
    expect(await principalFor(asBrowser(again))).toBeNull()
  })

  test('another site cannot sign the operator out', async () => {
    withAccounts()
    const cookie = cookieOf(await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' })))
    const res = await logout(new Request(BASE + '/api/console/logout', { method: 'POST', headers: { host: '127.0.0.1:3000', origin: 'https://evil.example', cookie } }))
    expect(res.status).toBe(403)
    expect((await principalFor(asBrowser(cookie)))?.name).toBe('ana')
  })
})

describe('GET /login', () => {
  test('renders a script-free form and escapes what it reflects', async () => {
    withAccounts()
    const res = await loginPage(new Request(BASE + '/login?next=' + encodeURIComponent('/"><script>alert(1)</script>') + '&error=credenciales'))
    const html = await res.text()
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(html).toContain('action="/api/console/login"')
    expect(html).not.toContain('<script')
    expect(html).toContain('&quot;&gt;&lt;script&gt;')
    expect(html).toContain('Usuario o contraseña incorrectos')
  })

  test('a broken users file explains the lock and disables the form', async () => {
    process.env.CONSOLE_USERS_FILE = join(dir, 'missing.json')
    const html = await (await loginPage(new Request(BASE + '/login'))).text()
    expect(html).toContain('La consola está bloqueada')
    expect(html).toContain('<button type="submit" disabled>')
  })

  test('an open console, or a signed-in caller, goes straight on', async () => {
    expect((await loginPage(new Request(BASE + '/login?next=%2F%3Fview%3Dflujo'))).headers.get('location')).toBe('/?view=flujo')
    withAccounts()
    const cookie = cookieOf(await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' })))
    expect((await loginPage(new Request(BASE + '/login', { headers: { cookie } }))).status).toBe(303)
  })
})

describe('domain sign-in (AD-7)', () => {
  const realFetch = globalThis.fetch
  let calls: { url: string; init: RequestInit }[] = []
  const engineAnswers = (status: number, body: unknown) => {
    calls = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init })
      return Response.json(body, { status })
    }) as unknown as typeof fetch
  }
  afterEach(() => {
    globalThis.fetch = realFetch
  })
  const domainPost = (user: string, password: string, next = '/') =>
    login(formPost('/api/console/login', { realm: 'dominio', user, password, next }))

  test('the engine verifies the account and the session opens as DOMINIO\\usuario', async () => {
    withAccounts()
    process.env.CONSOLE_DOMAIN_AUTH = '1'
    process.env.SF_API_TOKEN = 'puente'
    engineAnswers(200, { ok: true, user: 'ana', role: 'admin', groups: ['SOC-Admins'], domain: 'corp' })
    const res = await domainPost('CORP\\ana', 'clave-del-dominio', '/?view=alertas')
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/?view=alertas')
    expect(calls[0].url).toEndWith('/api/auth/domain')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ user: 'CORP\\ana', password: 'clave-del-dominio' })
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer puente')
    expect(await principalFor(asBrowser(cookieOf(res)))).toEqual({ name: 'CORP\\ana', role: 'admin', mode: 'users', source: 'domain' })
    expect(auditLines().at(-1)).toMatchObject({ user: 'CORP\\ana', role: 'admin', path: '/login/dominio', outcome: 'ok' })
  })

  test('a long UPN reaches the engine (its cap is 256, not the local 64)', async () => {
    withAccounts()
    process.env.CONSOLE_DOMAIN_AUTH = '1'
    engineAnswers(200, { ok: true, user: 'ana', role: 'viewer' })
    const upn = 'ana.garcia.lopez@' + 'sede-central.'.repeat(6) + 'corp.example'
    expect(upn.length).toBeGreaterThan(64)
    expect((await domainPost(upn, 'x')).status).toBe(303)
    expect(calls).toHaveLength(1)
  })

  test('a domain session never reaches the local account of the same name', async () => {
    withAccounts()
    process.env.CONSOLE_DOMAIN_AUTH = '1'
    engineAnswers(200, { ok: true, user: 'ana', role: 'viewer', groups: [] })
    const cookie = cookieOf(await domainPost('ana', 'x'))
    const me = await principalFor(asBrowser(cookie))
    expect(me?.name).toBe('DOMINIO\\ana')
    expect(me?.role).toBe('viewer')
  })

  test('each engine refusal comes back as its own message, audited, keeping the domain switch', async () => {
    withAccounts()
    process.env.CONSOLE_DOMAIN_AUTH = '1'
    const cases: [number, string][] = [[401, 'dom_credenciales'], [403, 'dom_sin_rol'], [429, 'dom_bloqueado'], [501, 'dom_dominio_apagado'], [502, 'dom_dominio'], [500, 'dom_motor']]
    for (const [status, error] of cases) {
      engineAnswers(status, { ok: false })
      const res = await domainPost('CORP\\ana', 'mala')
      expect(res.headers.get('location')).toBe(`/login?realm=dominio&error=${error}&next=%2F`)
      expect(res.headers.get('set-cookie')).toBeNull()
    }
    expect(auditLines().filter((l) => l.path === '/login/dominio' && l.outcome === 'denied')).toHaveLength(cases.length)
  })

  test('off in the console: the engine is never asked', async () => {
    withAccounts()
    engineAnswers(200, { ok: true, user: 'ana', role: 'admin' })
    const res = await domainPost('ana', 'x')
    expect(res.headers.get('location')).toContain('error=dom_dominio_apagado')
    expect(calls).toHaveLength(0)
  })

  test('a role the users file asks a second step of is refused, not signed in with one factor', async () => {
    const file = join(dir, 'console-users.json')
    writeFileSync(file, JSON.stringify({ mfa_required: ['admin'], users: [entry('ana', 'analyst', 'contraseña-de-ana')] }))
    process.env.CONSOLE_USERS_FILE = file
    process.env.CONSOLE_AUDIT_FILE = join(dir, 'audit.jsonl')
    process.env.CONSOLE_DOMAIN_AUTH = '1'
    engineAnswers(200, { ok: true, user: 'jefe', role: 'admin' })
    const res = await domainPost('jefe', 'x')
    expect(res.headers.get('location')).toContain('error=dom_mfa_dominio')
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  test('turning domain sign-in off ends the domain sessions', async () => {
    withAccounts()
    process.env.CONSOLE_DOMAIN_AUTH = '1'
    engineAnswers(200, { ok: true, user: 'ana', role: 'analyst' })
    const cookie = cookieOf(await domainPost('ana', 'x'))
    expect(await principalFor(asBrowser(cookie))).not.toBeNull()
    delete process.env.CONSOLE_DOMAIN_AUTH
    expect(await principalFor(asBrowser(cookie))).toBeNull()
  })

  test('the login page offers the switch only when domain sign-in is on', async () => {
    withAccounts()
    expect(await (await loginPage(new Request(BASE + '/login'))).text()).not.toContain('name="realm"')
    process.env.CONSOLE_DOMAIN_AUTH = '1'
    const html = await (await loginPage(new Request(BASE + '/login?realm=dominio&error=dom_sin_rol'))).text()
    expect(html).toContain('id="realm-dominio" name="realm" value="dominio" checked')
    expect(html).toContain('ningún grupo con acceso a la consola')
    expect(html).not.toContain('<script')
  })
})

describe('proxy gate', () => {
  const nav = (path: string, headers: Record<string, string> = {}) =>
    new NextRequest(BASE + path, { headers: { accept: 'text/html,application/xhtml+xml', ...headers } })

  test('a page without a session is sent to the sign-in page, keeping its destination', async () => {
    withAccounts()
    const res = await proxy(nav('/?view=equipos'))
    expect(res.status).toBe(303)
    // absolute, as the Next.js proxy requires (a relative Location is a 500 there)
    // (Next.js spells loopback IPs as "localhost" in nextUrl)
    const location = new URL(res.headers.get('location') as string)
    expect(['http://127.0.0.1:3000', 'http://localhost:3000']).toContain(location.origin)
    expect(location.pathname + location.search).toBe('/login?next=' + encodeURIComponent('/?view=equipos'))
  })

  test('API calls and assets get 401 JSON, never a redirect or a Basic prompt', async () => {
    withAccounts()
    for (const path of ['/api/engine/api/alerts', '/_next/static/chunks/app.js']) {
      const res = await proxy(nav(path))
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toBeNull()
    }
  })

  test('the sign-in page and its form target are public; a session opens the rest', async () => {
    withAccounts()
    for (const path of ['/login', '/api/console/login']) expect((await proxy(nav(path))).status).toBe(200)
    const cookie = cookieOf(await login(formPost('/api/console/login', { user: 'ana', password: 'contraseña-de-ana' })))
    const res = await proxy(nav('/', { cookie }))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(res.headers.get('strict-transport-security')).toBeNull()
  })

  test('installing the app needs no session: the manifest and its icons, and nothing else', async () => {
    withAccounts()
    for (const path of ['/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png']) {
      expect((await proxy(nav(path))).status).toBe(200)
    }
    // the phone view itself stays behind the gate, and so does anything else under /icons
    expect((await proxy(nav('/movil'))).status).toBe(303)
    expect((await proxy(nav('/icons/other.png'))).status).not.toBe(200)
  })

  test('behind a TLS front end every answer, refusals included, carries HSTS', async () => {
    withAccounts()
    const https = { 'x-forwarded-proto': 'https' }
    for (const path of ['/login', '/', '/api/console/me']) {
      expect((await proxy(nav(path, https))).headers.get('strict-transport-security')).toBe('max-age=31536000')
    }
  })
})
