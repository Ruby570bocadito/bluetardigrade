// POST /api/console/custody: the browser reports an export; who and when
// come from the session, never from the body.

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pbkdf2Sync } from 'node:crypto'
import { resetSessions } from '@/lib/sessions'
import { resetUsersCache } from '@/lib/users'
import { POST } from './route'

const KEYS = ['CONSOLE_USERS_FILE', 'CONSOLE_ACCESS_TOKEN', 'CONSOLE_AUDIT_FILE', 'CONSOLE_ALLOWED_HOSTS'] as const
const saved: Record<string, string | undefined> = {}
const SALT = Buffer.from('0123456789abcdef')
const AUTH = 'Basic ' + btoa('ana:clave-larga-de-ana')
let auditPath = ''

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  const dir = mkdtempSync(join(tmpdir(), 'sf-custody-'))
  const users = join(dir, 'console-users.json')
  const password = `pbkdf2-sha256$100000$${SALT.toString('base64url')}$${pbkdf2Sync('clave-larga-de-ana', SALT, 100_000, 32, 'sha256').toString('base64url')}`
  writeFileSync(users, JSON.stringify({ users: [{ user: 'ana', role: 'viewer', password }] }))
  auditPath = join(dir, 'audit.jsonl')
  process.env.CONSOLE_USERS_FILE = users
  process.env.CONSOLE_AUDIT_FILE = auditPath
  resetUsersCache()
  resetSessions()
})
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  resetUsersCache()
})

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://127.0.0.1:3000/api/console/custody', {
    method: 'POST',
    headers: { authorization: AUTH, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const claim = { kind: 'case-report', file: 'incidente-0123456789abcdef.md', sha256: 'b'.repeat(64), bytes: 1234, detail: 'case=0123456789abcdef' }

test('a viewer records its own export: who and when from the session', async () => {
  const res = await POST(post({ ...claim, user: 'otra', at: '2001-01-01T00:00:00Z' }))
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ recorded: true })
  const lines = readFileSync(auditPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  expect(lines).toHaveLength(1)
  const [line] = lines
  expect(line).toMatchObject({
    user: 'ana',
    role: 'viewer',
    mode: 'users',
    method: 'EXPORT',
    path: 'consola/case-report',
    outcome: 'ok',
    kind: 'case-report',
    file: 'incidente-0123456789abcdef.md',
    sha256: 'b'.repeat(64),
    bytes: 1234,
    source: 'browser',
    detail: 'case=0123456789abcdef',
  })
  expect(Date.now() - Date.parse(line.at)).toBeLessThan(10_000)
})

test('without an audit trail the answer says so', async () => {
  delete process.env.CONSOLE_AUDIT_FILE
  const res = await POST(post(claim))
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ recorded: false })
})

test('a malformed claim, a foreign context or no account writes nothing', async () => {
  expect((await POST(post({ ...claim, sha256: 'nope' }))).status).toBe(400)
  expect((await POST(post('{not json'))).status).toBe(400)
  expect((await POST(post(claim, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403)
  expect((await POST(post(claim, { host: 'evil.example' }))).status).toBe(403)
  expect((await POST(post(claim, { authorization: 'Basic ' + btoa('ana:mala') }))).status).toBe(401)
  expect((await POST(post({ ...claim, detail: 'x'.repeat(5000) }))).status).toBe(413)
  let written = ''
  try {
    written = readFileSync(auditPath, 'utf8')
  } catch {
    written = ''
  }
  expect(written).toBe('')
})
