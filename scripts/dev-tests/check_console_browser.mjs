// Browser regressions against the built classic console (parked at
// /clasica until it is deleted). All engine responses and
// SSE frames below are isolated fixtures; no running Go engine is contacted.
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

async function engineFixture(page) {
  let reads = 0
  let heldStats = null
  let releaseStats = null
  let forensicReads = 0
  let forensicAvailable = false
  const stamp = new Date().toISOString()
  const alert = { id: '0123456789abcdef', timestamp: stamp, rule_id: 'demo-rule', rule_name: 'Fixture detection', severity: 'critical', host: 'LAB-FIXTURE', event_id: 'fixture-event', event_type: 'process.create', summary: 'Isolated browser regression evidence', source: 'suricata', attributes: { ids_signature: 'Fixture IDS signature', ids_action: 'allowed', ids_verdict: 'drop' }, network: { source_ip: '10.0.0.1', destination_ip: '8.8.8.8', destination_port: 443 }, matched_on: [], status: 'new' }
  const second = { ...alert, id: 'fedcba9876543210', rule_name: 'Second page detection' }
  const stats = { uptime_s: 100, events_total: 1, alerts_total: 1, events_per_min: 1, dropped: 0, ingest_rejected: 0, by_severity: { critical: 1 }, rules_count: 1, rules_types: ['process.create'], events_buffered: 1, webhook_sent: 0, webhook_failed: 0, webhook_dropped: 0, suppressions_active: 0, correlator_states: 0, correlator_sequences: 0, correlator_cap: 0, risk_hosts_tracked: 0, hot_hosts: [] }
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
    else if (path === '/api/events') data = [{ id: 'fixture-event', timestamp: stamp, type: 'process.create', source: 'simulate', host: 'LAB-FIXTURE', process: { pid: 42, name: 'demo.exe' } }]
    else if (path === '/api/alerts') data = [alert]
    else if (path === '/api/rules') data = [{ id: 'demo-rule', name: 'Fixture rule', severity: 'critical', event_type: 'process.create', tags: [], conditions: [] }]
    else if (path === '/api/sequences') data = []
    else if (path === '/api/suppressions') data = { entries: [] }
    else if (path === '/api/alerts/search') {
      const last = u.searchParams.get('cursor') === 'second'
      data = { items: [last ? second : alert], source: 'sqlite', has_more: !last, next_cursor: last ? '' : 'second', page_cursor: last ? 'second' : 'first', scanned: 1, scan_limited: false }
    } else if (path === '/api/alerts/0123456789abcdef/status' && request.method() === 'POST') {
      const action = request.postDataJSON()
      Object.assign(alert, { status: action.status, status_note: action.note, status_at: new Date().toISOString() })
      data = { alert_id: alert.id, status: action.status, note: action.note, by: action.by, at: alert.status_at }
    } else if (path === '/api/alerts/0123456789abcdef/forensics') {
      forensicReads++
      if (!forensicAvailable) { await route.fulfill({ status: 500, body: '' }); return }
      data = {
        alert: { ...alert, enrich: { parent_name: 'winword.exe' } }, captured_at: stamp, host: 'LAB-FIXTURE', window: '5m before alert',
        timeline: [{ id: 'fixture-event', timestamp: stamp, type: 'file.write', source: 'sysmon', host: 'LAB-FIXTURE',
          file: { path: 'C:\\Users\\Public\\fixture.dll', hashes: { sha256: 'fixture-hash' } }, enrichment: { parent_name: 'winword.exe' } }],
        summary: { events: 1, process_creates: 0, network_connects: 0, file_writes: 1, registry_sets: 0, process_accesses: 0, other: 0, distinct_users: 0, distinct_images: [] },
      }
    } else { await route.fulfill({ status: 404, body: '' }); return }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
  })
  return {
    reads: () => reads,
    forensicReads: () => forensicReads,
    enableForensics() { forensicAvailable = true },
    holdStats() { heldStats = new Promise((done) => { releaseStats = done }) },
    releaseStats() { const release = releaseStats; heldStats = releaseStats = null; release?.() },
  }
}

async function waitView(view) {
  await page.waitForFunction((expected) => (new URLSearchParams(location.search).get('view') || 'panel') === expected, view)
}
const focusMain = () => page.locator('#console-main').focus()
const openPalette = () => page.getByRole('button', { name: /^Abrir comandos/ }).click()
const palette = () => page.getByRole('dialog', { name: 'Comandos de la consola' })
const search = () => palette().getByRole('combobox', { name: 'Buscar comandos' })

try {
  await startServer()
  browser = await chromium.launch({ headless: true, executablePath: process.env.CONSOLE_CHROMIUM_PATH || process.env.BROWSER_EXE })
  // The battery pins the Spanish product: the console resolves its default
  // language from the browser preference (IDEA-10), so an explicit locale
  // keeps these ES assertions deterministic on any machine.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', locale: 'es-ES' })
  page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const fixture = await engineFixture(page)
  await page.goto(base + '/clasica?view=flujo&fq=demo&tipo=process.create&custom=keep')
  await waitView('flujo')
  await page.getByRole('textbox', { name: 'Buscar en el flujo de telemetría' }).waitFor()
  await page.getByLabel('La ventana recibida contiene datos de demostración').waitFor()
  assert.deepEqual(errors, [], 'Unexpected runtime errors during reduced-motion hydration')

  await check('Ctrl+K opens the palette with search focus and a valid active option', async () => {
    await focusMain()
    await page.keyboard.press('Control+k')
    await search().waitFor()
    assert.equal(await search().evaluate((input) => document.activeElement === input), true)
    assert.equal(await search().evaluate((input) => Boolean(document.getElementById(input.getAttribute('aria-activedescendant')))), true)
  })
  await check('native dialog traps forward and reverse Tab and restores its opener', async () => {
    await page.keyboard.press('Escape')
    await openPalette()
    await page.keyboard.press('Tab')
    assert.equal(await palette().evaluate((dialog) => dialog.contains(document.activeElement)), true)
    await page.keyboard.press('Shift+Tab')
    assert.equal(await palette().evaluate((dialog) => dialog.contains(document.activeElement)), true)
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('button', { name: /^Abrir comandos/ }).evaluate((button) => document.activeElement === button), true)
  })
  await check('accent-insensitive search and Enter navigate while preserving other URL lenses', async () => {
    await openPalette()
    await search().fill('DETECCION reglas')
    assert.equal(await palette().getByRole('option').count(), 1)
    await page.keyboard.press('Enter')
    await waitView('reglas')
    assert.equal(new URL(page.url()).searchParams.get('custom'), 'keep')
    assert.equal(new URL(page.url()).searchParams.get('fq'), 'demo')
    // URL navigation is synchronous; the shell transfers focus on the
    // next animation frame after closing the command dialog. Wait for
    // that observable behavior, with a bound that still fails on lost focus.
    await page.waitForFunction(() => document.activeElement === document.getElementById('console-main'), undefined, { timeout: 5000 })
    assert.equal(await page.locator('#console-main').evaluate((main) => document.activeElement === main), true)
  })
  await check('unknown commands have no active descendant and Enter has no side effects', async () => {
    await openPalette()
    await search().fill('unavailable-command')
    assert.equal(await palette().getByRole('option').count(), 0)
    assert.equal(await search().getAttribute('aria-activedescendant'), null)
    await page.keyboard.press('Enter')
    await search().waitFor()
    await waitView('reglas')
    await page.keyboard.press('Escape')
  })
  await check('arrow navigation selects a command, and revisiting the current view adds no history entry', async () => {
    await openPalette()
    await search().fill('flujo')
    await page.keyboard.press('Enter')
    await waitView('flujo')
    const length = await page.evaluate(() => history.length)
    await openPalette()
    await page.keyboard.press('ArrowDown')
    assert.equal(await search().getAttribute('aria-activedescendant'), await palette().getByRole('option', { selected: true }).getAttribute('id'))
    await search().fill('flujo')
    await page.keyboard.press('Enter')
    await waitView('flujo')
    assert.equal(await page.evaluate(() => history.length), length)
    await page.goBack()
    await waitView('reglas')
  })
  await check('refresh command uses the shared provider and help handoff keeps one modal', async () => {
    const before = fixture.reads()
    await openPalette()
    await search().fill('recuperar motor')
    await page.waitForFunction(() => document.querySelector('dialog[open] [role="combobox"]')?.getAttribute('aria-activedescendant')?.endsWith('-refresh'))
    fixture.holdStats()
    const request = page.waitForRequest((request) => request.url().endsWith('/api/engine/api/stats'))
    await page.keyboard.press('Enter')
    await request
    // Playwright emits "request" before dispatching the async route handler.
    // Wait for the fixture to observe the request before checking its counter.
    await waitForFixture(() => fixture.reads() > before, 'Refresh request never reached the stats fixture')
    assert.ok(fixture.reads() > before)
    await openPalette()
    await search().fill('recuperar motor')
    await page.waitForFunction(() => {
      const input = document.querySelector('dialog[open] [role="combobox"]')
      const id = input?.getAttribute('aria-activedescendant')
      return id?.endsWith('-refresh') && document.getElementById(id)?.getAttribute('aria-disabled') === 'true'
    })
    const heldReads = fixture.reads()
    await page.keyboard.press('Enter')
    await search().waitFor()
    assert.equal(fixture.reads(), heldReads)
    fixture.releaseStats()
    await page.waitForFunction(() => !document.querySelector('[role="option"][aria-disabled="true"]'))
    await page.keyboard.press('Escape')
    await openPalette()
    await search().fill('ayuda teclado')
    await page.keyboard.press('Enter')
    await page.getByRole('dialog', { name: 'Atajos de teclado' }).waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 1)
    await page.keyboard.press('Shift+Tab')
    assert.equal(await page.getByRole('dialog', { name: 'Atajos de teclado' }).evaluate((dialog) => dialog.contains(document.activeElement)), true)
    await page.keyboard.press('Escape')
  })
  await check('typing, composite widgets, composition and consumed events do not trigger navigation', async () => {
    await focusMain()
    await page.keyboard.press('g')
    await page.keyboard.press('f')
    await waitView('flujo')
    const input = page.getByRole('textbox', { name: 'Buscar en el flujo de telemetría' })
    await input.fill('g a ?')
    await input.press('Control+k')
    await waitView('flujo')
    assert.equal(await page.locator('dialog[open]').count(), 0)
    await focusMain()
    await page.keyboard.press('g')
    await input.focus()
    await focusMain()
    await page.keyboard.press('a')
    await waitView('flujo')
    await page.locator('#console-main').evaluate((main) => {
      main.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', isComposing: true, bubbles: true }))
      main.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
      const used = new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true })
      used.preventDefault()
      main.dispatchEvent(used)
      main.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
      main.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }))
      main.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', repeat: true, bubbles: true }))
      main.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    })
    await waitView('flujo')
    const select = page.getByRole('combobox', { name: 'Filtrar por tipo de evento' })
    await select.focus()
    await page.keyboard.press('g')
    await page.keyboard.press('a')
    await waitView('flujo')
    await page.keyboard.press('Escape')
  })
  await check('reduced-motion hydration leaves every dashboard block visible', async () => {
    // A fresh load hydrates the server-rendered panel (a client-side
    // navigation would mount it without the server's initial styles).
    await page.goto(base + '/clasica?fq=demo&tipo=process.create&custom=keep')
    await waitView('panel')
    await page.getByRole('region', { name: 'Resumen de operación' }).waitFor()
    await page.waitForTimeout(500)
    // No block may stay transparent once the client runs, whatever the
    // motion preference. Hover-only halos are exempt.
    const hidden = await page.locator('#console-main').evaluate((main) =>
      [...main.querySelectorAll('*')].filter((el) => el instanceof HTMLElement && el.offsetParent !== null
        && getComputedStyle(el).opacity === '0' && !el.classList.contains('spotlight-card__halo')).length)
    assert.equal(hidden, 0, 'dashboard blocks stayed transparent under reduced motion')
  })
  await check('the server HTML paints the final frame of every entrance', async () => {
    // Entrance animations start only after hydration (useEntrance). The
    // server cannot know the reduced-motion preference: its old hidden
    // frame mismatched a reduced-motion client (an attribute diff React
    // leaves unpatched) and kept every block invisible until the scripts
    // ran. A production build does not diff attributes, so the guard reads
    // the HTML itself.
    const html = await (await fetch(base + '/clasica')).text()
    const main = html.slice(html.indexOf('id="console-main"'))
    assert.ok(main.length < html.length, 'the server HTML has no console main')
    assert.deepEqual(main.match(/style="[^"]*opacity:0[^"]*"/g) ?? [], [], 'the server HTML still renders hidden entrance frames')
  })
  await check('dashboard shortcuts open the counted live lens and Back restores the prior investigation', async () => {
    await waitView('panel')
    const originalSearch = new URL(page.url()).search
    await page.evaluate(() => {
      const url = new URL(location.href)
      for (const [key, value] of Object.entries({ q: 'obsolete', sev: 'low', estado: 'closed', historial: '1', alert: 'old-id' })) url.searchParams.set(key, value)
      history.replaceState(history.state, '', url)
    })
    const prior = page.url()
    for (const [name, state, severity] of [
      ['Ver críticas sin cerrar', 'open', 'critical'],
      ['Ver alertas nuevas', 'new', null],
      ['Ver alertas reconocidas', 'acknowledged', null],
      ['Ver alertas cerradas', 'closed', null],
    ]) {
      await page.getByRole('button', { name: state === 'open' ? name : new RegExp('^' + name + '[: ]') }).click()
      await waitView('alertas')
      const params = new URL(page.url()).searchParams
      assert.equal(params.get('estado'), state)
      assert.equal(params.get('sev'), severity)
      for (const key of ['q', 'historial', 'alert']) assert.equal(params.get(key), null)
      assert.equal(params.get('custom'), 'keep')
      assert.equal(params.get('fq'), new URLSearchParams(originalSearch).get('fq'))
      await page.waitForFunction(() => document.activeElement?.id === 'console-main')
      if (state === 'open' || state === 'new') await page.getByRole('button', { name: 'Fixture detection', exact: true }).waitFor()
      await page.goBack()
      await waitView('panel')
      assert.equal(page.url(), prior)
    }
    await page.evaluate((search) => history.replaceState(history.state, '', location.pathname + search + location.hash), originalSearch)
    await page.screenshot({ path: join(captures, 'dashboard-triage.png') })
  })
  await check('historical alert paging and POST triage work without an SSE acknowledgement', async () => {
    await openPalette()
    await search().fill('historial')
    await page.keyboard.press('Enter')
    await waitView('alertas')
    await page.getByRole('button', { name: 'Histórico', exact: true }).click()
    await page.getByRole('button', { name: 'Fixture detection', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
    await page.getByRole('button', { name: 'Second page detection', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Anterior', exact: true }).click()
    await page.getByRole('button', { name: 'Fixture detection', exact: true }).click()
    await page.getByRole('button', { name: 'Reconocer', exact: true }).click()
    await page.getByRole('button', { name: 'Cerrar', exact: true }).waitFor()
  })
  await check('forensic retry and real JSON/JSONL downloads preserve the complete frozen evidence', async () => {
    const toggle = page.getByRole('button', { name: 'Línea de tiempo forense', exact: true })
    assert.equal(fixture.forensicReads(), 0, 'Evidence should remain lazy until expanded')
    await toggle.click()
    await page.getByRole('button', { name: 'Reintentar evidencia', exact: true }).waitFor()
    fixture.enableForensics()
    await page.getByRole('button', { name: 'Reintentar evidencia', exact: true }).click()
    const region = page.getByRole('region', { name: 'Línea de tiempo forense' })
    await region.getByRole('button', { name: 'Descargar evidencia JSON', exact: true }).waitFor()
    assert.equal(fixture.forensicReads(), 2)
    const files = []
    for (const format of ['JSON', 'JSONL']) {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        region.getByRole('button', { name: `Descargar evidencia ${format}`, exact: true }).click(),
      ])
      assert.equal(download.suggestedFilename(), `forensic-0123456789abcdef.${format.toLowerCase()}`)
      const stream = await download.createReadStream()
      assert.ok(stream, 'Download must contain readable evidence')
      const parts = []
      for await (const chunk of stream) parts.push(chunk)
      files.push(Buffer.concat(parts).toString('utf8'))
    }
    const json = JSON.parse(files[0])
    const jsonl = files[1].trimEnd().split('\n').map((line) => JSON.parse(line))
    assert.equal(json.alert.enrich.parent_name, 'winword.exe')
    assert.equal(json.timeline[0].file.hashes.sha256, 'fixture-hash')
    assert.deepEqual({ ...jsonl[0].bundle, timeline: jsonl.slice(1).map((row) => row.event) }, json)
    await region.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(captures, 'forensic-evidence-desktop.png') })
  })
  await check('desktop palette has no horizontal overflow and captures a labelled fixture view', async () => {
    await openPalette()
    assert.ok(await palette().evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth))
    await page.screenshot({ path: join(captures, 'palette-desktop.png') })
    await page.keyboard.press('Escape')
  })
  await check('header controls stay on screen at every laptop width', async () => {
    // The control group scrolled sideways (overflow-x-auto) and hid its last
    // controls off the edge at every width from 1280 to 1536 px; it wraps
    // now, so every control is reachable without a hidden scroll.
    const header = page.getByRole('button', { name: /^Abrir comandos/ }).locator('xpath=ancestor::header[1]')
    for (const width of [1280, 1366, 1440, 1536]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(150)
      const outside = await header.evaluate((node) => [...node.querySelectorAll('button, a')]
        .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5) })
        .map((el) => el.getAttribute('aria-label') || el.textContent.trim()))
      assert.deepEqual(outside, [], `${width} px: header controls outside the viewport`)
    }
    await page.setViewportSize({ width: 1280, height: 900 })
  })
  await check('mobile viewport opens the palette and backdrop closes it with reduced motion', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.getByLabel('La ventana recibida contiene datos de demostración').isVisible(), true)
    await openPalette()
    assert.ok(await palette().evaluate((dialog) => dialog.getBoundingClientRect().width <= innerWidth && dialog.scrollWidth <= dialog.clientWidth))
    await search().fill('reglas')
    await page.screenshot({ path: join(captures, 'palette-mobile.png') })
    await page.mouse.click(5, 5)
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), '')
  })
  await check('mobile forensic evidence and exports fit the alert detail', async () => {
    const region = page.getByRole('region', { name: 'Línea de tiempo forense' })
    await region.getByRole('button', { name: 'Descargar evidencia JSONL', exact: true }).waitFor()
    assert.ok(await region.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await region.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(captures, 'forensic-evidence-mobile.png') })
  })
  const savedKey = 'bluetardigrade.saved-searches.v1'
  const savedToggle = () => page.getByRole('button', { name: /Búsquedas guardadas/ })
  const savedRegion = () => page.getByRole('region', { name: 'Búsquedas guardadas', exact: true })
  await check('saved alert hunts restore fresh filters, preserve URL lenses and survive reload', async () => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await savedToggle().click()
    await page.getByLabel('Nombre de búsqueda', { exact: true }).fill('Host del laboratorio')
    await page.getByRole('textbox', { name: 'Buscar en alertas', exact: true }).fill('LAB-FIXTURE')
    await page.getByRole('button', { name: 'Guardar filtros actuales', exact: true }).click()
    await page.getByText('Búsqueda guardada.', { exact: true }).waitFor()
    const record = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).items[0], savedKey)
    assert.equal(record.lens.q, 'LAB-FIXTURE')
    assert.equal(record.lens.scope, 'history')
    assert.equal(record.lens.alert, undefined)
    await savedRegion().scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(captures, 'saved-searches-desktop.png') })
    await page.getByRole('textbox', { name: 'Buscar en alertas', exact: true }).fill('other-filter')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('q') === 'other-filter')
    const before = page.url()
    await page.getByRole('button', { name: 'Aplicar búsqueda Host del laboratorio', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[aria-label="Buscar en alertas"]')?.value === 'LAB-FIXTURE')
    assert.equal(new URL(page.url()).searchParams.get('custom'), 'keep')
    assert.equal(new URL(page.url()).searchParams.get('alert'), null)
    await page.goBack()
    await page.waitForFunction(() => document.querySelector('[aria-label="Buscar en alertas"]')?.value === 'other-filter')
    assert.equal(page.url(), before)
    await page.reload()
    await savedToggle().click()
    await page.getByRole('button', { name: 'Aplicar búsqueda Host del laboratorio', exact: true }).waitFor()
  })
  await check('cross-tab saved hunts update live and names render as text', async () => {
    const secondTab = await context.newPage()
    await engineFixture(secondTab)
    await secondTab.goto(base + '/clasica')
    try {
      await secondTab.evaluate((key) => localStorage.setItem(key, JSON.stringify({ version: 1, items: [{ id: 'c'.repeat(32), name: '<img src=x>', lens: { kind: 'alerts', severity: 'high', state: 'open', scope: 'history', q: '' } }] })), savedKey)
      await page.getByRole('button', { name: 'Aplicar búsqueda <img src=x>', exact: true }).waitFor()
      assert.equal(await savedRegion().locator('img').count(), 0)
      await page.getByRole('button', { name: 'Eliminar búsqueda <img src=x>', exact: true }).click()
      await page.getByText('Búsqueda eliminada.', { exact: true }).waitFor()
      const items = await secondTab.evaluate((key) => JSON.parse(localStorage.getItem(key)).items, savedKey)
      assert.deepEqual(items, [])
      // Unreadable state must not be silently replaced by a later save.
      await secondTab.evaluate((key) => localStorage.setItem(key, '{invalid fixture'), savedKey)
      await page.getByText(/No se pudieron leer las búsquedas/).waitFor()
      await page.getByLabel('Nombre de búsqueda', { exact: true }).fill('Preserve storage')
      await page.getByRole('button', { name: 'Guardar filtros actuales', exact: true }).click()
      await page.getByText(/No se pudo guardar en este navegador/).waitFor()
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), savedKey), '{invalid fixture')
      await secondTab.evaluate((key) => localStorage.removeItem(key), savedKey)
      await page.waitForFunction(() => !document.querySelector('[role="region"][aria-label="Búsquedas guardadas"] [role="alert"]'))
    } finally { await secondTab.close() }
  })
  await check('telemetry hunts cap typed text and restore the same filters after reload', async () => {
    await openPalette()
    await search().fill('flujo')
    await page.keyboard.press('Enter')
    await waitView('flujo')
    const query = page.getByRole('textbox', { name: 'Buscar en el flujo de telemetría', exact: true })
    await query.waitFor()
    await savedToggle().click()
    await page.getByLabel('Nombre de búsqueda', { exact: true }).fill('Telemetría pendiente')
    await query.fill('x'.repeat(150))
    await page.getByRole('button', { name: 'Guardar filtros actuales', exact: true }).click()
    await page.getByText('Búsqueda guardada.', { exact: true }).waitFor()
    assert.equal(await query.inputValue(), 'x'.repeat(120))
    const record = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).items[0], savedKey)
    assert.equal(record.lens.q, 'x'.repeat(120))
    assert.equal(record.lens.kind, 'events')
    await query.fill('temporary')
    await page.getByRole('button', { name: 'Aplicar búsqueda Telemetría pendiente', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[aria-label="Buscar en el flujo de telemetría"]')?.value.length === 120)
    await page.reload()
    await query.waitFor()
    await page.waitForFunction(() => document.querySelector('[aria-label="Buscar en el flujo de telemetría"]')?.value.length === 120)
    await savedToggle().click()
    await page.getByRole('button', { name: 'Aplicar búsqueda Telemetría pendiente', exact: true }).waitFor()
  })
  await check('mobile saved hunts keep the form and actions within the viewport', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await savedRegion().evaluate((node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth))
    await savedRegion().scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(captures, 'saved-searches-mobile.png') })
    await page.getByRole('button', { name: 'Eliminar búsqueda Telemetría pendiente', exact: true }).click()
    await page.getByText('Búsqueda eliminada.', { exact: true }).waitFor()
  })
  const reportKey = 'bluetardigrade.soc-reports.v1'
  const reportRegion = () => page.getByRole('region', { name: 'Informe de investigación', exact: true })
  await check('SOC report saves and reloads human analysis with exact source evidence and exports', async () => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(base + '/clasica?view=alertas&alert=0123456789abcdef')
    await reportRegion().getByRole('button', { name: 'Redactar informe', exact: true }).click()
    await reportRegion().getByLabel('Título del informe', { exact: true }).fill('Fixture SOC report')
    await reportRegion().getByLabel('Analista declarado', { exact: true }).fill('Fixture analyst')
    await reportRegion().getByLabel('Hallazgos', { exact: true }).fill('Human fixture investigation')
    await reportRegion().getByLabel('Clasificación humana', { exact: true }).selectOption('false_positive')
    await reportRegion().getByRole('button', { name: 'Guardar informe', exact: true }).click()
    await reportRegion().getByText('Informe guardado en este navegador.', { exact: true }).waitFor()
    const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).items[0], reportKey)
    assert.equal(saved.fields.decision, 'false_positive')
    assert.equal(saved.alert.source, 'suricata')
    assert.equal(saved.alert.attributes.ids_action, 'allowed')
    assert.equal(saved.alert.attributes.ids_verdict, 'drop')
    const files = []
    for (const name of ['Exportar Markdown', 'Exportar JSON']) {
      const downloading = page.waitForEvent('download')
      await reportRegion().getByRole('button', { name, exact: true }).click()
      const download = await downloading
      const stream = await download.createReadStream()
      const chunks = []; for await (const chunk of stream) chunks.push(chunk)
      files.push(Buffer.concat(chunks).toString('utf8'))
    }
    assert.equal(JSON.parse(files[1]).fields.findings, 'Human fixture investigation')
    assert.equal(JSON.parse(files[1]).alert.network.destination_port, 443)
    assert.ok(files[0].includes('Evidencia recibida'))
    assert.ok(await reportRegion().evaluate((node) => node.scrollWidth <= node.clientWidth))
    await reportRegion().scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(captures, 'soc-report-desktop.png') })
    await page.reload()
    await reportRegion().getByRole('button', { name: 'Redactar informe', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea[id$="-findings"]')?.value === 'Human fixture investigation')
  })
  await check('mobile SOC report controls remain within the alert detail', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await reportRegion().evaluate((node) => node.scrollWidth <= node.clientWidth))
    await reportRegion().getByLabel('Hallazgos', { exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(captures, 'soc-report-mobile.png') })
  })
  await check('saved report catalog reopens and deletes snapshots without selecting the live alert', async () => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(base + '/clasica?view=alertas')
    await page.getByText('Informes guardados (1/10)', { exact: true }).click()
    await page.getByRole('button', { name: 'Abrir informe', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea[id$="-findings"]')?.value === 'Human fixture investigation')
    await reportRegion().getByRole('button', { name: 'Eliminar versión local', exact: true }).click()
    await page.getByText('Informes guardados (0/10)', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).items, reportKey), [])
  })
  await check('first-run assistant opens on a fresh engine, records its dismissal and offers itself again from the sidebar', async () => {
    // A separate context: the shared fixture leaves enrollment unanswered
    // (404), which must keep the assistant closed; here the engine answers
    // a genuinely fresh install so the offer path is exercised for real.
    const freshContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark', locale: 'es-ES' })
    const freshPage = await freshContext.newPage()
    const freshErrors = []
    freshPage.on('pageerror', (error) => freshErrors.push(String(error)))
    await engineFixture(freshPage)
    await freshPage.route('**/api/engine/api/enroll', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: true, hint: '', pending: 0, active: 0, usable_tokens: 0, writes: true, tokens: [], hosts: [] }) }))
    await freshPage.route('**/api/engine/api/fleet', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: true, hosts: [], online: 0, silent: 0, idle: 0, heartbeat_grace_min_s: 10 }) }))
    const wizard = freshPage.getByRole('dialog', { name: 'Puesta en marcha', exact: true })
    try {
      await freshPage.goto(base + '/clasica')
      await wizard.waitFor({ timeout: 10000 })
      await freshPage.screenshot({ path: join(captures, 'onboarding-wizard.png'), fullPage: false })
      for (const step of ['Acceso a la consola y administrador', 'Certificado TLS de ingesta', 'Primer token de alta', 'Comprobar el sensor']) {
        assert.ok(await wizard.getByText(step, { exact: true }).isVisible(), `missing step: ${step}`)
      }
      assert.ok(await wizard.getByRole('checkbox', { name: 'No volver a proponerlo al abrir la consola' }).isVisible())
      // The token step offers the real form; the sensor step waits on the operator.
      assert.ok(await wizard.getByRole('button', { name: 'Crear token de alta' }).isVisible())
      assert.ok(await wizard.getByText('Crea el token en el paso anterior', { exact: false }).isVisible())
      await wizard.getByRole('checkbox', { name: 'No volver a proponerlo al abrir la consola' }).check()
      const record = await freshPage.evaluate(() => localStorage.getItem('bluetardigrade.onboarding.v1'))
      assert.ok(record && JSON.parse(record).dismissed_at, 'dismissal not recorded')
      await wizard.getByRole('button', { name: 'Cerrar el asistente' }).click()
      await freshPage.goto(base + '/clasica')
      await freshPage.getByRole('button', { name: /^Abrir comandos/ }).waitFor()
      let reopened = false
      for (let waited = 0; waited < 2000 && !reopened; waited += 100) {
        reopened = await wizard.isVisible().catch(() => false)
        if (!reopened) await freshPage.waitForTimeout(100)
      }
      assert.equal(reopened, false, 'assistant reopened after a recorded dismissal')
      await freshPage.getByRole('button', { name: 'Puesta en marcha', exact: true }).click()
      await wizard.waitFor()
      await wizard.getByRole('button', { name: 'Cerrar el asistente' }).click()
      assert.deepEqual(freshErrors, [], 'Unexpected runtime errors in the assistant')
    } finally {
      await freshContext.close()
    }
  })
  await check('language toggle flips the chrome to English and back to Spanish (IDEA-10)', async () => {
    // The accessible name is the active dictionary's own wording, so it
    // changes with the language; <html lang> follows for assistive tech.
    await page.getByRole('button', { name: /^Cambiar la consola a inglés/ }).click()
    await page.waitForFunction(() => document.documentElement.lang === 'en')
    await page.locator('aside').getByText('Dashboard', { exact: true }).waitFor()
    await page.getByRole('button', { name: /^Switch the console to Spanish/ }).click()
    await page.waitForFunction(() => document.documentElement.lang === 'es')
    await page.locator('aside').getByText('Panel', { exact: true }).waitFor()
    // The choice persists for the whole context (localStorage key bt-lang).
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
