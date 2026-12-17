'use client'

// v2 · Analítica: the charts of the classic console's panel, in the command
// center's look. Detección reads what was detected and where triage work
// piles up (ATT&CK coverage with its validation, the last hour by
// severity, the busiest rules, the lifecycle per tactic, the tactic mix
// and the triage flow); Actividad reads the hosts and the load (risk over
// time, hosts × tactic, the telemetry mix, the week × hour grid, sources
// and the fleet). Every chart has its table and its export, and nothing is
// drawn from data the engine did not send.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowClockwise } from '@phosphor-icons/react'
import { useEngine } from '@/components/providers/engine-provider'
import { useFleet } from '@/components/providers/fleet-provider'
import { useI18n } from '@/components/providers/i18n-provider'
import type { EngineStats, SfAlert } from '@/lib/console-types'
import { engineApiBase, readEngineJson } from '@/lib/engine-client'
import { buildDonut, isOtherSlice, type DonutModel } from '@/lib/donut'
import { buildTriageFlow } from '@/lib/triage-flow'
import { pushRiskSample, riskSeriesView, RISK_SLOT_MS, RISK_SLOTS, type RiskSample } from '@/lib/risk-history'
import { weekHourGrid, weekHourTableRows, WEEK_HOUR_DAYS } from '@/lib/alert-heatmap'
import { eventTypeMix, hostTacticMatrix, lifecycleTacticColumns, SEVERITIES, severityBuckets, severityCounts, topCounts, type LifecycleState, type TacticSlug } from '@/lib/soc-metrics'
import { fetchScenarioSurface, scenarioCountsByTactic, type ScenarioView } from '@/lib/simulation'
import { currentSearch, replaceOperatorState } from '@/lib/url-state'
import { setSearchParam } from '@/lib/v2/alerts-model'
import { attackMatrix, riskLevel } from '@/lib/v2/home-model'
import {
  alertTimestamps,
  analyticsTabFromParam,
  ANALYTICS_TABS,
  HEATMAP_ALERT_LIMIT,
  share,
  sourceEntries,
  tacticEntries,
  TIMELINE_BUCKET_MS,
  TIMELINE_WINDOW_MS,
  weekWindowPath,
  type AnalyticsTab,
} from '@/lib/v2/analytics-model'
import { Empty, SEV_COLOR } from '../home/parts'
import { AttackMatrix } from '../home/attack-matrix'
import { useNow } from '../use-now'
import { ChartPanel } from './chart-panel'
import { BarRows, Donut, HostTacticHeat, Lines, SERIES, SERIES_OTHER, StackedColumns, TriageFlow, WeekHourHeat, type LineSlot } from './charts'

const LIFECYCLE_COLORS: Record<LifecycleState, string> = { nuevas: SERIES[0], reconocidas: SERIES[3], cerradas: SERIES[1] }

function useLocale(): string {
  const { lang } = useI18n()
  return lang === 'en' ? 'en-GB' : 'es-ES'
}

function donutColors(model: DonutModel): Record<string, string> {
  const out: Record<string, string> = {}
  let named = 0
  for (const s of model.slices) out[s.key] = isOtherSlice(s) ? SERIES_OTHER : SERIES[named++ % SERIES.length]
  return out
}

function Unavailable() {
  const { dict } = useI18n()
  return <Empty title={dict.panel.unavailableTitle}>{dict.panel.unavailableHint}</Empty>
}

export function AnalyticsView() {
  const { dict } = useI18n()
  const t = dict.v2.analytics
  const { status, alerts, events, stats } = useEngine()
  const [tab, setTabState] = useState<AnalyticsTab>('deteccion')
  useEffect(() => {
    const read = () => setTabState(analyticsTabFromParam(new URLSearchParams(currentSearch()).get('vista')))
    read()
    window.addEventListener('popstate', read)
    return () => window.removeEventListener('popstate', read)
  }, [])
  const setTab = (next: AnalyticsTab) => {
    setTabState(next)
    replaceOperatorState((search) => setSearchParam(search, 'vista', next === 'deteccion' ? null : next))
  }
  const down = status === 'down'

  return (
    <div className="v2-analytics">
      <div className="v2-tabs" role="tablist" aria-label={t.tabsAria}>
        {ANALYTICS_TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={k === tab} onClick={() => setTab(k)}>
            {t.tabs[k]}
          </button>
        ))}
      </div>
      {down && <p className="v2-dim v2-small">{dict.panel.offlineHint}</p>}
      {tab === 'deteccion' ? (
        <>
          <CoveragePanel />
          <div className="v2-analytics-row">
            <TimelinePanel alerts={alerts} down={down} />
            <SeverityPanel alerts={alerts} down={down} />
          </div>
          <div className="v2-analytics-row">
            <LifecyclePanel alerts={alerts} down={down} />
            <TopRulesPanel alerts={alerts} down={down} />
          </div>
          <div className="v2-analytics-row">
            <TriageFlowPanel alerts={alerts} down={down} />
            <TacticDonutPanel alerts={alerts} down={down} />
          </div>
        </>
      ) : (
        <>
          <div className="v2-analytics-row">
            <RiskPanel stats={stats} down={down} />
            <MixPanel events={events.length} down={down} />
          </div>
          <HostTacticPanel alerts={alerts} down={down} />
          <WeekHeatPanel down={down} />
          <div className="v2-analytics-row v2-analytics-even">
            <SourceDonutPanel alerts={alerts} down={down} />
            <FleetDonutPanel />
          </div>
        </>
      )}
    </div>
  )
}

// ───────────── Detección ─────────────

function CoveragePanel() {
  const { rules, alerts, sequences } = useEngine()
  const matrix = useMemo(() => attackMatrix(rules, alerts), [rules, alerts])
  // the scenario library is read once; its tactics follow the loaded rules and chains
  const [scenarios, setScenarios] = useState<ScenarioView[] | null>(null)
  useEffect(() => {
    let alive = true
    void fetchScenarioSurface().then((s) => {
      if (alive) setScenarios(s.state === 'armed' ? s.library.scenarios : null)
    })
    return () => {
      alive = false
    }
  }, [])
  const validation = useMemo(() => (scenarios ? scenarioCountsByTactic(scenarios, rules, sequences) : null), [scenarios, rules, sequences])
  return <AttackMatrix matrix={matrix} validation={validation} id="v2-an-matrix" />
}

function TimelinePanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.timeline
  const locale = useLocale()
  const now = useNow(30_000)
  const buckets = useMemo(() => (now === null ? [] : severityBuckets(alerts, now, TIMELINE_WINDOW_MS, TIMELINE_BUCKET_MS)), [alerts, now])
  const inWindow = buckets.reduce((s, b) => s + b.total, 0)
  const clock = (ms: number) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
  return (
    <ChartPanel
      id="v2-an-timeline"
      className="v2-analytics-wide"
      title={p.title}
      subtitle={p.subtitle}
      legend={SEVERITIES.map((s) => ({ key: s, label: dict.panel.sevLabels[s], color: SEV_COLOR[s], value: buckets.reduce((n, b) => n + b.counts[s], 0) }))}
      table={{
        caption: p.tableCaption,
        columns: [p.colInterval, ...SEVERITIES.map((s) => dict.panel.sevLabels[s]), p.colTotal],
        rows: [...buckets].reverse().map((b) => [`${clock(b.start)}–${clock(b.end)}`, ...SEVERITIES.map((s) => b.counts[s]), b.total]),
      }}
      footer={p.footer(inWindow, alerts.length)}
    >
      {down ? (
        <Unavailable />
      ) : (
        <StackedColumns
          buckets={buckets.map((b) => ({ key: String(b.start), label: clock(b.end), detail: `${clock(b.start)} – ${clock(b.end)}`, values: b.counts }))}
          series={SEVERITIES.map((s) => ({ key: s, label: dict.panel.sevLabels[s], color: SEV_COLOR[s] }))}
          ariaLabel={p.aria(inWindow)}
        />
      )}
    </ChartPanel>
  )
}

function SeverityPanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.severity
  const counts = severityCounts(alerts)
  const total = alerts.length
  return (
    <ChartPanel
      id="v2-an-sev"
      title={p.title}
      subtitle={p.subtitle(total)}
      table={{ caption: p.tableCaption, columns: [p.colSeverity, p.colAlerts, p.colShare], rows: SEVERITIES.map((s) => [dict.panel.sevLabels[s], counts[s], share(counts[s], total)]) }}
    >
      {down ? (
        <Unavailable />
      ) : total === 0 ? (
        <Empty title={p.emptyTitle}>{p.emptyHint}</Empty>
      ) : (
        <BarRows
          rows={SEVERITIES.map((s) => ({
            key: s,
            label: dict.panel.sevLabels[s],
            value: counts[s],
            color: SEV_COLOR[s],
            hint: share(counts[s], total),
            href: counts[s] > 0 ? `/alertas?sev=${s}` : undefined,
            title: p.selectLabel(counts[s], dict.panel.sevLower[s]),
          }))}
        />
      )}
    </ChartPanel>
  )
}

function LifecyclePanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.lifecycleTactic
  const { columns, total } = useMemo(() => lifecycleTacticColumns(alerts), [alerts])
  const states: LifecycleState[] = ['nuevas', 'reconocidas', 'cerradas']
  const name = (key: string, fallback: string) => (key in dict.rules.tactics ? dict.rules.tactics[key as TacticSlug] : fallback)
  const short = (key: string, fallback: string) => (key in dict.rules.tacticsShort ? dict.rules.tacticsShort[key as TacticSlug] : fallback)
  const byState = (s: LifecycleState) => columns.reduce((n, c) => n + c.values[s], 0)
  return (
    <ChartPanel
      id="v2-an-life"
      className="v2-analytics-wide"
      title={p.title}
      subtitle={p.subtitle}
      legend={states.map((s) => ({ key: s, label: dict.panel.lifecycle[s], color: LIFECYCLE_COLORS[s], value: byState(s) }))}
      table={{
        caption: p.tableCaption,
        columns: [p.colTactic, dict.panel.lifecycle.nuevas, dict.panel.lifecycle.reconocidas, dict.panel.lifecycle.cerradas, dict.panel.timeline.colTotal],
        rows: columns.map((c) => [name(c.key, dict.panel.sinTactica), c.values.nuevas, c.values.reconocidas, c.values.cerradas, c.total]),
      }}
      footer={p.footer(byState('nuevas'))}
    >
      {down ? (
        <Unavailable />
      ) : total === 0 ? (
        <Empty title={p.emptyTitle}>{p.emptyHint}</Empty>
      ) : (
        <StackedColumns
          buckets={columns.map((c) => ({ key: c.key, label: short(c.key, dict.panel.sinTactica), detail: name(c.key, dict.panel.sinTactica), values: c.values }))}
          series={states.map((s) => ({ key: s, label: dict.panel.lifecycle[s], color: LIFECYCLE_COLORS[s] }))}
          ariaLabel={p.aria(total, columns.length)}
        />
      )}
    </ChartPanel>
  )
}

function TopRulesPanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.topRules
  const ranked = useMemo(() => topCounts(alerts, (a) => a.rule_name, 8), [alerts])
  return (
    <ChartPanel
      id="v2-an-rules"
      title={p.title}
      subtitle={p.subtitle(ranked.distinct)}
      table={{ caption: p.tableCaption, columns: [p.colRule, p.colAlerts], rows: ranked.top.map((r) => [r.key, r.count]) }}
      footer={ranked.rest > 0 ? p.footer(ranked.rest) : undefined}
    >
      {down ? (
        <Unavailable />
      ) : (
        <BarRows
          rows={ranked.top.map((r) => ({ key: r.key, label: r.key, title: p.selectLabel(r.count, r.key), value: r.count, href: `/alertas?q=${encodeURIComponent(r.key)}` }))}
          empty={<Empty title={p.emptyTitle}>{p.emptyHint}</Empty>}
        />
      )}
    </ChartPanel>
  )
}

function TriageFlowPanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.triageFlow
  // the flow's words in the console's language
  const model = useMemo(
    () =>
      buildTriageFlow(alerts, {
        labels: {
          state: dict.panel.lifecycle,
          tacticShort: (slug) => (slug in dict.rules.tacticsShort ? dict.rules.tacticsShort[slug as TacticSlug] : undefined),
          tacticFull: (slug) => (slug in dict.rules.tactics ? dict.rules.tactics[slug as TacticSlug] : undefined),
          noSource: dict.panel.sinFuente,
          noTactic: dict.panel.sinTactica,
          otherSources: dict.panel.otherSources,
          otherTactics: dict.panel.otherTactics,
        },
      }),
    [alerts, dict],
  )
  const stateColors: Record<string, string> = { nuevas: LIFECYCLE_COLORS.nuevas, reconocidas: LIFECYCLE_COLORS.reconocidas, cerradas: LIFECYCLE_COLORS.cerradas }
  const live = model.states.filter((s) => s.value > 0)
  return (
    <ChartPanel
      id="v2-an-flow"
      className="v2-analytics-wide"
      title={p.title}
      subtitle={p.subtitle}
      legend={(['nuevas', 'reconocidas', 'cerradas'] as const).map((s) => ({ key: s, label: dict.panel.lifecycle[s], color: LIFECYCLE_COLORS[s] }))}
      table={{ caption: p.tableCaption, columns: [p.colSource, p.colTactic, p.colState, p.colAlerts], rows: model.triples.map((x) => [x.source, x.tactic, x.state, x.value]) }}
      footer={
        <>
          {p.bufferA}
          {p.received(model.total)}
          {model.foldedSources ? p.foldSources(model.foldedSources) : ''}
          {model.foldedTactics ? p.foldTactics(model.foldedTactics) : ''}
          {p.bufferB} {p.statesNote}
        </>
      }
    >
      {down ? (
        <Unavailable />
      ) : model.total === 0 ? (
        <Empty title={p.emptyTitle}>{p.emptyHint}</Empty>
      ) : live.length < 2 ? (
        <Empty title={p.singleTitle(model.total, live[0]?.label ?? dict.panel.lifecycle.nuevas)}>{p.singleHint}</Empty>
      ) : (
        <TriageFlow model={model} stateColors={stateColors} unit={dict.panel.unitAlerts} ariaLabel={p.aria(model.total, model.sources.length, model.tactics.length, live.length)} />
      )}
    </ChartPanel>
  )
}

function DonutPanel({ id, title, subtitle, model, unit, tableCaption, kind, footer, empty, aria }: {
  id: string
  title: string
  subtitle: string
  model: DonutModel
  unit: string
  tableCaption: string
  kind: string
  footer?: string
  empty: { title: string; hint: string }
  aria: string
}) {
  const { dict } = useI18n()
  const colors = donutColors(model)
  return (
    <ChartPanel
      id={id}
      title={title}
      subtitle={subtitle}
      legend={model.slices.map((s) => ({ key: s.key, label: s.label, color: colors[s.key], value: s.value }))}
      table={{ caption: tableCaption, columns: [kind, dict.panel.severity.colAlerts, dict.panel.severity.colShare], rows: model.entries.map((e) => [e.label, e.value, share(e.value, model.total)]) }}
      footer={footer}
    >
      {model.total === 0 ? <Empty title={empty.title}>{empty.hint}</Empty> : <Donut slices={model.slices} colors={colors} total={model.total} unit={unit} ariaLabel={aria} />}
    </ChartPanel>
  )
}

function TacticDonutPanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.donutTactic
  const model = useMemo(() => {
    const entries = tacticEntries(alerts, dict.panel.sinTactica).map((e) => (e.key in dict.rules.tacticsShort ? { ...e, label: dict.rules.tacticsShort[e.key as TacticSlug] } : e))
    return buildDonut(entries)
  }, [alerts, dict])
  if (down) return <ChartPanel id="v2-an-tactic" title={p.title}><Unavailable /></ChartPanel>
  return (
    <DonutPanel
      id="v2-an-tactic"
      title={p.title}
      subtitle={p.subtitle(alerts.length)}
      model={model}
      unit={dict.panel.unitAlerts}
      tableCaption={p.tableCaption}
      kind={p.colKind}
      footer={model.fold ? p.footerFold(model.fold.count, model.fold.value) : undefined}
      empty={{ title: p.emptyTitle, hint: p.emptyHint }}
      aria={p.aria(model.total, model.entries.length)}
    />
  )
}

// ───────────── Actividad ─────────────

/**
 * The engine's hot-hosts list sampled on a fixed 10 s grid from the moment
 * this page opened. An outage records a gap instead of the last reading.
 */
function useRiskHistory(stats: EngineStats | null, down: boolean): RiskSample[] {
  const [history, setHistory] = useState<RiskSample[]>([])
  const last = useRef(0)
  useEffect(() => {
    if (!stats && !down) return
    const now = Date.now()
    if (last.current && now - last.current < RISK_SLOT_MS) return
    last.current = now
    const hot = stats && !down ? (stats.hot_hosts ?? []) : []
    setHistory((prev) => pushRiskSample(prev, hot, now))
  }, [stats, down])
  return history
}

function RiskPanel({ stats, down }: { stats: EngineStats | null; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.risk
  const locale = useLocale()
  const history = useRiskHistory(stats, down)
  const view = useMemo(() => riskSeriesView(history), [history])
  const series = view.series.map((s, i) => ({ key: s.host, label: s.host, color: SERIES[i % SERIES.length] }))
  const slots: LineSlot[] = useMemo(
    () => history.map((s) => ({ t: s.t, values: Object.fromEntries(view.series.map((h) => [h.host, s.ok ? (s.values[h.host] ?? null) : null])) })),
    [history, view.series],
  )
  const clock = (ms: number) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
  const rows = [...view.series, ...view.folded].map((h) => [h.host, h.last.toFixed(2), p.levels[riskLevel(h.last)], h.samples])
  return (
    <ChartPanel
      id="v2-an-risk"
      className="v2-analytics-wide"
      title={p.title}
      subtitle={p.subtitle(RISK_SLOT_MS / 1000, (RISK_SLOTS * RISK_SLOT_MS) / 60000)}
      legend={series.map((s) => ({ key: s.key, label: s.label, color: s.color, shape: 'line' as const }))}
      table={rows.length ? { caption: p.tableCaption, columns: [p.colHost, p.colLast, p.colLevel, p.colSamples], rows } : undefined}
      footer={(view.folded.length ? p.footerFolded(view.folded.length) : '') + p.footerPlain}
    >
      {down ? (
        <Unavailable />
      ) : view.series.length === 0 ? (
        <Empty title={p.emptyTitle}>{p.emptyHint}</Empty>
      ) : (
        <Lines series={series} slots={slots} formatT={clock} ariaLabel={p.aria(view.series.map((s) => s.host).join(', '), view.observed)} />
      )}
    </ChartPanel>
  )
}

function MixPanel({ events, down }: { events: number; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.mix
  const { events: list } = useEngine()
  const mix = useMemo(() => eventTypeMix(list, 6), [list])
  return (
    <ChartPanel
      id="v2-an-mix"
      title={p.title}
      subtitle={p.subtitle(events)}
      table={{ caption: p.tableCaption, columns: [p.colType, p.colEvents], rows: mix.top.map((r) => [r.key, r.count]) }}
      footer={mix.rest > 0 ? p.footer(mix.rest, mix.distinct - mix.top.length) : undefined}
    >
      {down ? (
        <Unavailable />
      ) : (
        <BarRows
          color={SERIES[1]}
          rows={mix.top.map((r) => ({ key: r.key, label: <span className="v2-mono">{r.key}</span>, value: r.count, href: `/investigar?q=${encodeURIComponent(`tipo:${r.key}`)}` }))}
          empty={<Empty title={p.emptyTitle}>{p.emptyHint}</Empty>}
        />
      )}
    </ChartPanel>
  )
}

function HostTacticPanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const t = dict.v2.analytics
  const matrix = useMemo(() => hostTacticMatrix(alerts, 12), [alerts])
  const tactics = matrix.tactics.map((tc) => ({ slug: tc.slug, short: dict.rules.tacticsShort[tc.slug] }))
  return (
    <ChartPanel
      id="v2-an-heat"
      title={dict.noc.coverage.hostsTitle}
      subtitle={t.heatSub}
      table={{
        caption: dict.charts.heat.caption,
        columns: [t.colHost, ...tactics.map((tc) => tc.short), dict.panel.timeline.colTotal],
        rows: matrix.hosts.map((h) => [h.host, ...matrix.tactics.map((tc) => matrix.cells[h.host]?.[tc.slug] ?? 0), h.total]),
      }}
    >
      {down ? (
        <Unavailable />
      ) : matrix.hosts.length === 0 ? (
        <Empty title={dict.noc.coverage.hostsEmpty} />
      ) : (
        <HostTacticHeat
          hosts={matrix.hosts.map((h) => h.host)}
          tactics={tactics}
          cells={matrix.cells}
          max={matrix.max}
          cellLabel={(host, tactic, n) => dict.v2.noc.heatCell(host, tactic, n)}
          ariaLabel={dict.charts.heat.caption}
        />
      )}
    </ChartPanel>
  )
}

type WeekFetch = { loading: boolean; error: boolean; alerts: { timestamp: string }[]; fetchedAt: number | null }

/** One bounded read for the whole week, apart from the live window; it refreshes every five minutes. */
function useWeekAlerts(down: boolean): WeekFetch & { reload: () => void } {
  const [state, setState] = useState<WeekFetch>({ loading: true, error: false, alerts: [], fetchedAt: null })
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((v) => v + 1), [])
  useEffect(() => {
    if (down) {
      setState({ loading: false, error: true, alerts: [], fetchedAt: null })
      return undefined
    }
    let gone = false
    const ctrl = new AbortController()
    setState((prev) => ({ ...prev, loading: true, error: false }))
    readEngineJson<unknown>(engineApiBase(), weekWindowPath(Date.now()), ctrl.signal)
      .then((raw) => {
        if (!gone) setState({ loading: false, error: false, alerts: alertTimestamps(raw), fetchedAt: Date.now() })
      })
      .catch(() => {
        if (!gone && !ctrl.signal.aborted) setState({ loading: false, error: true, alerts: [], fetchedAt: null })
      })
    const timer = window.setTimeout(() => setTick((v) => v + 1), 5 * 60 * 1000)
    return () => {
      gone = true
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [down, tick])
  return { ...state, reload }
}

function WeekHeatPanel({ down }: { down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.weekHeat
  const w = dict.charts.week
  const locale = useLocale()
  const week = useWeekAlerts(down)
  const grid = useMemo(() => weekHourGrid(week.alerts, { now: week.fetchedAt ?? Date.now(), days: WEEK_HOUR_DAYS }), [week.alerts, week.fetchedAt])
  const [zone, setZone] = useState('')
  useEffect(() => {
    try {
      setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || '')
    } catch {
      setZone('')
    }
  }, [])
  const truncated = week.alerts.length >= HEATMAP_ALERT_LIMIT
  return (
    <ChartPanel
      id="v2-an-week"
      title={p.title}
      subtitle={p.subtitle}
      actions={
        <button type="button" className="v2-btn" onClick={week.reload} disabled={week.loading} title={p.reload}>
          <ArrowClockwise aria-hidden="true" />
          {p.reload}
        </button>
      }
      table={
        week.fetchedAt && grid.total > 0
          ? { caption: p.tableCaption, columns: [p.colDay, '00-05', '06-11', '12-17', '18-23', dict.panel.timeline.colTotal], rows: weekHourTableRows(grid, w.daysLong, dict.panel.timeline.colTotal) }
          : undefined
      }
      footer={
        <>
          {p.footerWindow(WEEK_HOUR_DAYS, zone || '—')} · {grid.total}
          {p.totalSuffix}
          {truncated ? ` · ${p.footerTruncated(HEATMAP_ALERT_LIMIT)}` : ''}
          {grid.unreadable > 0 ? ` · ${p.footerUnreadable(grid.unreadable)}` : ''}
          {week.fetchedAt ? ` · ${p.footerFetched(new Date(week.fetchedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false }))}` : ''}
        </>
      }
    >
      {down || week.error ? (
        <Unavailable />
      ) : week.loading && !week.fetchedAt ? (
        <p className="v2-dim v2-small">{dict.v2.analytics.loading}</p>
      ) : grid.total === 0 ? (
        <Empty title={p.emptyTitle}>{p.emptyHint}</Empty>
      ) : (
        <WeekHourHeat
          grid={grid}
          days={w.daysShort}
          cellLabel={(day, hour, n) => `${day} ${String(hour).padStart(2, '0')}:00 · ${w.cellAlerts(n)}`}
          ariaLabel={w.caption}
        />
      )}
    </ChartPanel>
  )
}

function SourceDonutPanel({ alerts, down }: { alerts: SfAlert[]; down: boolean }) {
  const { dict } = useI18n()
  const p = dict.panel.donutSource
  const model = useMemo(() => buildDonut(sourceEntries(alerts, dict.panel.sinFuente)), [alerts, dict])
  if (down) return <ChartPanel id="v2-an-source" title={p.title}><Unavailable /></ChartPanel>
  return (
    <DonutPanel
      id="v2-an-source"
      title={p.title}
      subtitle={p.subtitle(alerts.length)}
      model={model}
      unit={dict.panel.unitAlerts}
      tableCaption={p.tableCaption}
      kind={p.colKind}
      footer={model.fold ? p.footerFold(model.fold.count, model.fold.value) : p.footerPlain}
      empty={{ title: p.emptyTitle, hint: p.emptyHint }}
      aria={p.aria(model.total, model.entries.length)}
    />
  )
}

function FleetDonutPanel() {
  const { dict } = useI18n()
  const p = dict.panel.donutFleet
  const { fleet, available, loaded } = useFleet()
  const model = useMemo(
    () =>
      fleet
        ? buildDonut([
            { key: 'online', label: p.online, value: fleet.online },
            { key: 'silent', label: p.silent, value: fleet.silent },
            { key: 'idle', label: p.idle, value: fleet.idle },
          ])
        : null,
    [fleet, p],
  )
  const colors: Record<string, string> = { online: 'var(--v2-ok)', silent: 'var(--v2-danger)', idle: SERIES_OTHER }
  return (
    <ChartPanel
      id="v2-an-fleet"
      title={p.title}
      subtitle={fleet ? p.subtitleHosts(fleet.hosts.length) : p.subtitleApi}
      legend={model ? model.slices.map((s) => ({ key: s.key, label: s.label, color: colors[s.key], value: s.value })) : undefined}
      table={model ? { caption: p.tableCaption, columns: [p.colState, p.colHosts, p.colShare], rows: model.entries.map((e) => [e.label, e.value, share(e.value, model.total)]) } : undefined}
      footer={p.footer}
    >
      {!loaded ? (
        <p className="v2-dim v2-small">{dict.v2.analytics.loading}</p>
      ) : !available || !model || model.total === 0 ? (
        <Empty title={p.emptyTitle}>{p.emptyHint}</Empty>
      ) : (
        <Donut slices={model.slices} colors={colors} total={model.total} unit={dict.panel.unitHosts} ariaLabel={p.aria(model.total)} />
      )}
    </ChartPanel>
  )
}
