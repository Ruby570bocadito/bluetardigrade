// v2 · the saved searches of the classic console, carried over once per
// browser. The classic store keeps alert lenses and event searches of its
// feed: the alert lenses become saved searches of the v2 queue and the
// event searches saved queries of Investigar. The classic store is left as
// it is, a name already in use in the v2 keeps the v2 entry, a full list
// takes no more, and an entry that cannot be read back exactly is skipped.
import { alertStateFromParam, type AlertScope, type AlertStateFilter } from '@/lib/alert-search'
import { feedTypeFromParam, queryFromParam, sevFromParam, type SeverityFilter } from '@/lib/url-state'
import { formatQuery, MAX_SAVED_QUERIES, readSavedQueries, writeSavedQueries, type QueryToken, type SavedQuery } from './investigate-model'
import { ALERT_SEARCHES_KEY, MAX_ALERT_SEARCHES, parseAlertSearches, searchNameOf, type SavedAlertSearch } from './saved-alert-searches'

export const CLASSIC_SEARCHES_KEY = 'bluetardigrade.saved-searches.v1'
export const CARRYOVER_KEY = 'bluetardigrade.v2.classic-searches-carried.v1'
const MAX_CLASSIC_CHARS = 64 * 1024

export type ClassicSearch =
  | { kind: 'alerts'; id: string; name: string; sev: SeverityFilter; state: AlertStateFilter; scope: AlertScope; q: string }
  | { kind: 'events'; id: string; name: string; eventType: string; q: string }

/** The classic saved searches that can be read back exactly, entry by entry. */
export function parseClassicSearches(stored: string | null): ClassicSearch[] {
  if (!stored || stored.length > MAX_CLASSIC_CHARS) return []
  let data: unknown
  try {
    data = JSON.parse(stored)
  } catch {
    return []
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return []
  const { version, items } = data as { version?: unknown; items?: unknown }
  if (version !== 1 || !Array.isArray(items)) return []
  const out: ClassicSearch[] = []
  for (const raw of items.slice(0, MAX_ALERT_SEARCHES)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const e = raw as Record<string, unknown>
    const name = typeof e.name === 'string' ? searchNameOf(e.name) : null
    if (typeof e.id !== 'string' || !/^[a-f0-9]{32}$/.test(e.id) || !name) continue
    const l = e.lens as Record<string, unknown> | null
    if (!l || typeof l !== 'object' || typeof l.q !== 'string' || queryFromParam(l.q) !== l.q) continue
    if (l.kind === 'alerts') {
      if (typeof l.severity !== 'string' || sevFromParam(l.severity) !== l.severity) continue
      if (typeof l.state !== 'string' || alertStateFromParam(l.state) !== l.state) continue
      if (l.scope !== 'live' && l.scope !== 'history') continue
      out.push({ kind: 'alerts', id: e.id, name, sev: sevFromParam(l.severity), state: alertStateFromParam(l.state), scope: l.scope, q: l.q })
    } else if (l.kind === 'events') {
      if (typeof l.eventType !== 'string' || feedTypeFromParam(l.eventType) !== l.eventType) continue
      out.push({ kind: 'events', id: e.id, name, eventType: l.eventType, q: l.q })
    }
  }
  return out
}

/** A classic feed search as an Investigar query: its event type, and its text as one phrase (the feed matched it whole). */
export function classicEventQuery(eventType: string, q: string): string {
  const tokens: QueryToken[] = []
  if (eventType !== 'all') tokens.push({ field: 'type', value: eventType, negate: false })
  if (q.trim()) tokens.push({ field: null, value: q.trim(), negate: false })
  return formatQuery(tokens, 'es')
}

const sameName = (a: string, b: string) => a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase()

/** The v2 lists with the classic searches appended, and how many went in. */
export function mergeClassicSearches(
  classic: readonly ClassicSearch[],
  alerts: readonly SavedAlertSearch[],
  queries: readonly SavedQuery[],
): { alerts: SavedAlertSearch[]; queries: SavedQuery[]; added: number } {
  const nextAlerts = [...alerts]
  const nextQueries = [...queries]
  let added = 0
  for (const c of classic) {
    if (c.kind === 'alerts') {
      if (nextAlerts.length >= MAX_ALERT_SEARCHES || nextAlerts.some((s) => s.id === c.id || sameName(s.name, c.name))) continue
      nextAlerts.push({ id: c.id, name: c.name, lens: { sev: c.sev, state: c.state, assignee: 'all', q: c.q }, scope: c.scope })
    } else {
      const q = classicEventQuery(c.eventType, c.q)
      if (!q || nextQueries.length >= MAX_SAVED_QUERIES || nextQueries.some((s) => s.id === c.id || sameName(s.name, c.name))) continue
      nextQueries.push({ id: c.id, name: c.name, q })
    }
    added++
  }
  return { alerts: nextAlerts, queries: nextQueries, added }
}

/**
 * Carries the classic saved searches over the first time it runs in this
 * browser: how many went in, or null when it had already run or the
 * storage cannot be used (then nothing is marked, and it tries again).
 */
export function carryOverClassicSearches(storage: Pick<Storage, 'getItem' | 'setItem'>): number | null {
  try {
    if (storage.getItem(CARRYOVER_KEY)) return null
    const classic = parseClassicSearches(storage.getItem(CLASSIC_SEARCHES_KEY))
    let added = 0
    if (classic.length > 0) {
      const merged = mergeClassicSearches(classic, parseAlertSearches(storage.getItem(ALERT_SEARCHES_KEY)), readSavedQueries(storage))
      storage.setItem(ALERT_SEARCHES_KEY, JSON.stringify(merged.alerts))
      if (!writeSavedQueries(storage, merged.queries)) return null
      added = merged.added
    }
    storage.setItem(CARRYOVER_KEY, '1')
    return added
  } catch {
    return null
  }
}
