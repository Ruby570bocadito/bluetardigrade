// What the NOC wall shows, computed from the same live state as the rest
// of the command center. Pure functions: the slides only draw what these
// return, and nothing here invents a figure when the engine has none.
import type { SfAlert, SfEvent, Severity } from '@/lib/console-types'
import { openAlerts } from './home-model'

/** The three screens of the rotation, in order. */
export const NOC_SLIDES = ['situacion', 'grafo', 'cobertura'] as const
export type NocSlide = (typeof NOC_SLIDES)[number]

/** Time each screen stays up while the rotation runs. */
export const NOC_SLIDE_MS = 20_000

/** The screen `delta` steps away, wrapping at both ends. */
export function stepSlide(index: number, delta: number, count: number = NOC_SLIDES.length): number {
  if (count <= 0) return 0
  return (((index + delta) % count) + count) % count
}

export type NocKeyAction = 'next' | 'prev' | 'pause' | 'exit' | 'fullscreen' | 'goto'

/**
 * What a key does on the wall: arrows switch screens, Space pauses, Escape
 * leaves, F toggles full screen and 1-3 jump to a screen. Keys typed into
 * a field, or with Ctrl, Cmd or Alt held, are not the wall's.
 */
export function nocKey(
  e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean },
  typing = false,
): { action: NocKeyAction; slide?: number } | null {
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return null
  switch (e.key) {
    case 'ArrowRight':
      return { action: 'next' }
    case 'ArrowLeft':
      return { action: 'prev' }
    case ' ':
      return { action: 'pause' }
    case 'Escape':
      return { action: 'exit' }
    case 'f':
    case 'F':
      return { action: 'fullscreen' }
  }
  const n = Number(e.key)
  if (Number.isInteger(n) && n >= 1 && n <= NOC_SLIDES.length) return { action: 'goto', slide: n - 1 }
  return null
}

export type CriticalTally = { open: number; unreviewed: number; acknowledged: number }

/** Critical alerts still on the queue, split by whether anyone has looked at them. */
export function criticalTally(alerts: readonly Pick<SfAlert, 'severity' | 'status'>[]): CriticalTally {
  let unreviewed = 0
  let acknowledged = 0
  for (const a of alerts) {
    if (a.severity !== 'critical' || a.status === 'closed') continue
    if (a.status === 'acknowledged') acknowledged++
    else unreviewed++
  }
  return { open: unreviewed + acknowledged, unreviewed, acknowledged }
}

/** The latest open critical alerts, newest first. */
export function latestCritical(alerts: readonly SfAlert[], limit: number): SfAlert[] {
  return openAlerts(alerts)
    .filter((a) => a.severity === 'critical')
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, limit)
}

export type ActivityMark = { minute: number; severity: Severity }
export type NocActivity = {
  /** events per minute, oldest first; the last slot is the current minute */
  events: number[]
  /** one mark per alert, at the minute it fired */
  marks: ActivityMark[]
  /** minutes the console actually holds data for (its buffer can be shorter than the window) */
  covered: number
}

/**
 * Events and alerts of the last `minutes` minutes, bucketed per minute. The
 * console only holds a bounded buffer, so `covered` says how far back the
 * data really reaches instead of drawing an empty past as a quiet one.
 */
export function activityByMinute(
  events: readonly Pick<SfEvent, 'timestamp'>[],
  alerts: readonly Pick<SfAlert, 'timestamp' | 'severity'>[],
  now: number,
  minutes = 60,
): NocActivity {
  const counts = new Array<number>(minutes).fill(0)
  const start = now - minutes * 60_000
  const slot = (ts: string): number | null => {
    const t = Date.parse(ts)
    if (!Number.isFinite(t) || t <= start || t > now) return null
    return Math.min(minutes - 1, Math.floor((t - start) / 60_000))
  }
  let oldest = Infinity
  for (const e of events) {
    const i = slot(e.timestamp)
    if (i === null) continue
    counts[i]++
    oldest = Math.min(oldest, i)
  }
  const marks: ActivityMark[] = []
  for (const a of alerts) {
    const i = slot(a.timestamp)
    if (i === null) continue
    marks.push({ minute: i, severity: a.severity })
    oldest = Math.min(oldest, i)
  }
  return { events: counts, marks, covered: Number.isFinite(oldest) ? minutes - oldest : 0 }
}

/** Public destinations hosts connected to, by name when known, busiest first. */
export function networkDestinations(events: readonly SfEvent[], limit: number): { key: string; count: number }[] {
  const tally = new Map<string, number>()
  for (const e of events) {
    if (e.type !== 'network.connect') continue
    const key = e.network?.domain || e.network?.destination_ip
    if (!key) continue
    tally.set(key, (tally.get(key) ?? 0) + 1)
  }
  return [...tally.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit)
}
