'use client'

// v2 · Modo NOC: a full-screen, read-only rotation for a wall monitor.
// Three screens (situation, investigation graph, coverage and hosts) take
// turns every 20 s; the arrows switch, Space pauses, 1-3 jump, F goes full
// screen and Escape goes back to Inicio. Everything reads the same live
// engine state as the command center, and a screen without data says so.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowsIn, ArrowsOut, CaretLeft, CaretRight, Pause, Play, X } from '@phosphor-icons/react'
import { useEngine } from '@/components/providers/engine-provider'
import { useI18n } from '@/components/providers/i18n-provider'
import type { EngineStats, SfAlert, Severity } from '@/lib/console-types'
import { attackMatrix, chartCeiling, openAlerts, severityTally } from '@/lib/v2/home-model'
import { clockParts } from '@/lib/v2/shell-model'
import { isTypingTarget } from '@/lib/v2/palette-model'
import { activityByMinute, criticalTally, latestCritical, networkDestinations, NOC_SLIDE_MS, NOC_SLIDES, nocKey, stepSlide } from '@/lib/v2/noc-model'
import { SEVERITIES, hostTacticMatrix } from '@/lib/soc-metrics'
import { buildEntityGraph, layoutGraph, type EntityGraph, type GraphNode, type Point } from '@/lib/entity-graph'
import { TardigradeMark } from '../logo'
import { useNow } from '../use-now'
import { Empty, Panel, SEV_COLOR } from '../home/parts'
import { AttackMatrix } from '../home/attack-matrix'
import { HostHealth } from '../home/host-health'

function useLocale(): string {
  const { lang } = useI18n()
  return lang === 'en' ? 'en-GB' : 'es-ES'
}

export function NocView() {
  const { status, stats } = useEngine()
  const { dict } = useI18n()
  const t = dict.v2.noc
  const [slide, setSlide] = useState(0)
  const [paused, setPaused] = useState(false)
  // bumps on every manual switch, so the 20 s period starts again
  const [cycle, setCycle] = useState(0)
  const [full, setFull] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  const go = useCallback((next: number) => {
    setSlide(next)
    setCycle((c) => c + 1)
  }, [])
  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void root.current?.requestFullscreen?.().catch(() => {})
  }, [])

  useEffect(() => {
    document.title = t.pageTitle
  }, [t])

  useEffect(() => {
    if (paused) return
    const timer = window.setTimeout(() => setSlide((s) => stepSlide(s, 1)), NOC_SLIDE_MS)
    return () => window.clearTimeout(timer)
  }, [paused, slide, cycle])

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Space on a focused button presses it; the wall leaves it alone
      if (e.key === ' ' && e.target instanceof HTMLButtonElement) return
      const hit = nocKey(e, isTypingTarget(e.target))
      if (!hit) return
      e.preventDefault()
      if (hit.action === 'next') go(stepSlide(slide, 1))
      else if (hit.action === 'prev') go(stepSlide(slide, -1))
      else if (hit.action === 'goto' && hit.slide !== undefined) go(hit.slide)
      else if (hit.action === 'pause') setPaused((p) => !p)
      else if (hit.action === 'fullscreen') toggleFull()
      else if (hit.action === 'exit') window.location.assign('/')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, slide, toggleFull])

  const key = NOC_SLIDES[slide]
  const ready = status !== 'down' && stats !== null

  return (
    <div ref={root} className="v2 v2-noc">
      <header className="v2-noc-bar">
        <a className="v2-noc-brand" href="/" aria-label={dict.v2.brandAria}>
          <TardigradeMark size={28} />
          <span>
            bluetardigrade <span className="v2-noc-dim">· NOC</span>
          </span>
        </a>
        <span className="v2-noc-current" aria-live="polite">
          {dict.noc.slides[key]}
        </span>
        <div className="v2-noc-dots" role="tablist" aria-label={dict.noc.screens}>
          {NOC_SLIDES.map((s, i) => (
            <button key={s} type="button" role="tab" aria-selected={i === slide} onClick={() => go(i)} title={dict.noc.slides[s]}>
              {i + 1}/{NOC_SLIDES.length}
            </button>
          ))}
        </div>
        <div className="v2-noc-tools">
          <LiveDot status={status} />
          <NocClock />
          <button type="button" className="v2-btn v2-noc-icon" onClick={() => go(stepSlide(slide, -1))} aria-label={dict.noc.prev} title={dict.noc.prev}>
            <CaretLeft size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="v2-btn v2-noc-icon"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? dict.noc.resume : dict.noc.pause}
            aria-pressed={paused}
            title={paused ? dict.noc.resume : dict.noc.pause}
          >
            {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
          </button>
          <button type="button" className="v2-btn v2-noc-icon" onClick={() => go(stepSlide(slide, 1))} aria-label={dict.noc.next} title={dict.noc.next}>
            <CaretRight size={16} aria-hidden="true" />
          </button>
          <button type="button" className="v2-btn v2-noc-icon" onClick={toggleFull} aria-pressed={full} aria-label={full ? t.leaveFullscreen : t.fullscreen} title={full ? t.leaveFullscreen : t.fullscreen}>
            {full ? <ArrowsIn size={16} aria-hidden="true" /> : <ArrowsOut size={16} aria-hidden="true" />}
          </button>
          <a className="v2-btn" href="/">
            <X size={14} aria-hidden="true" /> {dict.noc.exit} <kbd className="v2-kbd">Esc</kbd>
          </a>
        </div>
      </header>
      <div className="v2-noc-progress" aria-hidden="true">
        {!paused && <span key={`${slide}:${cycle}`} style={{ animationDuration: `${NOC_SLIDE_MS}ms` }} />}
      </div>
      {paused && <p className="v2-noc-paused">{t.paused}</p>}

      <main className="v2-noc-stage" id="v2-content">
        {!ready ? (
          <div className="v2-noc-offline">
            <strong>{status === 'connecting' ? dict.noc.connectingTitle : dict.noc.offlineTitle}</strong>
            <span>{dict.noc.offlineProse}</span>
          </div>
        ) : (
          <div key={key} className="v2-noc-slide">
            {key === 'situacion' ? <SituationSlide stats={stats} /> : key === 'grafo' ? <GraphSlide /> : <CoverageSlide stats={stats} />}
          </div>
        )}
      </main>
      <footer className="v2-noc-foot">{t.keysHint}</footer>
    </div>
  )
}

function LiveDot({ status }: { status: string }) {
  const { dict } = useI18n()
  const tone = status === 'live' ? 'ok' : status === 'connecting' ? 'warn' : 'danger'
  const label = status === 'live' ? dict.chrome.live : status === 'connecting' ? dict.chrome.connecting : dict.chrome.engineOffline
  return (
    <span className="v2-noc-live" data-tone={tone}>
      <i aria-hidden="true" />
      {label}
    </span>
  )
}

// The wall's clock is always UTC: a room shared by several shifts reads one time.
function NocClock() {
  const { lang } = useI18n()
  const now = useNow(1000)
  const parts = now === null ? null : clockParts(now, lang, true)
  return (
    <time className="v2-noc-clock v2-mono" dateTime={now === null ? undefined : new Date(now).toISOString()}>
      <span className="v2-clock-zone">UTC</span>
      {parts?.time ?? '--:--:--'}
    </time>
  )
}

function BigStat({ label, value, hint, tone }: { label: string; value: number; hint: string; tone?: 'danger' }) {
  const locale = useLocale()
  return (
    <div className="v2-panel v2-noc-stat" data-tone={tone}>
      <span className="v2-noc-stat-label">{label}</span>
      <strong className="v2-noc-stat-value">{value.toLocaleString(locale)}</strong>
      <span className="v2-noc-stat-hint">{hint}</span>
    </div>
  )
}

function SituationSlide({ stats }: { stats: EngineStats }) {
  const { alerts, events } = useEngine()
  const { dict } = useI18n()
  const t = dict.v2.noc
  const s = dict.noc.situation
  const locale = useLocale()
  const critical = useMemo(() => criticalTally(alerts), [alerts])
  const top = stats.hot_hosts?.[0]
  const bySeverity = useMemo(() => severityTally(openAlerts(alerts)), [alerts])
  const latest = useMemo(() => latestCritical(alerts, 5), [alerts])

  return (
    <div className="v2-noc-situation">
      <div className="v2-noc-stats">
        <BigStat
          label={s.criticalOpen}
          value={critical.open}
          tone={critical.open > 0 ? 'danger' : undefined}
          hint={s.criticalHint(critical.unreviewed, critical.acknowledged)}
        />
        <BigStat label={s.eventsPerMin} value={stats.events_per_min} hint={s.eventsHint(stats.events_total.toLocaleString(locale))} />
        <BigStat label={s.alerts} value={stats.alerts_total} hint={s.alertsHint(alerts.length)} />
        <BigStat
          label={s.riskHosts}
          value={stats.risk_hosts_tracked ?? 0}
          hint={top ? s.riskHint(top.host, top.score.toLocaleString(locale, { maximumFractionDigits: 1 })) : t.riskNone}
        />
      </div>
      <div className="v2-noc-split">
        <ActivityPanel />
        <div className="v2-noc-side">
          <Panel labelledBy="v2-noc-sev" title={t.severityTitle}>
            <SeverityBars counts={bySeverity} />
          </Panel>
          <Panel labelledBy="v2-noc-crit" title={t.criticalTitle} className="v2-noc-grow">
            {latest.length === 0 ? <Empty title={t.criticalNone} /> : <CriticalList alerts={latest} />}
          </Panel>
        </div>
      </div>
    </div>
  )
}

function SeverityBars({ counts }: { counts: Record<Severity, number> }) {
  const { dict } = useI18n()
  const max = Math.max(1, ...SEVERITIES.map((s) => counts[s]))
  return (
    <ul className="v2-noc-sev">
      {SEVERITIES.filter((s) => s !== 'info' || counts.info > 0).map((s) => (
        <li key={s}>
          <span className="v2-noc-sev-name">{dict.alerts.sevLabels[s]}</span>
          <span className="v2-bar" aria-hidden="true">
            <span style={{ width: `${counts[s] === 0 ? 0 : Math.max(2, (counts[s] / max) * 100)}%`, background: SEV_COLOR[s] }} />
          </span>
          <strong className="v2-mono">{counts[s]}</strong>
        </li>
      ))}
    </ul>
  )
}

function CriticalList({ alerts }: { alerts: SfAlert[] }) {
  const locale = useLocale()
  return (
    <ul className="v2-noc-crit">
      {alerts.map((a, i) => (
        <li key={(a.id ?? a.timestamp) + i}>
          <span className="v2-noc-crit-name">{a.rule_name}</span>
          <span className="v2-noc-crit-meta v2-mono">
            {a.host} · {new Date(a.timestamp).toLocaleTimeString(locale, { hour12: false })}
          </span>
        </li>
      ))}
    </ul>
  )
}

const ACT_W = 600
const ACT_H = 220
const MINUTES = 60

function ActivityPanel() {
  const { alerts, events } = useEngine()
  const { dict } = useI18n()
  const t = dict.v2.noc
  const locale = useLocale()
  const now = useNow(5000)
  const act = useMemo(() => (now === null ? null : activityByMinute(events, alerts, now, MINUTES)), [events, alerts, now])
  const total = act ? act.events.reduce((a, b) => a + b, 0) : 0
  const max = chartCeiling(Math.max(1, ...(act?.events ?? [0])) * 1.15)
  const slot = ACT_W / MINUTES
  const top = 18 // a band above the bars for the alert dots

  return (
    <Panel labelledBy="v2-noc-act" title={t.activityTitle} subtitle={act && act.covered > 0 ? t.activitySub(act.covered) : undefined} className="v2-noc-activity">
      {!act || act.covered === 0 ? (
        <Empty title={t.activityEmpty}>{t.activityEmptySub}</Empty>
      ) : (
        <div className="v2-chart v2-noc-chart">
          <div className="v2-chart-y v2-mono" aria-hidden="true">
            <span>{max.toLocaleString(locale)}</span>
            <span>{(max / 2).toLocaleString(locale)}</span>
            <span>0</span>
          </div>
          <svg viewBox={`0 0 ${ACT_W} ${ACT_H}`} preserveAspectRatio="none" role="img" aria-label={t.activityAria(total, act.marks.length)}>
            {[top, (ACT_H + top) / 2, ACT_H - 1].map((y) => (
              <line key={y} x1="0" x2={ACT_W} y1={y} y2={y} className="v2-chart-grid" />
            ))}
            {act.events.map((n, i) => {
              const h = (n / max) * (ACT_H - top)
              return n > 0 ? <rect key={i} x={i * slot + 1} y={ACT_H - h} width={slot - 2} height={h} className="v2-noc-bar-fill" /> : null
            })}
            {act.marks.map((m, i) => (
              <circle key={i} cx={m.minute * slot + slot / 2} cy={top / 2} r="4" fill={SEV_COLOR[m.severity]} />
            ))}
          </svg>
          <div className="v2-chart-x v2-mono" aria-hidden="true">
            <span>−60 min</span>
            <span>−30 min</span>
            <span>{dict.v2.telemetry.end}</span>
          </div>
        </div>
      )}
    </Panel>
  )
}

// ───────────── Grafo de investigación ─────────────

function GraphSlide() {
  const { alerts, events } = useEngine()
  const { dict } = useI18n()
  const t = dict.v2.noc
  const graph = useMemo(() => buildEntityGraph(alerts, events), [alerts, events])
  const kinds = dict.charts.graph.kinds
  const present = (['host', 'user', 'rule', 'process', 'destination'] as const).filter((k) => graph.nodes.some((n) => n.kind === k))
  return (
    <Panel
      labelledBy="v2-noc-graph"
      title={dict.noc.graph.title(graph.nodes.length)}
      subtitle={graph.folded > 0 ? `${t.graphSub} · ${t.graphFolded(graph.folded)}` : t.graphSub}
      className="v2-noc-graph"
      action={
        present.length > 0 ? (
          <div className="v2-legend v2-noc-legend" aria-hidden="true">
            {present.map((k) => (
              <span key={k}>
                <svg width="14" height="14" viewBox="-8 -8 16 16">
                  <NodeShape kind={k} r={6} />
                </svg>
                {kinds[k]}
              </span>
            ))}
          </div>
        ) : undefined
      }
    >
      {graph.nodes.length === 0 ? <Empty title={dict.noc.graph.empty} /> : <GraphCanvas graph={graph} />}
    </Panel>
  )
}

function NodeShape({ kind, r, fill }: { kind: GraphNode['kind']; r: number; fill?: string }) {
  const cls = `v2-noc-node v2-noc-node-${kind}`
  if (kind === 'host') return <rect x={-r} y={-r * 0.8} width={r * 2} height={r * 1.6} rx={3} className={cls} style={fill ? { stroke: fill } : undefined} />
  if (kind === 'destination') return <path d={`M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`} className={cls} />
  return <circle r={kind === 'process' ? r * 0.8 : r} className={cls} style={fill ? { fill } : undefined} />
}

function GraphCanvas({ graph }: { graph: EntityGraph }) {
  const { dict } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const previous = useRef<Map<string, Point> | undefined>(undefined)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setSize({ w: Math.max(320, el.clientWidth), h: Math.max(240, el.clientHeight) })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const pos = useMemo(() => {
    if (!size) return null
    const next = layoutGraph(graph, size.w, size.h, 260, previous.current)
    previous.current = next
    return next
  }, [graph, size])
  const maxWeight = Math.max(1, ...graph.nodes.map((n) => n.weight))
  const radius = (n: GraphNode) => 9 + 9 * Math.sqrt(n.weight / maxWeight)

  return (
    <div ref={box} className="v2-noc-canvas">
      {size && pos && (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} role="img" aria-label={dict.noc.graph.canvasAria(graph.nodes.length, graph.edges.length)}>
          {graph.edges.map((e) => {
            const a = pos.get(e.source)
            const b = pos.get(e.target)
            if (!a || !b) return null
            return <line key={`${e.source}>${e.target}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="v2-noc-edge" data-hot={e.hot === true} />
          })}
          {graph.nodes.map((n) => {
            const p = pos.get(n.id)
            if (!p) return null
            const r = radius(n)
            const sev = n.severity ? SEV_COLOR[n.severity] : undefined
            return (
              <g key={n.id} transform={`translate(${p.x} ${p.y})`}>
                <NodeShape kind={n.kind} r={r} fill={n.kind === 'rule' || n.kind === 'host' ? sev : undefined} />
                <text y={r + 14} textAnchor="middle" className="v2-noc-node-label">
                  {n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label}
                </text>
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

// ───────────── Cobertura y equipos ─────────────

function CoverageSlide({ stats }: { stats: EngineStats }) {
  const { alerts, rules, events } = useEngine()
  const { dict } = useI18n()
  const t = dict.v2.noc
  const cov = dict.noc.coverage
  const matrix = useMemo(() => attackMatrix(rules, alerts), [rules, alerts])
  const heat = useMemo(() => hostTacticMatrix(alerts, 10), [alerts])
  const dests = useMemo(() => networkDestinations(events, 6), [events])
  const maxDest = Math.max(1, ...dests.map((d) => d.count))

  return (
    <div className="v2-noc-coverage">
      <div className="v2-noc-main">
        <AttackMatrix matrix={matrix} />
        <Panel labelledBy="v2-noc-heat" title={cov.hostsTitle} subtitle={t.heatSub} className="v2-noc-grow">
          {heat.hosts.length === 0 ? (
            <Empty title={cov.hostsEmpty} />
          ) : (
            <div className="v2-noc-heat" style={{ gridTemplateColumns: `minmax(120px, max-content) repeat(${heat.tactics.length}, minmax(28px, 1fr))` }}>
              <span />
              {heat.tactics.map((tc) => (
                <span key={tc.slug} className="v2-noc-heat-head" title={dict.rules.tactics[tc.slug]}>
                  {dict.rules.tacticsShort[tc.slug]}
                </span>
              ))}
              {heat.hosts.map((h) => (
                <HeatRow key={h.host} host={h.host} heat={heat} />
              ))}
            </div>
          )}
        </Panel>
      </div>
      <div className="v2-noc-side">
        <HostHealth hosts={(stats.hot_hosts ?? []).slice(0, 6)} />
        <Panel labelledBy="v2-noc-dest" title={cov.destTitle} className="v2-noc-grow">
          {dests.length === 0 ? (
            <Empty title={cov.destEmpty} />
          ) : (
            <ul className="v2-noc-sev">
              {dests.map((d) => (
                <li key={d.key}>
                  <span className="v2-noc-sev-name v2-mono" title={d.key}>
                    {d.key}
                  </span>
                  <span className="v2-bar" aria-hidden="true">
                    <span style={{ width: `${Math.max(3, (d.count / maxDest) * 100)}%` }} />
                  </span>
                  <strong className="v2-mono">{d.count}</strong>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  )
}

function HeatRow({ host, heat }: { host: string; heat: ReturnType<typeof hostTacticMatrix> }) {
  const { dict } = useI18n()
  const t = dict.v2.noc
  return (
    <>
      <span className="v2-noc-heat-host v2-mono" title={host}>
        {host}
      </span>
      {heat.tactics.map((tc) => {
        const n = heat.cells[host]?.[tc.slug] ?? 0
        const label = t.heatCell(host, dict.rules.tactics[tc.slug], n)
        return (
          <span
            key={tc.slug}
            className="v2-noc-heat-cell"
            data-hot={n > 0}
            role="img"
            aria-label={label}
            title={label}
            style={n > 0 ? { ['--heat' as string]: `${Math.round(30 + 70 * (n / Math.max(1, heat.max)))}%` } : undefined}
          />
        )
      })}
    </>
  )
}
