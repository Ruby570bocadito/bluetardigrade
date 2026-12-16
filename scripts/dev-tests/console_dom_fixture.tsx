// Functional DOM regression fixtures of the command center: the real data
// providers, the alert history, the response view's forensic evidence,
// saved alert searches and the analyst write-up, rendered in jsdom. No
// live engine or network is used. Run through check_console_dom.mjs; see
// the dev-tests README.
import { JSDOM } from 'jsdom'
import React from 'react'
import assert from 'node:assert/strict'
import { useEngine } from '../../web/console/src/components/providers/engine-provider'
import { V2Providers } from '../../web/console/src/components/v2/providers'
import { HomeView } from '../../web/console/src/components/v2/home/home-view'
import { AlertResponse } from '../../web/console/src/components/v2/respond/alert-response'
import { SavedSearches } from '../../web/console/src/components/v2/alerts/saved-searches'
import { WriteUp } from '../../web/console/src/components/v2/reports/write-up'
import { useAlertHistory } from '../../web/console/src/hooks/use-alert-history'
import { DEFAULT_LENS } from '../../web/console/src/lib/v2/alerts-model'
import { ALERT_SEARCHES_KEY } from '../../web/console/src/lib/v2/saved-alert-searches'
import { readReports, REPORT_KEY, saveReport } from '../../web/console/src/lib/soc-report'
import { LANG_STORAGE_KEY } from '../../web/console/src/lib/i18n'
import type { SfAlert } from '../../web/console/src/lib/console-types'
import type { AlertSearchFilters } from '../../web/console/src/lib/alert-search'

const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost:3000', pretendToBeVisual: true })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLFormElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'Element', 'SVGElement', 'Node', 'DocumentFragment', 'Event', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'FocusEvent', 'StorageEvent', 'MutationObserver', 'navigator']) {
  Object.defineProperty(globalThis, key, { value: (dom.window as any)[key], configurable: true, writable: true })
}
;(globalThis as any).getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
dom.window.matchMedia = (() => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })) as any
;(globalThis as any).requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
;(globalThis as any).cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
;(globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
// The fixture pins Spanish strings; jsdom reports navigator.language 'en-US',
// so the console language is stored explicitly (a stored choice always wins).
dom.window.localStorage.setItem(LANG_STORAGE_KEY, 'es')

class FakeSource {
  static OPEN = 1
  static instances: FakeSource[] = []
  readyState = 0
  closed = false
  listeners = new Map<string, Function[]>()
  onopen: Function | null = null
  onerror: Function | null = null
  constructor() {
    FakeSource.instances.push(this)
    queueMicrotask(() => { this.readyState = 1; this.onopen?.() })
  }
  addEventListener(topic: string, fn: Function) {
    this.listeners.set(topic, [...(this.listeners.get(topic) ?? []), fn])
  }
  emit(topic: string, data: unknown) {
    for (const fn of this.listeners.get(topic) ?? []) fn({ data: JSON.stringify(data) })
  }
  close() { this.closed = true; this.readyState = 2 }
}
;(globalThis as any).EventSource = FakeSource

let engineUp = true
let responseAvailable = true
let holdStats = false
let releaseStats: (() => void) | null = null
let ruleName = 'Original rule'
let snapshotEvents = [{ id: 'old-event', timestamp: new Date(Date.now() - 239000).toISOString(), type: 'process.create', source: 'simulate', host: 'LAB', process: { pid: 1, name: 'demo.exe' } }]
const alert = { id: '0123456789abcdef', timestamp: new Date().toISOString(), rule_id: 'rule', rule_name: 'Detection', severity: 'critical', host: 'LAB', event_id: 'old-event', event_type: 'process.create', summary: 'demo evidence', matched_on: [], status: 'acknowledged' }
const historicalAlert = { ...alert, id: 'fedcba9876543210', rule_name: 'Historical evidence', status: 'new', status_at: '', status_note: '' }
const secondHistoricalAlert = { ...historicalAlert, id: 'bbbbbbbbbbbbbbbb', rule_name: 'Second page evidence' }
let historySource = 'sqlite'
let historyMissing = false
let releaseSearch: (() => void) | null = null
const historyRequests: string[] = []
// the forensic snapshot of an alert: an error, the bundle, or held back
let forensicMode: 'error' | 'bundle' | 'hold' = 'error'
let releaseForensic: (() => void) | null = null
const forensicReads: string[] = []
const snapshot = (id: string) => ({
  alert: { id, rule_name: 'Frozen alert', matched_on: ['process.name'], enrich: { parent_name: 'winword.exe' } },
  captured_at: '2026-10-01T12:00:00Z', host: 'LAB', window: '5m before alert',
  timeline: [{ id: 'frozen-event', timestamp: '2026-10-01T11:59:00Z', type: 'process.create', host: 'LAB', source: 'sysmon', process: { pid: 1, name: 'cmd.exe', command_line: `${id} evidence` }, enrichment: { parent_name: 'winword.exe' } }],
  summary: { events: 1, process_creates: 1, network_connects: 0, file_writes: 0, registry_sets: 0, process_accesses: 0, other: 0, distinct_users: 0, distinct_images: null },
})
const stats = {
  uptime_s: 100, events_total: 1, alerts_total: 1, events_per_min: 1, dropped: 0, ingest_rejected: 0,
  by_severity: { critical: 1 }, rules_count: 1, rules_types: ['process.create'], events_buffered: 1,
  webhook_sent: 0, webhook_failed: 0, webhook_dropped: 0, suppressions_active: 0,
  correlator_states: 0, correlator_sequences: 0, correlator_cap: 0, risk_hosts_tracked: 0, hot_hosts: [],
}
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  if (!engineUp) throw new Error('offline')
  const url = new URL(String(input), 'http://localhost')
  const pathname = url.pathname.replace('/api/engine', '')
  const forensic = pathname.match(/^\/api\/alerts\/([0-9a-f]{16})\/forensics$/)
  if (forensic) {
    const id = forensic[1]
    forensicReads.push(id)
    const mode = forensicMode
    if (mode === 'hold') await new Promise<void>((resolve) => { releaseForensic = resolve })
    return mode === 'error' ? new Response('', { status: 500 }) : Response.json(snapshot(id))
  }
  if (pathname === '/api/alerts/search') {
    historyRequests.push(url.search)
    if (historyMissing) return new Response('', { status: 404 })
    const cursor = url.searchParams.get('cursor') || ''
    const q = url.searchParams.get('q') || ''
    if (q === 'slow') await new Promise<void>((resolve) => { releaseSearch = resolve })
    const item = cursor === 'second-cursor' ? secondHistoricalAlert : historicalAlert
    const value = q === 'fast' ? { ...item, rule_name: 'Fast response' } : q === 'slow' ? { ...item, rule_name: 'Obsolete response' } : item
    return Response.json({ items: [value], source: historySource, has_more: cursor !== 'second-cursor', next_cursor: cursor === 'second-cursor' ? '' : 'second-cursor', page_cursor: cursor === 'second-cursor' ? 'second-cursor' : 'first-anchor', scanned: 1, scan_limited: false })
  }
  if (pathname === '/api/stats' && holdStats) {
    holdStats = false
    await new Promise<void>((resolve) => { releaseStats = resolve })
  }
  if (pathname === '/api/stats') return Response.json(stats)
  if (pathname === '/api/events') return Response.json(snapshotEvents)
  if (pathname === '/api/alerts') return Response.json([alert])
  if (pathname === '/api/rules') return Response.json([{ id: 'rule', name: ruleName, severity: 'critical', event_type: 'process.create', tags: [], conditions: [] }])
  if (pathname === '/api/suppressions') return Response.json({ entries: [] })
  if (pathname === '/api/sequences') return Response.json([])
  if (pathname === '/api/respond/state' && responseAvailable) return Response.json({ armed: true, signal: 'SIGKILL', operators_count: 1, protected_count: 1, audit_path: 'demo', audit_size: 0, audit_ceiling: 100 })
  if (pathname === '/api/respond/audit' && responseAvailable) return Response.json({ records: [], skipped: 0, truncated: false })
  void init
  return new Response('', { status: 404 })
}) as typeof fetch

let state: ReturnType<typeof useEngine>
let history: ReturnType<typeof useAlertHistory>
function Probe() { state = useEngine(); return null }
function HistoryProbe({ filters }: { filters: AlertSearchFilters }) {
  const engine = useEngine()
  history = useAlertHistory(true, filters, engine.status, engine.lifecycleUpdates)
  return null
}
// Initialize React's browser event support after jsdom globals exist.
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')
const { act } = require('react') as typeof import('react')
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false
const root = createRoot(document.getElementById('root')!)
const render = (node: React.ReactNode) => root.render(<React.StrictMode><V2Providers>{node}</V2Providers></React.StrictMode>)
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(fn: () => boolean, timeout = 7000) {
  const end = Date.now() + timeout
  while (!fn()) {
    if (Date.now() > end) throw new Error('DOM check timed out')
    await delay(20)
  }
}
const text = () => document.body.textContent ?? ''
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)
const setValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof dom.window.HTMLTextAreaElement ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}
// downloads are caught at the anchor: the blob and the file name, nothing saved
const downloads: Array<{ name: string; blob: Blob }> = []
const realCreate = URL.createObjectURL
const realRevoke = URL.revokeObjectURL
const realClick = dom.window.HTMLAnchorElement.prototype.click
let revocations = 0
function catchDownloads() {
  let last: Blob
  downloads.length = 0
  revocations = 0
  URL.createObjectURL = (blob: Blob) => { last = blob; return 'blob:fixture' }
  URL.revokeObjectURL = () => { revocations++ }
  dom.window.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, blob: last }) }
}
function releaseDownloads() {
  URL.createObjectURL = realCreate
  URL.revokeObjectURL = realRevoke
  dom.window.HTMLAnchorElement.prototype.click = realClick
}

async function main() {
  void act
  // ───────── the data providers under Inicio ─────────
  render(<><Probe /><HomeView /></>)
  await until(() => state?.status === 'live' && state.streamStatus === 'live')
  assert.ok(text().includes('Matriz MITRE ATT&CK'))
  assert.equal(state!.alerts.length, 1)
  const source = FakeSource.instances.at(-1)!
  source.emit('alert', { ...alert, status: undefined })
  await delay(30)
  assert.equal(state!.alerts.length, 1)
  assert.equal(state!.alerts[0].status, 'acknowledged')
  assert.equal(state!.stats!.alerts_total, 1)
  console.log('PASS: live data and the alert replay preserve counters and triage')

  ruleName = 'Reloaded rule'
  await until(() => state!.rules[0]?.name === ruleName)
  console.log('PASS: the polled rule catalogue follows a hot reload')

  await until(() => state!.respondState !== null)
  responseAvailable = false
  state!.refresh()
  await until(() => state!.respondState === null && !state!.refreshing)
  console.log('PASS: an optional 404 clears previously armed state')

  holdStats = true
  state!.refresh()
  await until(() => releaseStats !== null && state!.refreshing)
  const event = { ...snapshotEvents[0], id: 'during-sync', timestamp: new Date().toISOString() }
  source.emit('event', event)
  source.emit('alert', { ...alert, status: undefined })
  releaseStats!()
  await until(() => !state!.refreshing && state!.events.some((e) => e.id === 'during-sync'))
  assert.equal(state!.alerts[0].status, 'acknowledged')
  console.log('PASS: the REST snapshot keeps events and triage that arrive during an alert replay')

  holdStats = true
  releaseStats = null
  state!.refresh()
  await until(() => releaseStats !== null && state!.refreshing)
  source.emit('alert_lifecycle', { alert_id: alert.id, status: 'closed', note: 'reviewed', by: 'fixture', at: new Date().toISOString() })
  source.emit('alert', { ...alert, status: undefined })
  releaseStats!()
  await until(() => !state!.refreshing)
  assert.equal(state!.alerts[0].status, 'closed')
  assert.equal(state!.alerts[0].status_note, 'reviewed')
  console.log('PASS: lifecycle decisions received during a sync supersede the older snapshot')

  source.onerror?.()
  await until(() => state!.streamStatus === 'retrying')
  assert.equal(state!.status, 'live')
  console.log('PASS: a live-channel failure is reported while the API stays reachable')

  engineUp = false
  await until(() => state!.status === 'down')
  assert.equal(state!.events.length, 0)
  assert.equal(state!.alerts.length, 0)
  assert.equal(state!.rules.length, 0)
  assert.equal(state!.stats, null)
  await until(() => text().includes('Sin conexión con el motor'))
  console.log('PASS: an outage clears stale telemetry and Inicio says the engine is unreachable')

  engineUp = true
  stats.uptime_s = 1
  snapshotEvents = []
  state!.refresh()
  await until(() => state!.status === 'live' && !state!.refreshing)
  assert.equal(state!.events.length, 0)
  console.log('PASS: a manual recovery loads the restarted engine snapshot')

  // ───────── the stored alert history ─────────
  const all: AlertSearchFilters = { severity: 'all', state: 'all', q: '' }
  render(<><Probe /><HistoryProbe filters={all} /></>)
  await until(() => history?.items[0]?.rule_name === 'Historical evidence')
  history.next()
  await until(() => history.items[0]?.rule_name === 'Second page evidence')
  history.previous()
  await until(() => history.items[0]?.rule_name === 'Historical evidence')
  assert.equal(new URLSearchParams(historyRequests.at(-1)).get('cursor'), 'first-anchor')
  console.log('PASS: history pages go back with the pinned first-page cursor')

  render(<><Probe /><HistoryProbe filters={{ ...all, q: 'slow' }} /></>)
  await until(() => releaseSearch !== null)
  render(<><Probe /><HistoryProbe filters={{ ...all, q: 'fast' }} /></>)
  await until(() => history.items[0]?.rule_name === 'Fast response')
  releaseSearch!()
  await delay(80)
  assert.equal(history.items[0]?.rule_name, 'Fast response')
  console.log('PASS: an obsolete delayed search cannot overwrite a newer filter result')

  render(<><Probe /><HistoryProbe filters={all} /></>)
  await until(() => history.items[0]?.rule_name === 'Historical evidence')
  const at = new Date(Date.now() + 1000).toISOString()
  const live = FakeSource.instances.filter((s) => !s.closed).at(-1)!
  live.emit('alert_lifecycle', { alert_id: historicalAlert.id, status: 'closed', at })
  live.emit('alert_lifecycle', { alert_id: secondHistoricalAlert.id, status: 'closed', at })
  await until(() => history.items[0]?.status === 'closed')
  console.log('PASS: lifecycle frames update stored rows outside the live window')

  historySource = 'memory'
  history.refresh()
  await until(() => history.page?.source === 'memory')
  console.log('PASS: a memory-only history says so')

  historyMissing = true
  history.refresh()
  await until(() => history.error === 'unsupported')
  assert.equal(history.items.length, 0)
  console.log('PASS: an engine without paged search gets an actionable error and no stale rows')
  historyMissing = false

  // ───────── forensic evidence in Respuesta ─────────
  const records: never[] = []
  const respond = (a: typeof alert) => render(<AlertResponse alert={a as unknown as SfAlert} records={records} armed={false} now={Date.now()} onBack={() => {}} onActed={() => {}} />)
  respond(alert)
  await until(() => Boolean(button('Ver la evidencia')))
  assert.equal(forensicReads.length, 0, 'evidence must stay unread until asked for')
  forensicMode = 'error'
  button('Ver la evidencia')!.click()
  await until(() => text().includes('No se pudo leer la evidencia'))
  forensicMode = 'bundle'
  button('Ver la evidencia')!.click()
  await until(() => Boolean(button('Exportar JSON')))
  assert.equal(forensicReads.length, 2)
  console.log('PASS: forensic evidence is read on demand and a failed read can be retried')

  catchDownloads()
  try {
    button('Exportar JSON')!.click()
    button('Exportar JSONL')!.click()
    assert.equal(downloads.length, 2)
    const json = JSON.parse(await downloads[0].blob.text())
    const jsonl = (await downloads[1].blob.text()).trimEnd().split('\n').map((line) => JSON.parse(line))
    assert.equal(json.alert.enrich.parent_name, 'winword.exe')
    assert.equal(json.timeline[0].source, 'sysmon')
    assert.deepEqual({ ...jsonl[0].bundle, timeline: jsonl.slice(1).map((row: { event: unknown }) => row.event) }, json)
    assert.equal(downloads[0].name, `forensic-${alert.id}.json`)
    assert.equal(downloads[1].name, `forensic-${alert.id}.jsonl`)
    await delay(1100)
    assert.equal(revocations, 2)
  } finally {
    releaseDownloads()
  }
  console.log('PASS: the evidence exports hold the whole frozen bundle as JSON and JSONL')

  respond(historicalAlert)
  await until(() => Boolean(button('Ver la evidencia')) && !button('Exportar JSON'))
  console.log('PASS: another alert starts without the previous alert\'s evidence')

  respond(alert)
  await until(() => Boolean(button('Ver la evidencia')))
  forensicMode = 'hold'
  button('Ver la evidencia')!.click()
  await until(() => releaseForensic !== null)
  respond(historicalAlert)
  await until(() => Boolean(button('Ver la evidencia')))
  forensicMode = 'bundle'
  button('Ver la evidencia')!.click()
  await until(() => text().includes(`${historicalAlert.id} evidence`))
  releaseForensic!()
  await delay(60)
  assert.ok(!text().includes(`${alert.id} evidence`))
  console.log('PASS: a late answer for the previous alert cannot replace the current alert\'s evidence')

  // ───────── saved alert searches ─────────
  window.localStorage.clear()
  dom.window.localStorage.setItem(LANG_STORAGE_KEY, 'es')
  const notices: string[] = []
  const lens = { ...DEFAULT_LENS, sev: 'critical' as const, q: 'fresh typing' }
  render(<SavedSearches lens={lens} scope="history" onApply={() => {}} onNotice={(n) => notices.push(n)} />)
  await until(() => Boolean(button('Búsquedas guardadas')))
  button('Búsquedas guardadas')!.click()
  const nameInput = () => document.querySelector<HTMLInputElement>('input[aria-label="Nombre de la búsqueda"]')!
  await until(() => Boolean(nameInput()))
  setValue(nameInput(), 'Critical hunt')
  await until(() => !button('Guardar')!.disabled)
  button('Guardar')!.click()
  await until(() => notices.length === 1)
  const saved = JSON.parse(window.localStorage.getItem(ALERT_SEARCHES_KEY)!)
  assert.equal(saved[0].name, 'Critical hunt')
  assert.equal(saved[0].lens.q, 'fresh typing')
  assert.equal(saved[0].scope, 'history')
  console.log('PASS: a saved search keeps the current lens and scope')

  const outside = [{ id: 'c'.repeat(32), name: '<img src=x>', lens: { ...DEFAULT_LENS, sev: 'high' }, scope: 'live' }]
  window.localStorage.setItem(ALERT_SEARCHES_KEY, JSON.stringify(outside))
  window.dispatchEvent(new dom.window.StorageEvent('storage', { key: ALERT_SEARCHES_KEY }))
  await until(() => text().includes('<img src=x>'))
  assert.equal(document.querySelector('.v2-saved-menu img'), null)
  ;(document.querySelector('[aria-label="Borrar «<img src=x>»"]') as HTMLButtonElement).click()
  await until(() => JSON.parse(window.localStorage.getItem(ALERT_SEARCHES_KEY)!).length === 0)
  console.log('PASS: saved searches follow other tabs, render names as text and delete their own records')

  const realSet = dom.window.Storage.prototype.setItem
  dom.window.Storage.prototype.setItem = function () { throw new Error('fixture storage quota') }
  try {
    setValue(nameInput(), 'Storage failure')
    await until(() => !button('Guardar')!.disabled)
    button('Guardar')!.click()
    await until(() => text().includes('Este navegador no deja guardar las búsquedas'))
    assert.equal(notices.length, 1, 'a failed save must not report success')
    assert.ok(!text().includes('Storage failure'), 'a failed save must not show the search as saved')
  } finally { dom.window.Storage.prototype.setItem = realSet }
  console.log('PASS: a storage failure is visible and never reported as a save')

  const corrupted = '{invalid fixture'
  window.localStorage.setItem(ALERT_SEARCHES_KEY, corrupted)
  window.dispatchEvent(new dom.window.StorageEvent('storage', { key: ALERT_SEARCHES_KEY }))
  await until(() => text().includes('no se pueden leer'))
  setValue(nameInput(), 'Do not overwrite')
  await until(() => !button('Guardar')!.disabled)
  button('Guardar')!.click()
  await delay(30)
  assert.equal(window.localStorage.getItem(ALERT_SEARCHES_KEY), corrupted)
  console.log('PASS: an unreadable store is never silently overwritten')

  // ───────── the analyst write-up ─────────
  window.localStorage.clear()
  dom.window.localStorage.setItem(LANG_STORAGE_KEY, 'es')
  const reportAlert = { ...alert, status: 'new', source: 'suricata', attributes: { ids_action: 'allowed', ids_verdict: 'drop' }, network: { source_ip: '10.0.0.1', destination_port: 443 }, severity: 'high' } as unknown as SfAlert
  const writeUp = (a: SfAlert) => render(<WriteUp alerts={[a]} alertId={a.id!} onAlert={() => {}} print={false} onPrint={() => {}} />)
  writeUp(reportAlert)
  const findings = () => [...document.querySelectorAll<HTMLTextAreaElement>('form.v2-wu-form label')].find((l) => l.textContent?.startsWith('Hallazgos'))?.querySelector('textarea') ?? null
  await until(() => Boolean(findings()))
  setValue(findings()!, 'Human fixture findings')
  await delay(30)
  writeUp({ ...reportAlert, status: 'closed' })
  await delay(30)
  assert.equal(findings()!.value, 'Human fixture findings')
  console.log('PASS: lifecycle updates cannot reset an unsaved write-up')

  button('Guardar en este navegador')!.click()
  await until(() => text().includes('Guardado · revisión 1'))
  assert.equal(readReports(window.localStorage)[0].alert.status, 'new')
  assert.equal(readReports(window.localStorage)[0].alert.attributes!.ids_verdict, 'drop')
  console.log('PASS: the write-up saves the analyst\'s findings and the frozen evidence without touching triage')

  catchDownloads()
  try {
    button('Markdown')!.click()
    button('JSON')!.click()
    await until(() => downloads.length === 2)
    const result = JSON.parse(await downloads[1].blob.text())
    assert.equal(result.fields.findings, 'Human fixture findings')
    assert.equal(result.alert.source, 'suricata')
    assert.equal(downloads[1].name, `soc-${reportAlert.id}.json`)
  } finally { releaseDownloads() }
  console.log('PASS: the write-up downloads carry the current findings and the observed evidence')

  const stale = readReports(window.localStorage)[0]
  saveReport(window.localStorage, { ...stale, fields: { ...stale.fields, findings: 'Other tab' } }, stale.revision)
  setValue(findings()!, 'This tab')
  await delay(30)
  button('Guardar en este navegador')!.click()
  await until(() => Boolean(document.querySelector('form.v2-wu-form [role="alert"]')))
  assert.equal(readReports(window.localStorage)[0].fields.findings, 'Other tab')
  console.log('PASS: a stale tab cannot overwrite a newer revision of the write-up')

  window.localStorage.setItem(REPORT_KEY, '{corrupt report fixture')
  setValue(findings()!, 'After corruption')
  await delay(30)
  button('Guardar en este navegador')!.click()
  await delay(60)
  assert.equal(window.localStorage.getItem(REPORT_KEY), '{corrupt report fixture')
  assert.ok(document.querySelector('form.v2-wu-form [role="alert"]'))
  console.log('PASS: a corrupt write-up store is not silently replaced')

  root.unmount()
  assert.ok(FakeSource.instances.every((s) => s.closed))
  dom.window.close()
  console.log('PASS: unmount closes every live channel')
}
main().catch((error) => { console.error(error); root.unmount(); dom.window.close(); process.exitCode = 1 })
