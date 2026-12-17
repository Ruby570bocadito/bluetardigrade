// The v2 alert queue (Alertas): which alerts a lens shows, the counts on
// its severity chips and the links to what the classic console still
// owns. Same search semantics as the classic queue (lib/alert-search,
// observationSearch), so a filtered link means the same in both.
import type { Severity, SfAlert, SfAlertLifecycle, SfAlertStatus } from '@/lib/console-types'
import { alertKey } from '@/lib/engine-client'
import { alertSearchPath, applyAlertLifecycle, matchesAlertState, matchesAssignee, type AlertStateFilter, type AssigneeLens } from '@/lib/alert-search'
import { observationSearch } from '@/lib/source-observation'
import { alertTactic, type TacticSlug } from '@/lib/soc-metrics'
import type { SeverityFilter } from '@/lib/url-state'
import { csvCell } from '@/lib/chart-export'

export type QueueLens = { sev: SeverityFilter; state: AlertStateFilter; assignee: AssigneeLens; q: string }

export const DEFAULT_LENS: QueueLens = { sev: 'all', state: 'all', assignee: 'all', q: '' }

/** Anything an analyst remembers about an alert, lowercased (the classic queue's haystack). */
export function alertHaystack(a: SfAlert): string {
  return [
    a.rule_name, a.rule_id, a.summary, a.host, a.user ?? '', a.event_type, a.source ?? '', a.status_note ?? '',
    a.assignee ?? '', ...(a.tags ?? []), ...a.matched_on, ...observationSearch(a.attributes, a.network),
  ].join(' ').toLowerCase()
}

export function matchesQuery(a: SfAlert, q: string): boolean {
  const needle = q.trim().toLowerCase()
  return needle === '' || alertHaystack(a).includes(needle)
}

function byNewest(a: SfAlert, b: SfAlert): number {
  return (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0)
}

/** The alerts a lens shows, newest first. */
export function queueAlerts(alerts: readonly SfAlert[], lens: QueueLens, me: string): SfAlert[] {
  return alerts
    .filter((a) =>
      matchesAlertState(a, lens.state) &&
      matchesAssignee(a, lens.assignee, me) &&
      (lens.sev === 'all' || a.severity === lens.sev) &&
      matchesQuery(a, lens.q))
    .sort(byNewest)
}

/** What each severity chip counts: the lens without its own severity filter. */
export function severityChips(alerts: readonly SfAlert[], lens: QueueLens, me: string): Record<Severity, number> & { all: number } {
  const out = { all: 0, critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  for (const a of queueAlerts(alerts, { ...lens, sev: 'all' }, me)) {
    out.all++
    if (a.severity in out) out[a.severity]++
  }
  return out
}

export function isFiltering(lens: QueueLens): boolean {
  return lens.sev !== 'all' || lens.state !== 'all' || lens.assignee !== 'all' || lens.q.trim() !== ''
}

export function statusOf(a: Pick<SfAlert, 'status'>): SfAlertStatus {
  return a.status ?? 'new'
}

/** ATT&CK technique ids named by an alert's tags (attack.t1003.001 -> T1003.001), in order. */
export function techniqueIds(tags: readonly string[] | undefined): string[] {
  const out: string[] = []
  for (const tag of tags ?? []) {
    const m = /^attack\.(t\d{4}(?:\.\d{3})?)$/i.exec(tag.trim())
    if (m && !out.includes(m[1].toUpperCase())) out.push(m[1].toUpperCase())
  }
  return out
}

/** Where an alert sits next to its host's events: the triggering event's own time when the engine sent it (the same clock as the events), else the detection. */
export function alertMoment(a: Pick<SfAlert, 'timestamp' | 'event_time'>): string {
  return a.event_time && Number.isFinite(Date.parse(a.event_time)) ? a.event_time : a.timestamp
}

/** Milliseconds from the triggering event to its detection (negative: the host clock runs ahead of the engine), or null when unknown. */
export function eventLag(a: Pick<SfAlert, 'timestamp' | 'event_time'>): number | null {
  if (!a.event_time) return null
  const happened = Date.parse(a.event_time)
  const detected = Date.parse(a.timestamp)
  return Number.isFinite(happened) && Number.isFinite(detected) ? detected - happened : null
}

/** The tags an alert carries besides its ATT&CK ones. */
export function otherTags(tags: readonly string[] | undefined): string[] {
  return (tags ?? []).filter((t) => !t.toLowerCase().startsWith('attack.'))
}

export function alertTacticOf(a: Pick<SfAlert, 'tags'>): TacticSlug | null {
  return alertTactic(a)
}

/** The v2 queue with one alert open (Inicio links here). */
export function v2AlertLink(key: string): string {
  return `/alertas?alert=${encodeURIComponent(key)}`
}

/**
 * The engine search that finds one linked alert by its id (the search text
 * matches alert ids), or null for a key that is not an engine id (an old
 * composite key from before ids existed), which no lookup can find.
 */
export function linkedAlertQuery(key: string): string | null {
  return /^[0-9a-f]{8,64}$/i.test(key) ? alertSearchPath({ severity: 'all', state: 'all', q: key }) : null
}

export type SuppressionPair = { rule_id: string; rule_name: string; host: string }

/** One suppression per rule and host among the alerts, or per rule (host '') when it applies to every host. */
export function suppressionPairs(alerts: readonly Pick<SfAlert, 'rule_id' | 'rule_name' | 'host'>[], allHosts: boolean): SuppressionPair[] {
  const seen = new Map<string, SuppressionPair>()
  for (const a of alerts) {
    const host = allHosts ? '' : a.host
    const key = `${a.rule_id}|${host.toLowerCase()}`
    if (!seen.has(key)) seen.set(key, { rule_id: a.rule_id, rule_name: a.rule_name, host })
  }
  return [...seen.values()]
}

/** An alert with the triage decisions the stream delivered since it was read. */
export function withLifecycle(alert: SfAlert, entries: readonly SfAlertLifecycle[]): SfAlert {
  return entries.reduce((a, e) => (e.alert_id === a.id ? applyAlertLifecycle(a, e) : a), alert)
}

// ---- export of a selection ---------------------------------------------------

const EXPORT_COLUMNS = ['id', 'timestamp', 'severity', 'rule_id', 'rule_name', 'host', 'user', 'event_type', 'status', 'summary'] as const

/** The alerts as CSV, with the classic export's columns; every cell is guarded against spreadsheet formulas. */
export function alertsCsv(alerts: readonly SfAlert[]): string {
  const rows = alerts.map((a) => EXPORT_COLUMNS.map((c) => csvCell(c === 'status' ? statusOf(a) : a[c])).join(','))
  return [EXPORT_COLUMNS.join(','), ...rows].join('\n') + '\n'
}

/** The alerts as JSON Lines: one alert per line, as the engine sent it. */
export function alertsJsonl(alerts: readonly SfAlert[]): string {
  return alerts.map((a) => JSON.stringify(a)).join('\n') + '\n'
}

/** The stamp in an export's file name: 2026-12-13-14-05-09 (UTC). */
export function exportStamp(at: Date): string {
  return at.toISOString().slice(0, 19).replace(/[:T]/g, '-')
}

// ---- views of the queue ------------------------------------------------------

/** How the queue is shown: the list with the open alert, the board by state, or one alert at a time. */
export type QueueView = 'lista' | 'tablero' | 'foco'

export function queueViewFromParam(raw: string | null): QueueView {
  return raw === 'tablero' || raw === 'foco' ? raw : 'lista'
}

/** How the list folds its rows: not at all, repeats together, or by host (agrupar=repetidas|equipo). */
export type QueueGrouping = 'ninguno' | 'repetidas' | 'equipo'

export const QUEUE_GROUPINGS: readonly QueueGrouping[] = ['ninguno', 'repetidas', 'equipo']

export function queueGroupingFromParam(raw: string | null): QueueGrouping {
  return raw === 'repetidas' || raw === 'equipo' ? raw : 'ninguno'
}

/** The longest quiet gap that still keeps two repeats in one group. */
export const REPEAT_GAP_MS = 60 * 60_000

export type RepeatGroup = {
  /** Stable while the group grows: what repeats, and the group's oldest alert. */
  key: string
  /** The group's alerts in the queue's order (newest first). */
  alerts: SfAlert[]
  first: string
  last: string
  worst: Severity
  /** Alerts not closed yet. */
  open: number
}

/** What makes two alerts repeats of each other: the same rule on the same host, for the same ATT&CK techniques. */
export function repeatSignature(a: Pick<SfAlert, 'rule_id' | 'host' | 'tags'>): string {
  return [a.rule_id, a.host.toLowerCase(), techniqueIds(a.tags).join(',')].join('\x1f')
}

/**
 * Repeated alerts folded together: the same rule, host and techniques, each
 * no more than `gapMs` from the next one, so a burst is one group and the
 * same alert after a long quiet starts another. Groups keep the queue's
 * order (by their newest alert); a lone alert is a group of one. An alert
 * without a readable time never joins a group.
 */
export function groupRepeats(alerts: readonly SfAlert[], gapMs = REPEAT_GAP_MS): RepeatGroup[] {
  type Open = { group: RepeatGroup; oldest: number; newest: number }
  const groups: RepeatGroup[] = []
  const current = new Map<string, Open>()
  for (const a of alerts) {
    const at = Date.parse(a.timestamp)
    const signature = repeatSignature(a)
    const open = Number.isFinite(at) ? current.get(signature) : undefined
    if (open && at >= open.oldest - gapMs && at <= open.newest + gapMs) {
      const g = open.group
      g.alerts.push(a)
      if (at < open.oldest) {
        open.oldest = at
        g.first = a.timestamp
      }
      if (at > open.newest) {
        open.newest = at
        g.last = a.timestamp
      }
      if (RANK[a.severity] > RANK[g.worst]) g.worst = a.severity
      if (statusOf(a) !== 'closed') g.open++
      continue
    }
    const group: RepeatGroup = { key: '', alerts: [a], first: a.timestamp, last: a.timestamp, worst: a.severity, open: statusOf(a) === 'closed' ? 0 : 1 }
    groups.push(group)
    if (Number.isFinite(at)) current.set(signature, { group, oldest: at, newest: at })
  }
  for (const g of groups) {
    const oldest = g.alerts.reduce((o, a) => ((Date.parse(a.timestamp) || 0) < (Date.parse(o.timestamp) || 0) ? a : o), g.alerts[0])
    g.key = `${repeatSignature(g.alerts[0])}\x1e${alertKey(oldest)}`
  }
  return groups
}

/** A query string with one key set (or removed with null), keeping the rest. */
export function setSearchParam(search: string, key: string, value: string | null): string {
  const params = new URLSearchParams(search)
  if (value === null) params.delete(key)
  else params.set(key, value)
  const out = params.toString()
  return out ? `?${out}` : ''
}

export type TimelineDot = { key: string; x: number; severity: Severity; rule: string; host: string; at: string }

/** Where each alert of the last `windowMs` sits on the timeline (0 = window start, 1 = now), and how many came before. */
export function timelineDots(alerts: readonly SfAlert[], now: number, windowMs = 60 * 60_000): { dots: TimelineDot[]; older: number } {
  const start = now - windowMs
  const dots: TimelineDot[] = []
  let older = 0
  for (const a of alerts) {
    const t = Date.parse(a.timestamp)
    if (!Number.isFinite(t)) continue
    if (t < start) {
      older++
      continue
    }
    dots.push({ key: alertKey(a), x: Math.min(1, (t - start) / windowMs), severity: a.severity, rule: a.rule_name, host: a.host, at: a.timestamp })
  }
  return { dots, older }
}

const RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 }

export type HostGroup = { host: string; alerts: SfAlert[]; counts: Record<Severity, number>; worst: Severity }

/** The queue grouped by host: the worst host first (severity, then how many), each keeping the queue's order. */
export function groupByHost(alerts: readonly SfAlert[]): HostGroup[] {
  const groups = new Map<string, HostGroup>()
  for (const a of alerts) {
    let g = groups.get(a.host)
    if (!g) groups.set(a.host, (g = { host: a.host, alerts: [], counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, worst: a.severity }))
    g.alerts.push(a)
    g.counts[a.severity]++
    if (RANK[a.severity] > RANK[g.worst]) g.worst = a.severity
  }
  return [...groups.values()].sort((x, y) => RANK[y.worst] - RANK[x.worst] || y.alerts.length - x.alerts.length || x.host.localeCompare(y.host))
}

/** The board: one column per triage state, each keeping the queue's order. */
export function boardColumns(alerts: readonly SfAlert[]): Record<SfAlertStatus, SfAlert[]> {
  const out: Record<SfAlertStatus, SfAlert[]> = { new: [], acknowledged: [], closed: [] }
  for (const a of alerts) out[statusOf(a)].push(a)
  return out
}

export type BulkChange = { id: string; key: string; from: SfAlertStatus }

/** What a bulk move to `to` would change: alerts the engine can address (with an id) not already there. */
export function bulkChanges(alerts: readonly SfAlert[], to: SfAlertStatus): BulkChange[] {
  return alerts.filter((a) => a.id && statusOf(a) !== to).map((a) => ({ id: a.id!, key: alertKey(a), from: statusOf(a) }))
}

/** Where focus mode starts: the open alert, else the first one still new, else the first. */
export function focusStart(alerts: readonly SfAlert[], key: string | null): number {
  if (alerts.length === 0) return -1
  const open = key === null ? -1 : alerts.findIndex((a) => alertKey(a) === key)
  if (open >= 0) return open
  const fresh = alerts.findIndex((a) => statusOf(a) === 'new')
  return fresh >= 0 ? fresh : 0
}
