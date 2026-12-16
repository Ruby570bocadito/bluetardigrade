'use client'

// Detección · Validación: the lab attack scenarios replayed against the
// engine (synthetic LAB-SIM hosts, inert telemetry) to check that the
// rules still catch them. The detection rate of the latest runs, the
// outcome of each scenario and, for the missed ones, which rule fell
// short. The battery runs whole, filtered to one ATT&CK tactic (?sc=, the
// link the ATT&CK matrix opens) or on a hand-picked selection, and any
// past run in the engine's history opens with its own results. Without
// -scenarios the engine says how to arm it.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Play, X } from '@phosphor-icons/react'
import { useEngine } from '@/components/providers/engine-provider'
import { useI18n } from '@/components/providers/i18n-provider'
import { ATTACK_TACTICS, type TacticSlug } from '@/lib/soc-metrics'
import {
  fetchScenarioRun,
  fetchScenarioRuns,
  fetchScenarioSurface,
  launchScenarioRun,
  passRatePercent,
  scenarioTacticSlugs,
  type ScenarioResultStatus,
  type ScenarioRun,
  type ScenarioSurface,
} from '@/lib/simulation'
import { currentSearch, readLensState, replaceOperatorState, writeScenarioLensToSearch } from '@/lib/url-state'
import { Empty } from '../home/parts'

const STATUS_ORDER: Record<ScenarioResultStatus, number> = { missing: 0, noisy: 1, error: 2, catalog: 3, detected: 4, quiet: 5 }
const RUN_HISTORY_LIMIT = 20

export function Battery({ canRun, onNotice }: { canRun: boolean; onNotice: (message: string) => void }) {
  const { dict, lang } = useI18n()
  const t = dict.v2.detectionView
  const v = dict.validation
  const { rules, sequences } = useEngine()
  const [surface, setSurface] = useState<ScenarioSurface | null>(null)
  const [runs, setRuns] = useState<ScenarioRun[]>([])
  // the run on screen: the latest one, a run in flight or a past run picked from the history
  const [current, setCurrent] = useState<ScenarioRun | null>(null)
  const [busy, setBusy] = useState(false)
  const [tactic, setTactic] = useState<TacticSlug | ''>('')
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // the tactic lens lives in the URL, so the ATT&CK matrix can link here
  useEffect(() => {
    setTactic((readLensState(currentSearch()).sc || '') as TacticSlug | '')
  }, [])
  const chooseTactic = (next: TacticSlug | '') => {
    setTactic(next)
    replaceOperatorState((search) => writeScenarioLensToSearch(search, next))
  }

  const readRuns = useCallback(async (open = true) => {
    const res = await fetchScenarioRuns(RUN_HISTORY_LIMIT)
    if (!res.ok) return
    setRuns(res.data.runs)
    const last = res.data.runs[0]
    if (open && last) {
      const detail = await fetchScenarioRun(last.run_id)
      if (detail.ok) setCurrent(detail.data)
    }
  }, [])

  useEffect(() => {
    let alive = true
    void fetchScenarioSurface().then((s) => {
      if (!alive) return
      setSurface(s)
      if (s.state === 'armed') void readRuns()
    })
    return () => {
      alive = false
    }
  }, [readRuns])

  // a run in progress is followed until it completes
  useEffect(() => {
    if (!current || current.status !== 'running') return undefined
    const id = window.setInterval(() => {
      void fetchScenarioRun(current.run_id).then((res) => {
        if (!res.ok) return
        setCurrent(res.data)
        if (res.data.status === 'completed') void readRuns(false)
      })
    }, 2000)
    return () => window.clearInterval(id)
  }, [current, readRuns])

  const library = surface?.state === 'armed' ? surface.library : null
  // the tactics each scenario validates, through the loaded rules and chains
  const tacticsOf = useMemo(() => {
    const out = new Map<string, Set<TacticSlug>>()
    for (const s of library?.scenarios ?? []) out.set(s.id, scenarioTacticSlugs(s, rules, sequences))
    return out
  }, [library, rules, sequences])
  const tacticCounts = useMemo(() => {
    const out = new Map<TacticSlug, number>()
    for (const slugs of tacticsOf.values()) for (const slug of slugs) out.set(slug, (out.get(slug) ?? 0) + 1)
    return out
  }, [tacticsOf])
  const filtered = useMemo(
    () => (library?.scenarios ?? []).filter((s) => !tactic || tacticsOf.get(s.id)?.has(tactic)),
    [library, tactic, tacticsOf],
  )

  async function launch(only?: string[]) {
    setBusy(true)
    const res = await launchScenarioRun(only)
    setBusy(false)
    if (!res.ok) return onNotice(res.status === 409 ? v.conflictNotice : res.status === 501 ? v.unarmedNotice : t.valError(res.error))
    setCurrent(res.data)
    setSelected(new Set())
    void readRuns(false)
  }

  async function openRun(id: string) {
    const res = await fetchScenarioRun(id)
    if (!res.ok) return onNotice(v.readError(res.error))
    setCurrent(res.data)
  }

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  if (!surface) return null
  if (surface.state === 'unavailable') return <Empty title={t.valUnavailable} />
  if (surface.state === 'unarmed' || !library) return <Empty title={t.valUnarmed}>{t.valUnarmedHint}</Empty>

  const trend = runs.filter((r) => r.status === 'completed').reverse()
  const running = current?.status === 'running' || runs.some((r) => r.status === 'running')
  const latest = runs[0]?.run_id
  // what fell short first: a missed scenario is the reason to open this page
  const results = [...(current?.results ?? [])].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name))
  const fmt = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' })
  const tactics = ATTACK_TACTICS.filter((tc) => (tacticCounts.get(tc.slug) ?? 0) > 0)

  return (
    <div className="v2-battery">
      <header className="v2-battery-head">
        <div>
          <h2>{t.valTitle}</h2>
          <p className="v2-small v2-dim">
            {t.valHint} · {t.valScenarios(library.count)}
          </p>
        </div>
        {canRun && (
          <div className="v2-actions">
            {selected.size > 0 && (
              <button type="button" className="v2-btn" onClick={() => void launch([...selected])} disabled={busy || running}>
                <Play aria-hidden="true" />
                {v.launchSelection(selected.size)}
              </button>
            )}
            <button
              type="button"
              className="v2-btn v2-btn-primary"
              onClick={() => void launch(tactic ? filtered.map((s) => s.id) : undefined)}
              disabled={busy || running || filtered.length === 0}
            >
              <Play aria-hidden="true" />
              {running
                ? t.valRunning(current?.results?.length ?? 0, current?.total ?? library.count)
                : tactic
                  ? v.launchFiltered(filtered.length)
                  : t.valRun}
            </button>
          </div>
        )}
      </header>

      <div className="v2-battery-filter">
        <label className="v2-select">
          <span>{t.valTactic}</span>
          <select value={tactic} onChange={(e) => chooseTactic(e.target.value as TacticSlug | '')}>
            <option value="">{t.valTacticAll}</option>
            {tactics.map((tc) => (
              <option key={tc.slug} value={tc.slug}>
                {dict.rules.tactics[tc.slug]} ({tacticCounts.get(tc.slug)})
              </option>
            ))}
            {tactic && !tactics.some((tc) => tc.slug === tactic) && <option value={tactic}>{tactic}</option>}
          </select>
        </label>
        {tactic && (
          <>
            <span className="v2-small v2-dim">{t.valFilterNote(filtered.length, library.count)}</span>
            <button type="button" className="v2-btn" onClick={() => chooseTactic('')}>
              <X aria-hidden="true" />
              {v.clearFilter}
            </button>
          </>
        )}
      </div>

      {runs.length === 0 && !current ? (
        <p className="v2-small v2-dim">{t.valNoRuns}</p>
      ) : (
        <>
          <div className="v2-battery-top">
            {current && (
              <div className="v2-battery-rate" role="status">
                <span className="v2-eyebrow">{current.run_id === latest ? t.valPassRate : t.valShowing(fmt.format(new Date(current.started_at)))}</span>
                <b className="v2-mono">{current.status === 'running' ? '—' : passRatePercent(current.pass_rate)}</b>
                <span className="v2-small v2-dim">
                  {current.detected + (current.quiet ?? 0)}/{current.total} · {fmt.format(new Date(current.started_at))}
                </span>
              </div>
            )}
            {trend.length > 1 && (
              <div className="v2-battery-trend">
                <span className="v2-eyebrow">{t.valTrend}</span>
                <div className="v2-weekbars" role="img" aria-label={`${t.valTrend}: ${trend.map((r) => passRatePercent(r.pass_rate)).join(', ')}`}>
                  {trend.map((r) => (
                    <div key={r.run_id} className="v2-weekbar" title={`${fmt.format(new Date(r.started_at))} · ${passRatePercent(r.pass_rate)}`}>
                      <i style={{ ['--h' as string]: `${Math.max(2, r.pass_rate * 100)}%` }} data-low={r.pass_rate < 1} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          {current?.results && (
            <ul className="v2-battery-results">
              {results.map((r) => (
                <li key={r.scenario_id} data-status={r.status}>
                  <span className="v2-battery-status">{t.valStatus[r.status]}</span>
                  <div>
                    <strong>{r.name}</strong>
                    <span className="v2-mono v2-dim"> {(r.attack ?? []).map((a) => a.toUpperCase()).join(' · ')}</span>
                    {r.missing?.map((m) => (
                      <p key={m.rule} className="v2-small">
                        {t.valMissing(m.rule, m.expected, m.fired)}
                      </p>
                    ))}
                    {r.unexpected?.map((u) => (
                      <p key={u.rule} className="v2-small">
                        {t.valUnexpected(u.rule, u.fired)}
                      </p>
                    ))}
                    {r.detail && <p className="v2-small v2-dim">{r.detail}</p>}
                  </div>
                </li>
              ))}
              {current.status === 'running' && current.total > (current.results?.length ?? 0) && (
                <li data-status="pending">
                  <span className="v2-battery-status">{t.valStatus.pending}</span>
                  <div>
                    <strong>{t.valPendingCount(current.total - (current.results?.length ?? 0))}</strong>
                  </div>
                </li>
              )}
            </ul>
          )}
        </>
      )}

      {runs.length > 0 && (
        <section className="v2-battery-history" aria-labelledby="v2-battery-history">
          <h3 id="v2-battery-history">{v.history.title}</h3>
          <div className="v2-table-wrap">
            <table className="v2-table">
              <caption className="v2-sr-only">{v.history.caption}</caption>
              <thead>
                <tr>
                  <th scope="col">{t.valStarted}</th>
                  <th scope="col">{v.history.cols.state}</th>
                  <th scope="col">{v.history.cols.detected}</th>
                  <th scope="col">{v.history.cols.missing}</th>
                  <th scope="col">{v.history.cols.noisy}</th>
                  <th scope="col">{v.history.cols.errors}</th>
                  <th scope="col">{v.history.cols.duration}</th>
                  <th scope="col">{v.history.cols.rate}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.run_id} aria-current={current?.run_id === run.run_id ? 'true' : undefined}>
                    <td>
                      <button type="button" className="v2-link" onClick={() => void openRun(run.run_id)} title={t.valOpenRun}>
                        {fmt.format(new Date(run.started_at))}
                      </button>
                    </td>
                    <td>{run.status === 'running' ? v.history.running : v.history.completed}</td>
                    <td className="v2-mono">{run.detected}</td>
                    <td className="v2-mono">{run.missing}</td>
                    <td className="v2-mono">{run.noisy ?? 0}</td>
                    <td className="v2-mono">{run.errors + run.catalog_errors}</td>
                    <td className="v2-mono">{run.status === 'running' ? '—' : `${(run.duration_ms / 1000).toFixed(1)} s`}</td>
                    <td className="v2-mono">{run.status === 'running' ? '—' : passRatePercent(run.pass_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <details className="v2-battery-library" open={runs.length === 0}>
        <summary>
          {t.valLibrary(filtered.length)}
          {canRun && selected.size > 0 && <span className="v2-dim"> · {v.launchSelection(selected.size)}</span>}
        </summary>
        <ul className="v2-battery-list">
          {filtered.map((s) => (
            <li key={s.id}>
              {canRun && (
                <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} aria-label={t.valPick(s.name)} />
              )}
              <strong>{s.name}</strong>
              <span className="v2-mono v2-dim">{(s.attack ?? []).map((a) => a.toUpperCase()).join(' · ')}</span>
              <span className="v2-small v2-dim">{s.expected.map((e) => e.rule).join(', ')}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}
