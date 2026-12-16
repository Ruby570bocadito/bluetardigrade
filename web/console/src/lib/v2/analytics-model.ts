// Analítica: the charts of the classic console's panel, computed from the
// same live state as the rest of the command center. Pure helpers; the
// models of each chart (donut folding, triage flow, risk history, the
// week × hour grid) are the shared ones in lib/.
import type { SfAlert } from '@/lib/console-types'
import { ATTACK_TACTICS, alertTactic } from '@/lib/soc-metrics'
import type { DonutEntry } from '@/lib/donut'
import { weekStart, WEEK_HOUR_DAYS } from '@/lib/alert-heatmap'

export const ANALYTICS_TABS = ['deteccion', 'actividad'] as const
export type AnalyticsTab = (typeof ANALYTICS_TABS)[number]

export function analyticsTabFromParam(v: string | null): AnalyticsTab {
  return (ANALYTICS_TABS as readonly string[]).includes(v ?? '') ? (v as AnalyticsTab) : 'deteccion'
}

/** The page link, with its tab. */
export function v2AnalyticsLink(tab: AnalyticsTab = 'deteccion'): string {
  return tab === 'deteccion' ? '/analitica' : `/analitica?vista=${tab}`
}

/** The last hour in five-minute columns, as the classic timeline. */
export const TIMELINE_WINDOW_MS = 60 * 60 * 1000
export const TIMELINE_BUCKET_MS = 5 * 60 * 1000

export const NO_TACTIC_KEY = '__sin-tactica'
export const NO_SOURCE_KEY = '__sin-fuente'

/** Alerts per ATT&CK tactic (short label), with the untagged ones as their own slice. */
export function tacticEntries(alerts: readonly Pick<SfAlert, 'tags'>[], noTactic: string): DonutEntry[] {
  const counts = new Map<string, number>()
  for (const a of alerts) {
    const key = alertTactic(a) ?? NO_TACTIC_KEY
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts.entries()].map(([key, value]) => {
    const tactic = ATTACK_TACTICS.find((t) => t.slug === key)
    return { key, label: tactic ? tactic.short : noTactic, value }
  })
}

/** Alerts per declared source (the sensor or integration that sent the event). */
export function sourceEntries(alerts: readonly Pick<SfAlert, 'source'>[], noSource: string): DonutEntry[] {
  const counts = new Map<string, number>()
  for (const a of alerts) {
    const key = a.source?.trim() || NO_SOURCE_KEY
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts.entries()].map(([key, value]) => ({ key, label: key === NO_SOURCE_KEY ? noSource : key, value }))
}

/** "37 %", or "—" when there is nothing to share. */
export function share(value: number, total: number): string {
  return total > 0 ? `${Math.round((value / total) * 100)} %` : '—'
}

/** Alert search for a tactic or a technique: the queue matches it against the alert's ATT&CK tags. */
export function attackQueueLink(term: string): string {
  return `/alertas?q=${encodeURIComponent(term.toLowerCase())}`
}

/** The validation battery filtered to the scenarios that validate a tactic. */
export function tacticBatteryLink(slug: string): string {
  return `/deteccion?vista=validacion&sc=${encodeURIComponent(slug)}`
}

export const HEATMAP_ALERT_LIMIT = 1000

/**
 * The one bounded read of the week × hour heatmap: the alerts from the
 * local midnight that opens the window, so what leaves the engine is
 * what lands on the grid.
 */
export function weekWindowPath(now: number, days = WEEK_HOUR_DAYS, limit = HEATMAP_ALERT_LIMIT): string {
  const since = new Date(weekStart(now, days)).toISOString()
  return `/api/alerts?since=${encodeURIComponent(since)}&limit=${limit}`
}

/** Only the timestamps of the reply: anything without one is not an alert the grid can place. */
export function alertTimestamps(raw: unknown): { timestamp: string }[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is { timestamp: string } => !!item && typeof item === 'object' && typeof (item as { timestamp?: unknown }).timestamp === 'string')
    .map((item) => ({ timestamp: item.timestamp }))
}
