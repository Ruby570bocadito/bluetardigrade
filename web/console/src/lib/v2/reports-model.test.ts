import { describe, expect, test } from 'bun:test'
import type { SocReport } from '@/lib/soc-report'
import {
  compareToday,
  deltaPct,
  exportHref,
  fillDays,
  filterLibrary,
  fleetRows,
  handlingTime,
  meanOrNull,
  ranking,
  reportsTabFromParam,
  severityShares,
  SMALL_SAMPLE,
  sourceOf,
  tacticBars,
  triageShares,
  unusualRules,
  v2ReportLink,
  v2WriteUpLink,
  pctText,
  previousFigures,
  scheduleParts,
  trend,
} from './reports-model'

const W7 = { preset: '7d', from: '2026-11-10T10:00:00Z', until: '2026-11-17T10:00:00Z' }

describe('where the numbers come from', () => {
  test('the evidence database covers the window; memory only when its oldest record is older; a cut scan never', () => {
    expect(sourceOf({ source: 'store', truncated: false, window: W7 })).toEqual({ from: 'store', complete: true })
    expect(sourceOf({ source: 'ring', truncated: false, oldest_record: '2026-11-09T00:00:00Z', window: W7 }).complete).toBe(true)
    expect(sourceOf({ source: 'ring', truncated: false, oldest_record: '2026-11-15T00:00:00Z', window: W7 })).toEqual({ from: 'ring', complete: false, oldest: '2026-11-15T00:00:00Z' })
    expect(sourceOf({ source: 'store', truncated: true, window: W7 }).complete).toBe(false)
  })

  test('an engine that states its coverage is believed: a 7-day report over a 72-hour store is not complete', () => {
    const cut = sourceOf({ source: 'store', truncated: false, window: W7, coverage: { source: 'store', complete: false, cause: 'data_starts_later', data_from: '2026-11-14T10:00:00Z', oldest_record: '2026-11-14T11:00:00Z' } })
    expect(cut).toEqual({ from: 'store', complete: false, dataFrom: '2026-11-14T10:00:00Z', oldest: '2026-11-14T11:00:00Z', empty: false })
    expect(sourceOf({ source: 'store', truncated: false, window: W7, coverage: { source: 'store', complete: false, cause: 'no_records' } }).empty).toBe(true)
    const whole = sourceOf({ source: 'store', truncated: false, window: W7, coverage: { source: 'store', complete: true, triage_complete: false, triage_cause: 'triage_capped' } })
    expect([whole.complete, whole.triage]).toEqual([true, 'capped'])
    expect(sourceOf({ source: 'ring', truncated: false, window: W7, coverage: { source: 'ring', complete: true, triage_complete: false, triage_cause: 'triage_memory_only' } }).triage).toBe('memory')
  })
})

describe('service levels and the previous period', () => {
  test('a compliance share reads in each language; nothing measured is a dash', () => {
    expect(pctText(93.33, 'es')).toBe('93,3 %')
    expect(pctText(93.33, 'en')).toBe('93.3%')
    expect(pctText(100, 'es')).toBe('100 %')
    expect(pctText(null)).toBe('—')
  })

  test('a trend says how a figure moved and whether that is better', () => {
    expect(trend(90, 80, true)).toEqual({ delta: 10, better: true })
    expect(trend(3, 5, false)).toEqual({ delta: -2, better: true })
    expect(trend(5, 3, false)).toEqual({ delta: 2, better: false })
    expect(trend(4, 4, true)).toEqual({ delta: 0, better: null })
    expect(trend(null, 4, true)).toBeNull()
    expect(trend(80.04, 80, true)).toEqual({ delta: 0, better: null })
  })

  test('the report schedule reads in parts', () => {
    expect(scheduleParts('daily@08:00')).toEqual({ every: 'daily', at: '08:00' })
    expect(scheduleParts('weekly@mon@07:30')).toEqual({ every: 'weekly', day: 'mon', at: '07:30' })
    expect(scheduleParts('off')).toEqual({ every: 'off' })
    expect(scheduleParts('hourly')).toEqual({ every: 'off' })
  })

  test('a comparison exists only when the engine could make it', () => {
    const window = { preset: '7d', from: '', until: '' }
    expect(previousFigures({ available: true, window, figures: { breached: 1 } })).toEqual({ breached: 1 })
    expect(previousFigures({ available: false, cause: 'data_starts_later', window })).toBeNull()
    expect(previousFigures(undefined)).toBeNull()
  })
})

describe('executive summary and SOC activity', () => {
  test('severity in fixed order with shares, triage states and tactics by the console slug', () => {
    expect(severityShares({ high: 33, critical: 17 })).toEqual([
      { key: 'critical', count: 17, share: 0.34 },
      { key: 'high', count: 33, share: 0.66 },
    ])
    expect(triageShares({ acknowledged: 20, new: 30 }).map((s) => [s.key, s.count])).toEqual([['new', 30], ['acknowledged', 20], ['closed', 0]])
    expect(tacticBars({ 'Credential Access': 8, 'Defense Evasion': 19, Impact: 0 })).toEqual([
      { slug: 'defense-evasion', name: 'Defense Evasion', count: 19 },
      { slug: 'credential-access', name: 'Credential Access', count: 8 },
    ])
  })

  test('every day of the window, the empty ones as zero; no mean over nothing; ranking', () => {
    const days = fillDays({ window: W7, days: [{ day: '2026-11-16', created: 0, acknowledged: 5, closed: 0 }, { day: '2026-11-17', created: 50, acknowledged: 20, closed: 0 }] }, 7)
    expect(days.length).toBe(8)
    expect(days[0]).toEqual({ day: '2026-11-10', created: 0, acknowledged: 0, closed: 0 })
    expect(days[7]).toMatchObject({ day: '2026-11-17', created: 50 })
    expect(meanOrNull(0, 0)).toBeNull()
    expect(meanOrNull(4196, 25)).toBe(4196)
    expect(ranking({ consola: 25, ana: 30, nadie: 0 })).toEqual([{ key: 'ana', count: 30 }, { key: 'consola', count: 25 }])
  })

  test('fleet: hosts with nothing in the window first, then by status', () => {
    const rows = fleetRows([
      { host: 'WS-014', status: 'online', first_seen: '', last_seen: '', events: 9, events_in_window: 4 },
      { host: 'SRV-FILE02', status: 'silent', first_seen: '', last_seen: '', events: 1, events_in_window: 0 },
      { host: 'LAB-WKS-01', status: 'idle', first_seen: '', last_seen: '', events: 3, events_in_window: 3 },
    ])
    expect(rows.map((r) => [r.host, r.quiet])).toEqual([['SRV-FILE02', true], ['LAB-WKS-01', false], ['WS-014', false]])
  })
})

describe('today against the week', () => {
  const exec = (alerts: number, critical: number, high: number, hosts: number, rules: [string, number][] = []) => ({
    alerts_total: alerts,
    by_severity: { critical, high },
    hosts_affected: hosts,
    top_rules: rules.map(([id, count]) => ({ rule_id: id, rule_name: id, count })),
  })
  const soc = (mtta: number, acked: number, mttc: number, closed: number) => ({
    mean_time_to_ack_seconds: mtta,
    mean_time_to_close_seconds: mttc,
    backlog: { new: 0, acknowledged: acked, closed },
    days: [{ day: '2026-11-17', created: 1, acknowledged: acked, closed }],
  })

  test('counts against their daily averages, times as they are, hosts without an average', () => {
    const rows = compareToday(exec(20, 4, 10, 5), exec(70, 7, 35, 9), exec(300, 30, 150, 12), soc(300, 10, 0, 0), soc(600, 50, 7200, 4), null)
    const by = Object.fromEntries(rows.map((r) => [r.key, r]))
    expect(by.alerts).toMatchObject({ today: 20, avg7: 10, avg30: 10, delta7: 100, delta30: 100 })
    expect(by.critical).toMatchObject({ today: 4, avg7: 1, delta7: 300 })
    expect(by.mtta).toMatchObject({ today: 300, avg7: 600, delta7: -50, avg30: null, delta30: null })
    expect(by.mttc).toMatchObject({ today: null, avg7: 7200, delta7: null })
    expect(by.hosts).toMatchObject({ today: 5, avg7: null, delta7: null })
    expect(deltaPct(3, 0)).toBeNull()
  })

  test('a rule is unusual today at twice its weekly daily average', () => {
    expect(unusualRules(exec(0, 0, 0, 0, [['ps', 6], ['vss', 3], ['rare', 4]]), exec(0, 0, 0, 0, [['ps', 7], ['vss', 21]])).map((r) => [r.rule_id, r.today, r.avg7])).toEqual([
      ['ps', 6, 1],
      ['rare', 4, 0],
    ])
  })
})

describe('exports, library and links', () => {
  test('the engine export links carry only the filters it reads', () => {
    expect(exportHref('alerts', { format: 'csv', since: '7d', severity: ['critical', 'high'], host: ' WS-014 ' })).toBe(
      '/api/engine/api/alerts/export?format=csv&since=168h&severity=critical%2Chigh&host=WS-014',
    )
    expect(exportHref('events', { format: 'jsonl', since: '', severity: ['critical'], host: '' })).toBe('/api/engine/api/events/export?format=jsonl')
  })

  test('write-ups filtered by decision and text, newest first', () => {
    const r = (id: string, decision: SocReport['fields']['decision'], title: string, updated: string) =>
      ({ alert_id: id, updated_at: updated, fields: { title, analyst: 'ana', decision, findings: '', actions: '', recommendations: '', references: '' }, alert: { rule_name: 'PowerShell', host: 'WS-014' } }) as unknown as SocReport
    const list = [r('a', 'false_positive', 'Copia nocturna', '2026-11-16T10:00:00.000Z'), r('b', 'confirmed_incident', 'Intrusión', '2026-11-17T10:00:00.000Z')]
    expect(filterLibrary(list, '', 'all').map((x) => x.alert_id)).toEqual(['b', 'a'])
    expect(filterLibrary(list, 'copia', 'all').map((x) => x.alert_id)).toEqual(['a'])
    expect(filterLibrary(list, '', 'confirmed_incident').map((x) => x.alert_id)).toEqual(['b'])
  })

  test('tabs and links', () => {
    expect(reportsTabFromParam('hoy')).toBe('hoy')
    expect(reportsTabFromParam('x')).toBe('catalogo')
    expect(v2ReportLink('ejecutivo', { ventana: '30d' })).toBe('/informes?vista=ejecutivo&ventana=30d')
    expect(v2WriteUpLink('a1b2')).toBe('/informes?vista=analista&alerta=a1b2')
  })
})

test('handling times: the median with its p90 and sample size, the mean only from older engines', () => {
  const timing = { samples: 5, mean_seconds: 7308, median_seconds: 180, p90_seconds: 36000 }
  expect(handlingTime(timing, 7308, 5)).toEqual({ seconds: 180, p90: 36000, samples: 5, small: true, median: true })
  expect(handlingTime({ ...timing, samples: SMALL_SAMPLE }, 7308, 0)?.small).toBe(false)
  // nothing acknowledged in the window: no figure at all
  expect(handlingTime({ samples: 0, mean_seconds: 0, median_seconds: 0, p90_seconds: 0 }, 0, 3)).toBeNull()
  // an engine without the distribution: the mean, marked as such
  expect(handlingTime(undefined, 600, 2)).toEqual({ seconds: 600, p90: null, samples: 2, small: true, median: false })
  expect(handlingTime(undefined, 600, 0)).toBeNull()
})
