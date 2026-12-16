// Browser regressions against the built command center (the console at
// the root). All engine responses and SSE frames below are isolated
// fixtures; no running Go engine is contacted.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const tooling = resolve(process.env.CONSOLE_TEST_TOOLS || join(repo, 'tools/console-tests'))
const requireTools = createRequire(join(tooling, 'package.json'))
const { chromium } = requireTools('playwright')
const external = process.env.CONSOLE_BROWSER_URL
const base = external || 'http://127.0.0.1:3100'
const url = new URL(base)
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Browser checks require a loopback HTTP server')
const captures = join(repo, 'captures/browser-regression')
mkdirSync(captures, { recursive: true })
let server, browser, page
let serverLog = ''
let passed = 0

async function check(name, fn) {
  await fn()
  passed++
  console.log(`PASS: ${name}`)
}

async function waitForFixture(predicate, message) {
  const end = Date.now() + 5000
  while (!predicate()) {
    if (Date.now() >= end) throw new Error(message)
    await new Promise((done) => setTimeout(done, 20))
  }
}

async function startServer() {
  if (!external) {
    server = spawn(process.execPath, [join(repo, 'web/console/node_modules/next/dist/bin/next'), 'start', '-H', url.hostname, '-p', url.port], {
      cwd: join(repo, 'web/console'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    })
    server.stdout.on('data', (data) => { serverLog = (serverLog + data).slice(-8000) })
    server.stderr.on('data', (data) => { serverLog = (serverLog + data).slice(-8000) })
    server.on('error', (error) => { serverLog += String(error) })
  }
  const end = Date.now() + 45000
  while (Date.now() < end) {
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(2000) })
      if (response.ok) { await response.body?.cancel(); return }
      await response.body?.cancel()
    } catch {}
    if (server?.exitCode !== null && server?.exitCode !== undefined) break
    await new Promise((done) => setTimeout(done, 200))
  }
  throw new Error('Console server did not become ready. Build web/console first.\n' + serverLog)
}

async function engineFixture(page, { fresh = false } = {}) {
  let reads = 0
  let heldStats = null
  let releaseStats = null
  let forensicReads = 0
  let forensicAvailable = false
  const posts = []
  const stamp = new Date().toISOString()
  const alert = { id: '0123456789abcdef', timestamp: stamp, rule_id: 'demo-rule', rule_name: 'Fixture detection', severity: 'critical', host: 'LAB-FIXTURE', event_id: 'fixture-event', event_type: 'process.create', summary: 'Isolated browser regression evidence', source: 'suricata', attributes: { ids_signature: 'Fixture IDS signature', ids_action: 'allowed', ids_verdict: 'drop' }, network: { source_ip: '10.0.0.1', destination_ip: '8.8.8.8', destination_port: 443 }, matched_on: [], tags: ['attack.execution', 'attack.t1059'], status: 'new' }
  // only in the stored history: a notification link to it must still open it
  const second = { ...alert, id: 'fedcba9876543210', rule_name: 'Second page detection', status: 'new' }
  const stats = { uptime_s: 100, events_total: fresh ? 0 : 1, alerts_total: fresh ? 0 : 1, events_per_min: 1, dropped: 0, ingest_rejected: 0, by_severity: { critical: 1 }, rules_count: 1, rules_types: ['process.create'], events_buffered: 1, webhook_sent: 0, webhook_failed: 0, webhook_dropped: 0, suppressions_active: 0, correlator_states: 0, correlator_sequences: 0, correlator_cap: 0, risk_hosts_tracked: 0, hot_hosts: [] }
  await page.addInitScript(() => {
    class FixtureSource {
      static OPEN = 1
      readyState = 0
      listeners = new Map()
      constructor() { setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0) }
      addEventListener(topic, fn) { this.listeners.set(topic, fn) }
      close() { this.readyState = 2 }
    }
    window.EventSource = FixtureSource
  })
  await page.route('**/api/engine/**', async (route) => {
    const request = route.request()
    const u = new URL(request.url())
    const path = u.pathname.replace('/api/engine', '')
    let data
    if (path === '/api/stats') { reads++; if (heldStats) await heldStats; data = stats }
    else if (path === '/api/events') data = fresh ? [] : [{ id: 'fixture-event', timestamp: stamp, type: 'process.create', source: 'simulate', host: 'LAB-FIXTURE', process: { pid: 42, name: 'demo.exe' } }]
    else if (path === '/api/alerts') data = fresh ? [] : [alert]
    else if (path === '/api/rules') data = [{ id: 'demo-rule', name: 'Fixture rule', severity: 'critical', event_type: 'process.create', tactic: 'execution', mitre: 'T1059', tags: ['attack.execution', 'attack.t1059'], conditions: [] }]
    else if (path === '/api/sequences') data = []
    else if (path === '/api/suppressions') data = { entries: [] }
    else if (path === '/api/alerts/search') {
      if (u.searchParams.get('q') === second.id) data = { items: [second], source: 'sqlite', has_more: false, next_cursor: '', page_cursor: 'first', scanned: 1, scan_limited: false }
      else data = { items: [alert], source: 'sqlite', has_more: false, next_cursor: '', page_cursor: 'first', scanned: 1, scan_limited: false }
    } else if (/^\/api\/alerts\/[0-9a-f]{16}\/status$/.test(path) && request.method() === 'POST') {
      const action = request.postDataJSON()
      posts.push(action)
      const target = path.includes(second.id) ? second : alert
      Object.assign(target, { status: action.status, status_note: action.note, status_at: new Date().toISOString() })
      data = { alert_id: target.id, status: action.status, note: action.note, by: action.by, at: target.status_at }
    } else if (path === '/api/alerts/0123456789abcdef/forensics') {
      forensicReads++
      if (!forensicAvailable) { await route.fulfill({ status: 500, body: '' }); return }
      data = {
        alert: { ...alert, enrich: { parent_name: 'winword.exe' } }, captured_at: stamp, host: 'LAB-FIXTURE', window: '5m before alert',
        timeline: [{ id: 'fixture-event', timestamp: stamp, type: 'file.write', source: 'sysmon', host: 'LAB-FIXTURE',
          file: { path: 'C:\\Users\\Public\\fixture.dll', hashes: { sha256: 'fixture-hash' } }, enrichment: { parent_name: 'winword.exe' } }],
        summary: { events: 1, process_creates: 0, network_connects: 0, file_writes: 1, registry_sets: 0, process_accesses: 0, other: 0, distinct_users: 0, distinct_images: [] },
      }
    } else if (fresh && path === '/api/enroll') data = { enabled: true, hint: '', pending: 0, active: 0, usable_tokens: 0, writes: true, tokens: [], hosts: [] }
    else if (fresh && path === '/api/fleet') data = { enabled: true, hosts: [], online: 0, silent: 0, idle: 0, heartbeat_grace_min_s: 10 }
    else { await route.fulfill({ status: 404, body: '' }); return }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
  })
  return {
    reads: () => reads,
    posts: () => posts,
    forensicReads: () => forensicReads,
    enableForensics() { forensicAvailable = true },
    holdStats() { heldStats = new Promise((done) => { releaseStats = done }) },
    releaseStats() { const release = releaseStats; heldStats = releaseStats = null; release?.() },
  }
}

const rail = () => page.getByRole('navigation', { name: 'Secciones del centro de mando' })
const palette = () => page.getByRole('dialog', { name: 'Paleta de comandos' })
const search = () => palette().getByRole('combobox')
const paletteButton = () => page.locator('.v2-topbar').getByRole('button', { name: /^Buscar/ })
const pathIs = (path) => page.waitForFunction((p) => location.pathname === p, path)
// a key pressed on the page itself, never in a field
const focusBody = () => page.evaluate(() => { (document.activeElement instanceof HTMLElement) && document.activeElement.blur() })

async function download(click) {
  const [file] = await Promise.all([page.waitForEvent('download'), click()])
  const stream = await file.createReadStream()
  const parts = []
  for await (const chunk of stream) parts.push(chunk)
  return { name: file.suggestedFilename(), text: Buffer.concat(parts).toString('utf8') }
}

try {
  await startServer()
  browser = await chromium.launch({ headless: true, executablePath: process.env.CONSOLE_CHROMIUM_PATH || process.env.BROWSER_EXE })
  // The battery pins the Spanish product: the console resolves its default
  // language from the browser preference, so an explicit locale keeps these
  // ES assertions deterministic on any machine.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', locale: 'es-ES' })
  page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const fixture = await engineFixture(page)
  await page.goto(base + '/investigar?q=demo&custom=keep')
  await rail().waitFor()
  assert.deepEqual(errors, [], 'Unexpected runtime errors during reduced-motion hydration')

  await check('the top bar labels simulated events as demo data', async () => {
    await page.locator('.v2-topbar .v2-demo').waitFor()
  })
  await check('Ctrl+K opens the palette with search focus and a valid active option', async () => {
    await focusBody()
    await page.keyboard.press('Control+k')
    await search().waitFor()
    assert.equal(await search().evaluate((input) => document.activeElement === input), true)
    assert.equal(await search().evaluate((input) => Boolean(document.getElementById(input.getAttribute('aria-activedescendant')))), true)
    await page.keyboard.press('Escape')
    await palette().waitFor({ state: 'detached' })
  })
  await check('the palette button opens it and Escape gives the focus back to the button', async () => {
    await paletteButton().click()
    await search().waitFor()
    await page.keyboard.press('Escape')
    await palette().waitFor({ state: 'detached' })
    assert.equal(await paletteButton().evaluate((button) => document.activeElement === button), true)
  })
  await check('accent-insensitive search and Enter open the section', async () => {
    await paletteButton().click()
    await search().fill('DETECCION')
    assert.ok(await palette().getByRole('option').count() >= 1)
    assert.match(await palette().getByRole('option').first().innerText(), /Detección/)
    await page.keyboard.press('Enter')
    await pathIs('/deteccion')
    await rail().waitFor()
  })
  await check('an unknown search has no active option and Enter has no side effects', async () => {
    await focusBody()
    await page.keyboard.press('Control+k')
    await search().fill('unavailable-command')
    assert.equal(await palette().getByRole('option').count(), 0)
    assert.equal(await search().getAttribute('aria-activedescendant'), null)
    await page.keyboard.press('Enter')
    await search().waitFor()
    assert.equal(new URL(page.url()).pathname, '/deteccion')
    await page.keyboard.press('Escape')
  })
  await check('the refresh action reads the engine again', async () => {
    const before = fixture.reads()
    await paletteButton().click()
    await search().fill('actualizar los datos')
    const request = page.waitForRequest((r) => r.url().endsWith('/api/engine/api/stats'))
    await page.keyboard.press('Enter')
    await request
    await waitForFixture(() => fixture.reads() > before, 'Refresh never reached the stats fixture')
  })
  await check('chords open sections, typing in a field does not, and ? lists the shortcuts', async () => {
    await focusBody()
    await page.keyboard.press('g')
    await page.keyboard.press('a')
    await pathIs('/alertas')
    await rail().waitFor()
    const input = page.getByRole('searchbox', { name: 'Buscar en alertas' })
    await input.fill('g a')
    await page.waitForTimeout(300)
    assert.equal(new URL(page.url()).pathname, '/alertas')
    await input.fill('')
    await focusBody()
    await page.keyboard.press('?')
    const help = page.getByRole('dialog', { name: 'Atajos de teclado' })
    await help.waitFor()
    assert.match(await help.innerText(), /Modo NOC/)
    await page.keyboard.press('Escape')
    await help.waitFor({ state: 'detached' })
  })
  await check('a notification link opens its alert and triage posts without the stream', async () => {
    await page.goto(base + '/alertas?alert=0123456789abcdef')
    const title = page.locator('.v2-detail-title', { hasText: 'Fixture detection' })
    await title.waitFor()
    await page.locator('.v2-detail-body').getByRole('button', { name: 'Reconocer', exact: true }).click()
    await waitForFixture(() => fixture.posts().some((p) => p.status === 'acknowledged'), 'The acknowledgement never reached the engine fixture')
    await page.locator('.v2-detail-body').getByText('Reconocida', { exact: true }).first().waitFor()
  })
  await check('a linked alert that left the live window opens from the stored history', async () => {
    await page.goto(base + '/alertas?alert=fedcba9876543210')
    await page.locator('.v2-detail-title', { hasText: 'Second page detection' }).waitFor()
  })
  await check('forensic evidence loads on demand, retries, and exports the frozen bundle as JSON and JSONL', async () => {
    await page.goto(base + '/respuesta?alerta=0123456789abcdef')
    const region = page.getByRole('region', { name: 'Evidencia forense' })
    await region.waitFor()
    assert.equal(fixture.forensicReads(), 0, 'Evidence should remain lazy until asked for')
    await region.getByRole('button', { name: 'Ver la evidencia' }).click()
    await region.getByText('No se pudo leer la evidencia', { exact: false }).waitFor()
    fixture.enableForensics()
    await region.getByRole('button', { name: 'Ver la evidencia' }).click()
    await region.getByRole('button', { name: 'Exportar JSON', exact: true }).waitFor()
    assert.equal(fixture.forensicReads(), 2)
    const json = await download(() => region.getByRole('button', { name: 'Exportar JSON', exact: true }).click())
    const jsonl = await download(() => region.getByRole('button', { name: 'Exportar JSONL', exact: true }).click())
    assert.equal(json.name, 'forensic-0123456789abcdef.json')
    assert.equal(jsonl.name, 'forensic-0123456789abcdef.jsonl')
    const bundle = JSON.parse(json.text)
    const lines = jsonl.text.trimEnd().split('\n').map((line) => JSON.parse(line))
    assert.equal(bundle.alert.enrich.parent_name, 'winword.exe')
    assert.equal(bundle.timeline[0].file.hashes.sha256, 'fixture-hash')
    assert.deepEqual({ ...lines[0].bundle, timeline: lines.slice(1).map((row) => row.event) }, bundle)
    await region.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(captures, 'forensic-evidence-desktop.png') })
  })
  const savedKey = 'bluetardigrade.v2.alert-searches.v1'
  await check('saved alert searches keep their lens, apply it and survive a reload', async () => {
    await page.goto(base + '/alertas')
    const input = page.getByRole('searchbox', { name: 'Buscar en alertas' })
    await input.fill('LAB-FIXTURE')
    await page.getByRole('button', { name: /^Búsquedas guardadas/ }).click()
    const menu = page.getByRole('dialog', { name: 'Búsquedas guardadas de la cola' })
    await menu.getByRole('textbox', { name: 'Nombre de la búsqueda' }).fill('Host del laboratorio')
    await menu.getByRole('button', { name: 'Guardar', exact: true }).click()
    await page.waitForFunction((key) => (localStorage.getItem(key) ?? '').includes('Host del laboratorio'), savedKey)
    const stored = await page.evaluate((key) => localStorage.getItem(key), savedKey)
    assert.ok(stored.includes('LAB-FIXTURE'), 'the saved lens keeps its search')
    await page.keyboard.press('Escape')
    await input.fill('other-filter')
    await page.getByRole('button', { name: /^Búsquedas guardadas/ }).click()
    await page.getByRole('button', { name: 'Aplicar «Host del laboratorio»' }).click()
    await page.waitForFunction(() => document.querySelector('.v2-toolbar input[type="search"]')?.value === 'LAB-FIXTURE')
    await page.reload()
    await rail().waitFor()
    await page.getByRole('button', { name: /Búsquedas guardadas|Host del laboratorio/ }).first().click()
    await page.getByRole('button', { name: 'Aplicar «Host del laboratorio»' }).waitFor()
    await page.keyboard.press('Escape')
  })
  const reportKey = 'bluetardigrade.soc-reports.v1'
  await check('the analyst write-up saves in this browser and exports Markdown and JSON with the evidence', async () => {
    await page.goto(base + '/informes?vista=analista&alerta=0123456789abcdef')
    const form = page.locator('form.v2-wu-form')
    await form.getByLabel('Título', { exact: true }).fill('Fixture SOC report')
    await form.getByLabel('Analista', { exact: true }).fill('Fixture analyst')
    await form.getByLabel('Hallazgos', { exact: true }).fill('Human fixture investigation')
    // a select's label also reads its options: find it by the label's own text
    await form.locator('label', { hasText: 'Decisión' }).locator('select').selectOption('false_positive')
    await form.getByRole('button', { name: 'Guardar en este navegador' }).click()
    await form.getByText(/Guardado · revisión 1/).waitFor()
    const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).items[0], reportKey)
    assert.equal(saved.fields.decision, 'false_positive')
    assert.equal(saved.alert.source, 'suricata')
    assert.equal(saved.alert.attributes.ids_action, 'allowed')
    const md = await download(() => page.getByRole('button', { name: 'Markdown', exact: true }).click())
    const json = await download(() => page.getByRole('button', { name: 'JSON', exact: true }).click())
    assert.equal(JSON.parse(json.text).fields.findings, 'Human fixture investigation')
    assert.equal(JSON.parse(json.text).alert.network.destination_port, 443)
    assert.ok(md.text.includes('Human fixture investigation'))
    await page.reload()
    await page.waitForFunction(() => [...document.querySelectorAll('form.v2-wu-form textarea')].some((t) => t.value === 'Human fixture investigation'))
  })
  await check('a report prints on white paper with its colors, even without background graphics', async () => {
    await page.goto(base + '/informes?vista=analista&alerta=0123456789abcdef&imprimir=1')
    await page.locator('.v2-sheet').waitFor()
    await page.emulateMedia({ media: 'print' })
    const look = await page.evaluate(() => {
      const sheet = getComputedStyle(document.querySelector('.v2-sheet'))
      return {
        adjust: sheet.getPropertyValue('print-color-adjust') || sheet.getPropertyValue('-webkit-print-color-adjust'),
        paper: getComputedStyle(document.body).backgroundColor,
        rail: getComputedStyle(document.querySelector('.v2-rail')).visibility,
      }
    })
    await page.emulateMedia({ media: null })
    assert.deepEqual(look, { adjust: 'exact', paper: 'rgb(255, 255, 255)', rail: 'hidden' })
  })
  await check('Analítica draws its charts and exports a table as CSV', async () => {
    await page.goto(base + '/analitica')
    const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Alertas por severidad' }) })
    await panel.waitFor()
    await panel.getByRole('button', { name: 'Tabla', exact: true }).click()
    await panel.getByRole('cell', { name: 'Crítica', exact: true }).waitFor()
    await panel.getByRole('button', { name: /^Exportar/ }).click()
    const csv = await download(() => panel.getByRole('menuitem', { name: 'Datos en CSV' }).click())
    assert.ok(csv.name.endsWith('.csv'))
    assert.match(csv.text, /Crítica/)
    assert.equal(errors.length, 0, errors.join('\n'))
  })
  await check('the NOC wall switches screens by key and Escape goes back to Inicio', async () => {
    await page.goto(base + '/noc')
    await page.locator('.v2-noc-current').waitFor()
    await focusBody()
    await page.keyboard.press('2')
    await page.waitForFunction(() => document.querySelector('.v2-noc-current')?.textContent === 'Grafo de investigación')
    await page.keyboard.press('Escape')
    await pathIs('/')
    await rail().waitFor()
  })
  await check('the server HTML of Inicio paints the final frame of every entrance', async () => {
    const html = await (await fetch(base + '/')).text()
    const main = html.slice(html.indexOf('id="v2-content"'))
    assert.ok(main.length < html.length, 'the server HTML has no command center content')
    assert.deepEqual(main.match(/style="[^"]*opacity:0[^"]*"/g) ?? [], [], 'the server HTML still renders hidden entrance frames')
  })
  await check('reduced-motion hydration leaves every block of Inicio visible', async () => {
    await page.goto(base + '/')
    await rail().waitFor()
    await page.waitForTimeout(500)
    const hidden = await page.locator('#v2-content').evaluate((main) =>
      [...main.querySelectorAll('*')].filter((el) => el instanceof HTMLElement && el.offsetParent !== null && getComputedStyle(el).opacity === '0').length)
    assert.equal(hidden, 0, 'blocks stayed transparent under reduced motion')
    await page.screenshot({ path: join(captures, 'inicio-desktop.png') })
  })
  await check('top bar controls stay on screen at every laptop width', async () => {
    for (const width of [1280, 1366, 1440, 1536]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(150)
      const outside = await page.locator('.v2-topbar').evaluate((node) => [...node.querySelectorAll('button, a')]
        .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5) })
        .map((el) => el.getAttribute('aria-label') || el.textContent.trim()))
      assert.deepEqual(outside, [], `${width} px: top bar controls outside the viewport`)
    }
    await page.setViewportSize({ width: 1280, height: 900 })
  })
  await check('on a phone the palette fits the screen and its backdrop closes it', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await rail().waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Inicio scrolls sideways on a phone')
    await focusBody()
    await page.keyboard.press('Control+k')
    await search().waitFor()
    assert.ok(await palette().evaluate((dialog) => dialog.getBoundingClientRect().width <= innerWidth && dialog.scrollWidth <= dialog.clientWidth))
    await search().fill('reglas')
    await page.screenshot({ path: join(captures, 'palette-mobile.png') })
    await page.mouse.click(5, 5)
    await palette().waitFor({ state: 'detached' })
    await page.setViewportSize({ width: 1280, height: 900 })
  })
  await check('a fresh engine gets the first-run offer on Inicio, and its dismissal is remembered', async () => {
    const freshContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', locale: 'es-ES' })
    const freshPage = await freshContext.newPage()
    const freshErrors = []
    freshPage.on('pageerror', (error) => freshErrors.push(String(error)))
    await engineFixture(freshPage, { fresh: true })
    try {
      await freshPage.goto(base + '/')
      const offer = freshPage.locator('.v2-firstrun-offer')
      await offer.waitFor({ timeout: 10000 })
      await offer.getByRole('link', { name: 'Abrir la puesta en marcha' }).waitFor()
      await offer.getByRole('button', { name: 'No volver a proponerlo' }).click()
      await offer.waitFor({ state: 'detached' })
      const record = await freshPage.evaluate(() => localStorage.getItem('bluetardigrade.onboarding.v1'))
      assert.ok(record && JSON.parse(record).dismissed_at, 'dismissal not recorded')
      await freshPage.reload()
      await freshPage.getByRole('navigation', { name: 'Secciones del centro de mando' }).waitFor()
      await freshPage.waitForTimeout(1500)
      assert.equal(await offer.count(), 0, 'the offer came back after a recorded dismissal')
      assert.deepEqual(freshErrors, [], 'Unexpected runtime errors on a fresh engine')
    } finally {
      await freshContext.close()
    }
  })
  await check('the language toggle flips the command center to English and back', async () => {
    await page.getByRole('button', { name: /^Cambiar la consola a inglés/ }).click()
    await page.waitForFunction(() => document.documentElement.lang === 'en')
    await page.getByRole('navigation', { name: 'Command center sections' }).waitFor()
    await page.getByRole('button', { name: /^Switch the console to Spanish/ }).click()
    await page.waitForFunction(() => document.documentElement.lang === 'es')
    await rail().waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('bt-lang')), 'es')
  })
  assert.deepEqual(errors, [], 'Unexpected browser runtime errors')
  console.log(`Browser checks: ${passed}/${passed} passed; engine/SSE data are test fixtures.`)
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(captures, 'failure.png') }).catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  await browser?.close()
  if (server && server.exitCode === null) {
    server.kill('SIGTERM')
    await Promise.race([new Promise((done) => server.once('exit', done)), new Promise((done) => setTimeout(done, 3000))])
    if (server.exitCode === null) server.kill('SIGKILL')
  }
}
