// Sign-in regressions in a real browser against the production build:
// a gated console sends the browser to /login and back to where it was
// going, a wrong password stays on the form, the session cookie is
// HttpOnly + SameSite=Strict, Ajustes > Mi cuenta signs its operator out,
// and a session ended on the server (password changed) sends the open
// console back to /login on its next poll. Then the two-step sign-in: an
// account whose role requires it enrolls right after its password (the
// secret typed out next to the QR code, the code computed here), saves its
// recovery codes, signs in again with a code and with a recovery code, and
// finds it in Mi cuenta. Last, account management: the administrator
// creates an account in Ajustes > Cuentas, its owner signs in with the
// temporary password and must choose their own, and the administrator
// disables it, which ends its session. Then a second console with the
// shared token instead of accounts: the name typed at sign-in reaches the
// audit marked as declared, never as a verified author. The engine is not running: the
// console's engine calls fail as they would with the engine down, which
// must not be mistaken for an ended session.
//
// Build the console first (bun run build). Env:
//   CONSOLE_TEST_TOOLS     where playwright is installed (tools/console-tests)
//   CONSOLE_CHROMIUM_PATH  or BROWSER_EXE: a Chromium to use instead of
//                          playwright's own download
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const tooling = resolve(process.env.CONSOLE_TEST_TOOLS || join(repo, 'tools/console-tests'))
const { chromium } = createRequire(join(tooling, 'package.json'))('playwright')
const base = 'http://127.0.0.1:3104'
const dir = mkdtempSync(join(tmpdir(), 'sf-login-browser-'))
const usersFile = join(dir, 'console-users.json')
const auditFile = join(dir, 'audit.jsonl')
let server, browser
let serverLog = ''
let passed = 0

function account(user, role, password) {
  const salt = randomBytes(16)
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256')
  return { user, role, password: `pbkdf2-sha256$100000$${salt.toString('base64url')}$${hash.toString('base64url')}` }
}
// luis is an analyst and analysts must use the second step
const luis = account('luis', 'analyst', 'contraseña-de-luis')
const writeUsers = (password) => {
  // keep what the console wrote for luis (his secret, his recovery codes)
  let current = luis
  try { current = JSON.parse(readFileSync(usersFile, 'utf8')).users.find((u) => u.user === 'luis') ?? luis } catch {}
  writeFileSync(usersFile, JSON.stringify({ mfa_required: ['analyst'], users: [account('ana', 'admin', password), current] }))
}

// RFC 6238 with the authenticator defaults (SHA-1, 6 digits, 30 s)
function base32(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of text.replace(/\s/g, '')) bits += alphabet.indexOf(c).toString(2).padStart(5, '0')
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
}
function totp(secret, ahead = 0) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + ahead))
  const mac = createHmac('sha1', base32(secret)).update(counter).digest()
  const o = mac[mac.length - 1] & 15
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

async function check(name, fn) {
  await fn()
  passed++
  console.log(`PASS: ${name}`)
}

async function startServer(extraEnv = {}) {
  server = spawn(process.execPath, [join(repo, 'web/console/node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', '3104'], {
    cwd: join(repo, 'web/console'),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, NEXT_TELEMETRY_DISABLED: '1',
      CONSOLE_USERS_FILE: usersFile, CONSOLE_AUDIT_FILE: auditFile, CONSOLE_ACCESS_TOKEN: '',
      ENGINE_API: 'http://127.0.0.1:1', ...extraEnv,
    },
  })
  server.stdout.on('data', (data) => { serverLog = (serverLog + data).slice(-8000) })
  server.stderr.on('data', (data) => { serverLog = (serverLog + data).slice(-8000) })
  server.on('error', (error) => { serverLog += String(error) })
  const end = Date.now() + 45000
  while (Date.now() < end) {
    try {
      const res = await fetch(base + '/login', { signal: AbortSignal.timeout(2000) })
      await res.body?.cancel()
      if (res.ok) return
    } catch {}
    if (server.exitCode !== null) break
    await new Promise((done) => setTimeout(done, 200))
  }
  throw new Error('Console server did not become ready. Build web/console first.\n' + serverLog)
}

async function stopServer() {
  if (server && server.exitCode === null) {
    const exited = new Promise((done) => server.once('exit', done))
    server.kill()
    await Promise.race([exited, new Promise((done) => setTimeout(done, 3000))])
  }
}

// the command center's rail: the console page is up behind the gate
const shell = (page) => page.getByRole('navigation', { name: 'Secciones del centro de mando' })
// who is signed in, as Ajustes > Mi cuenta shows it
async function signedInAs(page, user) {
  await page.goto(base + '/ajustes?vista=mi-cuenta')
  await page.getByRole('region', { name: 'Mi cuenta' }).getByText(user, { exact: true }).waitFor({ timeout: 15000 })
}

async function signIn(page, password, user = 'ana') {
  await page.getByLabel('Usuario').fill(user)
  await page.getByLabel('Contraseña').fill(password)
  await page.getByRole('button', { name: 'Entrar' }).click()
}

try {
  writeUsers('una-contraseña-larga')
  await startServer()
  browser = await chromium.launch({ headless: true, executablePath: process.env.CONSOLE_CHROMIUM_PATH || process.env.BROWSER_EXE })
  // the console follows the browser's language; the checks read Spanish
  const context = await browser.newContext({ locale: 'es-ES' })
  const page = await context.newPage()
  const cspErrors = []
  const watchCsp = (p) => p.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) cspErrors.push(message.text())
  })
  watchCsp(page)

  await check('a console page without a session lands on the sign-in form, keeping its destination', async () => {
    const loginRequests = []
    const listener = (request) => loginRequests.push(new URL(request.url()).pathname)
    page.on('request', listener)
    await page.goto(base + '/equipos?vista=silenciosos')
    page.off('request', listener)
    const url = new URL(page.url())
    assert.equal(url.pathname, '/login')
    assert.equal(url.searchParams.get('next'), '/equipos?vista=silenciosos')
    await page.getByRole('heading', { name: 'Iniciar sesión' }).waitFor()
    // the page loads nothing from behind the gate (no bundle, no API)
    assert.deepEqual(loginRequests.filter((p) => p !== '/equipos' && p !== '/login'), [])
    assert.equal(await page.locator('script').count(), 0)
  })

  await check('a wrong password stays on the form and says why', async () => {
    await signIn(page, 'no-es-esta')
    await page.getByRole('alert').filter({ hasText: 'Usuario o contraseña incorrectos' }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('next'), '/equipos?vista=silenciosos')
    assert.equal((await context.cookies()).length, 0)
  })

  await check('the right password opens the console where the operator was going', async () => {
    await signIn(page, 'una-contraseña-larga')
    await page.waitForURL(base + '/equipos?vista=silenciosos')
    await shell(page).waitFor({ timeout: 15000 })
    const [cookie] = await context.cookies()
    assert.equal(cookie.name, 'sf_session')
    assert.equal(cookie.httpOnly, true)
    assert.equal(cookie.sameSite, 'Strict')
    assert.equal(cookie.expires, -1, 'a browser-session cookie: closing the browser ends it')
  })

  await check('Mi cuenta names the operator and signing out there ends the session', async () => {
    await signedInAs(page, 'ana')
    await page.getByRole('region', { name: 'Mi cuenta' }).getByRole('button', { name: 'Cerrar sesión' }).click()
    await page.waitForURL(base + '/login')
    await page.goto(base + '/')
    assert.equal(new URL(page.url()).pathname, '/login')
    const res = await page.request.get(base + '/api/console/me')
    assert.equal(res.status(), 401)
  })

  await check('a session ended on the server sends the open console back to the form', async () => {
    await signIn(page, 'una-contraseña-larga')
    await page.waitForURL(base + '/')
    await shell(page).waitFor({ timeout: 15000 })
    // a password change ends every session of the account; the next
    // engine poll (every few seconds) is refused and redirects
    writeUsers('otra-contraseña-larga')
    await page.waitForURL((u) => u.pathname === '/login' && u.searchParams.get('error') === 'sesion', { timeout: 20000 })
    await page.getByRole('alert').filter({ hasText: 'Tu sesión ha terminado' }).waitFor()
  })

  let recovery = []
  await check('a role that requires the second step enrolls right after the password', async () => {
    const fresh = await browser.newContext({ locale: 'es-ES' })
    const luisPage = await fresh.newPage()
    watchCsp(luisPage)
    await luisPage.goto(base + '/alertas')
    await signIn(luisPage, 'contraseña-de-luis', 'luis')
    await luisPage.getByRole('heading', { name: 'Activa la verificación en dos pasos' }).waitFor()
    assert.equal(await luisPage.locator('.qr svg').count(), 1)
    assert.equal(await luisPage.locator('script').count(), 0)
    assert.equal((await fresh.cookies()).map((c) => c.name).join(), 'sf_mfa', 'no session before the second step')
    const secret = (await luisPage.locator('code.secret').textContent()).trim()
    await luisPage.getByLabel(/código de 6 cifras/).fill(totp(secret))
    await luisPage.getByRole('button', { name: 'Activar' }).click()
    await luisPage.getByRole('heading', { name: 'Verificación en dos pasos activada' }).waitFor()
    recovery = (await luisPage.locator('ol.codes li').allTextContents()).map((c) => c.trim())
    assert.equal(recovery.length, 10)
    await luisPage.getByRole('link', { name: /continuar/ }).click()
    await luisPage.waitForURL(base + '/alertas')
    await shell(luisPage).waitFor({ timeout: 15000 })
    await fresh.close()
  })

  await check('signing in again asks for the code; a wrong one says so, a recovery code works once', async () => {
    const fresh = await browser.newContext({ locale: 'es-ES' })
    const luisPage = await fresh.newPage()
    watchCsp(luisPage)
    await luisPage.goto(base + '/')
    await signIn(luisPage, 'contraseña-de-luis', 'luis')
    await luisPage.getByRole('heading', { name: 'Verificación en dos pasos' }).waitFor()
    await luisPage.getByLabel('Código').fill('000000')
    await luisPage.getByRole('button', { name: 'Verificar' }).click()
    await luisPage.getByRole('alert').filter({ hasText: 'Código incorrecto' }).waitFor()
    await luisPage.getByLabel('Código').fill(recovery[0].toUpperCase())
    await luisPage.getByRole('button', { name: 'Verificar' }).click()
    await luisPage.waitForURL(base + '/')
    await signedInAs(luisPage, 'luis')
    const twoStep = luisPage.getByRole('region', { name: 'Verificación en dos pasos' })
    await twoStep.getByText('Activada', { exact: true }).waitFor()
    await twoStep.getByText(/9 códigos de recuperación/).waitFor()
    await twoStep.getByRole('link', { name: 'Configurar' }).click()
    await luisPage.waitForURL(base + '/cuenta/dos-pasos')
    await luisPage.getByText('Te quedan 9 códigos de recuperación.').waitFor()
    await fresh.close()
  })

  await check('an administrator creates an account; its owner chooses a password at first sign-in; disabling ends it', async () => {
    await page.goto(base + '/')
    await signIn(page, 'otra-contraseña-larga')
    await page.waitForURL(base + '/')
    await page.goto(base + '/ajustes?vista=cuentas')
    await page.getByRole('heading', { name: 'Cuentas de la consola' }).waitFor({ timeout: 15000 })
    const create = page.locator('form').filter({ has: page.getByRole('button', { name: 'Crear cuenta' }) })
    await create.getByLabel('Nombre').fill('marta')
    await create.getByLabel('Rol').selectOption({ label: 'Lector' })
    await create.getByRole('button', { name: 'Crear cuenta' }).click()
    const notice = page.getByRole('status').filter({ hasText: 'Contraseña temporal de marta' })
    await notice.waitFor()
    const temp = (await notice.locator('code').textContent()).trim()
    assert.match(temp, /^[0-9a-z]{4}(-[0-9a-z]{4}){3}$/)

    const fresh = await browser.newContext({ locale: 'es-ES' })
    const martaPage = await fresh.newPage()
    watchCsp(martaPage)
    await martaPage.goto(base + '/')
    await signIn(martaPage, temp, 'marta')
    await martaPage.getByRole('heading', { name: 'Elige tu contraseña' }).waitFor()
    assert.equal((await fresh.cookies()).map((c) => c.name).join(), 'sf_mfa', 'no session with a temporary password')
    await martaPage.getByLabel(/^Contraseña nueva/).fill('la-contraseña-de-marta')
    await martaPage.getByLabel('Repite la contraseña nueva').fill('la-contraseña-de-marta')
    await martaPage.getByRole('button', { name: 'Guardar y entrar' }).click()
    await martaPage.waitForURL(base + '/')
    await signedInAs(martaPage, 'marta')

    const row = page.locator('.v2-acc-row').filter({ hasText: 'marta' })
    await row.getByRole('button', { name: 'Deshabilitar' }).click()
    await row.getByRole('button', { name: 'Confirmar' }).click()
    await page.getByText(/marta deshabilitada/).waitFor()
    await row.getByText('Deshabilitada', { exact: true }).waitFor()
    // the open session of marta ends on its next request
    await martaPage.goto(base + '/')
    assert.equal(new URL(martaPage.url()).pathname, '/login')
    await fresh.close()
  })

  await check('the sign-in pages and the console raise no CSP violation; every attempt is audited', async () => {
    assert.deepEqual(cspErrors, [])
    const audit = readFileSync(auditFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    const of = (user) => audit.filter((e) => e.user === user && (e.path.startsWith('/login') || e.path.startsWith('/logout') || e.path.startsWith('/mfa'))).map((e) => `${e.path} ${e.outcome}`)
    assert.deepEqual(of('ana'), ['/login denied', '/login ok', '/logout ok', '/login ok', '/login ok'])
    assert.deepEqual(of('luis'), ['/mfa/activar ok', '/login ok', '/login/codigo denied', '/login/recuperacion ok', '/login ok'])
    assert.deepEqual(of('marta'), ['/login ok', '/login/contrasena ok'])
    const managed = audit.filter((e) => e.path.startsWith('/accounts/')).map((e) => `${e.user} ${e.path} ${e.target} ${e.outcome}`)
    assert.deepEqual(managed, ['ana /accounts/crear marta ok', 'ana /accounts/deshabilitar marta ok'])
  })

  await check('with the shared token the audit marks the typed name as declared, never verified', async () => {
    // a second console: no accounts, the shared token, its own trail
    await stopServer()
    const token = randomBytes(18).toString('base64url')
    await startServer({ CONSOLE_USERS_FILE: '', CONSOLE_ACCESS_TOKEN: token, CONSOLE_AUDIT_FILE: join(dir, 'token-audit.jsonl') })
    const ctx = await browser.newContext({ locale: 'es-ES' })
    const p = await ctx.newPage()
    watchCsp(p)
    await p.goto(base + '/ajustes?vista=auditoria')
    assert.equal(new URL(p.url()).pathname, '/login')
    await p.getByLabel(/^Tu nombre/).fill('pepa')
    await p.getByLabel('Token de acceso de la consola').fill(token)
    await p.getByRole('button', { name: 'Entrar' }).click()
    const row = p.locator('.v2-au-row', { hasText: 'pepa' }).first()
    await row.waitFor({ timeout: 15000 })
    assert.match(await row.innerText(), /nombre declarado/)
    await p.getByText(/nadie lo verifica/).waitFor()
    assert.deepEqual(cspErrors, [])
    await ctx.close()
  })

  console.log(`${passed} login browser checks passed`)
} catch (error) {
  console.error(serverLog)
  throw error
} finally {
  await browser?.close()
  await stopServer()
  rmSync(dir, { recursive: true, force: true })
}
