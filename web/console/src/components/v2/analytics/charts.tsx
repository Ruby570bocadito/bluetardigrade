'use client'

// The drawings of Analítica, plain SVG measured to their frame. Colors
// come from the v2 tokens (severity for severity, the categorical series
// for everything else); every mark carries its value in a <title>, and
// each chart has its table twin in the panel around it. The drawing is
// marked data-chart so the panel can export it.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { niceTicks } from '@/lib/soc-metrics'
import type { WeekHourGrid } from '@/lib/alert-heatmap'
import type { TriageFlowModel, TriageFlowNode } from '@/lib/triage-flow'

/** Categorical hues of the command center (no violet; severity keeps its own colors). */
export const SERIES = ['var(--v2-series-1)', 'var(--v2-series-2)', 'var(--v2-series-3)', 'var(--v2-series-4)'] as const
export const SERIES_OTHER = 'var(--v2-series-other)'

function useWidth(fallback = 600): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const measure = () => setW(Math.round(el.getBoundingClientRect().width) || fallback)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [fallback])
  return [ref, w]
}

// ───────────── horizontal bars (HTML: names stay selectable and links stay links) ─────────────

export type BarRow = { key: string; label: ReactNode; value: number; color?: string; href?: string; title?: string; hint?: string }

export function BarRows({ rows, color = SERIES[0], empty }: { rows: BarRow[]; color?: string; empty?: ReactNode }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  if (rows.length === 0) return <>{empty}</>
  return (
    <ul className="v2-an-bars">
      {rows.map((r) => {
        const label = r.href ? (
          <a href={r.href} title={r.title}>
            {r.label}
          </a>
        ) : (
          <span title={r.title}>{r.label}</span>
        )
        return (
          <li key={r.key}>
            <span className="v2-an-bars-name">{label}</span>
            <span className="v2-bar" aria-hidden="true">
              <span style={{ width: `${r.value === 0 ? 0 : Math.max(2, (r.value / max) * 100)}%`, background: r.color ?? color }} />
            </span>
            <b className="v2-mono">{r.value}</b>
            {r.hint !== undefined && <span className="v2-an-bars-hint v2-mono">{r.hint}</span>}
          </li>
        )
      })}
    </ul>
  )
}

// ───────────── stacked columns ─────────────

export type Series = { key: string; label: string; color: string }
export type Bucket = { key: string; label: string; detail: string; values: Record<string, number> }

export function StackedColumns({ buckets, series, ariaLabel, height = 190 }: { buckets: Bucket[]; series: Series[]; ariaLabel: string; height?: number }) {
  const [ref, w] = useWidth()
  const left = 34
  const bottom = 22
  const top = 8
  const totals = buckets.map((b) => series.reduce((s, x) => s + (b.values[x.key] ?? 0), 0))
  const ticks = niceTicks(Math.max(1, ...totals), 3)
  const max = ticks[ticks.length - 1] || 1
  const plotW = Math.max(0, w - left - 4)
  const plotH = height - top - bottom
  const slot = buckets.length ? plotW / buckets.length : 0
  const barW = Math.max(2, Math.min(42, slot * 0.68))
  const every = Math.max(1, Math.ceil(buckets.length / Math.max(1, Math.floor(plotW / 46))))
  return (
    <div ref={ref} className="v2-chart-frame">
      {w > 0 && (
        <svg data-chart width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={ariaLabel}>
          {ticks.map((tk) => {
            const y = top + plotH - (tk / max) * plotH
            return (
              <g key={tk}>
                <line x1={left} x2={w - 4} y1={y} y2={y} className="v2-axis-grid" />
                <text x={left - 6} y={y + 4} textAnchor="end" className="v2-axis-label">
                  {tk}
                </text>
              </g>
            )
          })}
          {buckets.map((b, i) => {
            const x = left + i * slot + (slot - barW) / 2
            let y = top + plotH
            return (
              <g key={b.key}>
                {series.map((s) => {
                  const v = b.values[s.key] ?? 0
                  if (v <= 0) return null
                  const h = (v / max) * plotH
                  y -= h
                  return (
                    <rect key={s.key} x={x} y={y} width={barW} height={Math.max(1, h - 1)} rx={1.5} fill={s.color}>
                      <title>{`${b.detail} · ${s.label}: ${v}`}</title>
                    </rect>
                  )
                })}
                {i % every === 0 && (
                  <text x={left + i * slot + slot / 2} y={height - 6} textAnchor="middle" className="v2-axis-label">
                    {b.label}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

// ───────────── donut ─────────────

export type Slice = { key: string; label: string; value: number }

export function Donut({ slices, colors, total, unit, ariaLabel }: { slices: Slice[]; colors: Record<string, string>; total: number; unit: string; ariaLabel: string }) {
  const size = 176
  const r = 70
  const stroke = 22
  const c = 2 * Math.PI * r
  let offset = 0
  return (
    <div className="v2-chart-frame v2-donut">
      <svg data-chart width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--v2-cell)" strokeWidth={stroke} />
        {slices.map((s) => {
          const len = total > 0 ? (s.value / total) * c : 0
          const dash = `${Math.max(0, len - 1.5)} ${c}`
          const el = (
            <circle
              key={s.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={colors[s.key]}
              strokeWidth={stroke}
              strokeDasharray={dash}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            >
              <title>{`${s.label}: ${s.value}`}</title>
            </circle>
          )
          offset += len
          return el
        })}
        <text x={size / 2} y={size / 2 + 2} textAnchor="middle" className="v2-donut-total">
          {total}
        </text>
        <text x={size / 2} y={size / 2 + 20} textAnchor="middle" className="v2-axis-label">
          {unit}
        </text>
      </svg>
    </div>
  )
}

// ───────────── lines (gaps where nothing was observed) ─────────────

export type LineSlot = { t: number; values: Record<string, number | null> }

export function Lines({ series, slots, formatT, ariaLabel, height = 200 }: { series: Series[]; slots: LineSlot[]; formatT: (t: number) => string; ariaLabel: string; height?: number }) {
  const [ref, w] = useWidth()
  const left = 40
  const bottom = 22
  const top = 8
  const values = slots.flatMap((s) => series.map((x) => s.values[x.key]).filter((v): v is number => typeof v === 'number'))
  const ticks = niceTicks(Math.max(1, ...values), 3)
  const max = ticks[ticks.length - 1] || 1
  const plotW = Math.max(0, w - left - 8)
  const plotH = height - top - bottom
  const x = (i: number) => left + (slots.length > 1 ? (i / (slots.length - 1)) * plotW : plotW / 2)
  const y = (v: number) => top + plotH - (v / max) * plotH
  return (
    <div ref={ref} className="v2-chart-frame">
      {w > 0 && (
        <svg data-chart width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={ariaLabel}>
          {ticks.map((tk) => (
            <g key={tk}>
              <line x1={left} x2={w - 8} y1={y(tk)} y2={y(tk)} className="v2-axis-grid" />
              <text x={left - 6} y={y(tk) + 4} textAnchor="end" className="v2-axis-label">
                {tk}
              </text>
            </g>
          ))}
          {series.map((s) => {
            // one path per run of observed values: a gap is not a zero
            let d = ''
            let open = false
            slots.forEach((slot, i) => {
              const v = slot.values[s.key]
              if (typeof v !== 'number') {
                open = false
                return
              }
              d += `${open ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)} `
              open = true
            })
            const last = [...slots].reverse().find((sl) => typeof sl.values[s.key] === 'number')
            const li = last ? slots.indexOf(last) : -1
            return (
              <g key={s.key}>
                <path d={d.trim()} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {li >= 0 && (
                  <circle cx={x(li)} cy={y(last!.values[s.key] as number)} r={3.5} fill={s.color}>
                    <title>{`${s.label}: ${last!.values[s.key]}`}</title>
                  </circle>
                )}
              </g>
            )
          })}
          {slots.length > 1 && (
            <>
              <text x={left} y={height - 6} className="v2-axis-label">
                {formatT(slots[0].t)}
              </text>
              <text x={w - 8} y={height - 6} textAnchor="end" className="v2-axis-label">
                {formatT(slots[slots.length - 1].t)}
              </text>
            </>
          )}
        </svg>
      )}
    </div>
  )
}

// ───────────── heat grids ─────────────

/** Fill of a heat cell: the accent mixed into the empty cell by intensity. */
function heat(n: number, max: number): string {
  if (n <= 0) return 'var(--v2-cell)'
  const pct = Math.round(25 + 75 * (n / Math.max(1, max)))
  return `color-mix(in srgb, var(--v2-accent) ${pct}%, var(--v2-cell))`
}

export function WeekHourHeat({ grid, days, cellLabel, ariaLabel }: { grid: WeekHourGrid; days: readonly string[]; cellLabel: (day: string, hour: number, n: number) => string; ariaLabel: string }) {
  const [ref, w] = useWidth()
  const left = 28
  const top = 16
  const gap = 2
  const cell = Math.max(8, Math.min(26, Math.floor((w - left - 4) / 24) - gap))
  const height = top + 7 * (cell + gap) + 4
  return (
    <div ref={ref} className="v2-chart-frame">
      {w > 0 && (
        <svg data-chart width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={ariaLabel}>
          {[0, 6, 12, 18, 23].map((h) => (
            <text key={h} x={left + h * (cell + gap) + cell / 2} y={11} textAnchor="middle" className="v2-axis-label">
              {String(h).padStart(2, '0')}
            </text>
          ))}
          {grid.grid.map((row, d) => (
            <g key={d}>
              <text x={left - 8} y={top + d * (cell + gap) + cell / 2 + 4} textAnchor="end" className="v2-axis-label">
                {days[d]}
              </text>
              {row.map((n, h) => (
                <rect key={h} x={left + h * (cell + gap)} y={top + d * (cell + gap)} width={cell} height={cell} rx={2} fill={heat(n, grid.max)}>
                  <title>{cellLabel(days[d], h, n)}</title>
                </rect>
              ))}
            </g>
          ))}
        </svg>
      )}
    </div>
  )
}

export function HostTacticHeat({
  hosts,
  tactics,
  cells,
  max,
  cellLabel,
  ariaLabel,
}: {
  hosts: string[]
  tactics: { slug: string; short: string }[]
  cells: Record<string, Partial<Record<string, number>>>
  max: number
  cellLabel: (host: string, tactic: string, n: number) => string
  ariaLabel: string
}) {
  const [ref, w] = useWidth()
  const left = Math.min(150, Math.max(90, w * 0.24))
  const top = 18
  const gap = 3
  const cw = tactics.length ? Math.max(14, Math.min(72, (w - left - 4) / tactics.length - gap)) : 0
  const ch = 18
  const height = top + hosts.length * (ch + gap) + 4
  return (
    <div ref={ref} className="v2-chart-frame">
      {w > 0 && (
        <svg data-chart width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={ariaLabel}>
          {tactics.map((t, j) => (
            <text key={t.slug} x={left + j * (cw + gap) + cw / 2} y={12} textAnchor="middle" className="v2-axis-label">
              {cw < 40 ? t.short.slice(0, 4) : t.short}
            </text>
          ))}
          {hosts.map((host, i) => (
            <g key={host}>
              <text x={left - 8} y={top + i * (ch + gap) + ch / 2 + 4} textAnchor="end" className="v2-axis-label v2-axis-mono">
                {host.length > 18 ? `${host.slice(0, 17)}…` : host}
              </text>
              {tactics.map((t, j) => {
                const n = cells[host]?.[t.slug] ?? 0
                return (
                  <rect key={t.slug} x={left + j * (cw + gap)} y={top + i * (ch + gap)} width={cw} height={ch} rx={2} fill={heat(n, max)}>
                    <title>{cellLabel(host, t.short, n)}</title>
                  </rect>
                )
              })}
            </g>
          ))}
        </svg>
      )}
    </div>
  )
}

// ───────────── triage flow: source → tactic → state ─────────────

export function TriageFlow({ model, stateColors, ariaLabel, unit }: { model: TriageFlowModel; stateColors: Record<string, string>; ariaLabel: string; unit: string }) {
  const [ref, w] = useWidth()
  const height = Math.max(240, Math.min(420, 28 * Math.max(model.sources.length, model.tactics.length, model.states.length) + 60))
  const nodeW = 10
  const gap = 8
  const pad = 6
  const cols = [model.sources, model.tactics, model.states]
  const maxN = Math.max(...cols.map((c) => c.length))
  const k = model.total > 0 ? (height - 2 * pad - gap * (maxN - 1)) / model.total : 0
  // sources label to their left, tactics and states to their right
  const xs = [Math.min(140, w * 0.24), w / 2 - nodeW / 2, w - Math.min(130, w * 0.24) - nodeW]
  // node boxes, top-aligned with a gap
  const box = new Map<string, { x: number; y: number; h: number; node: TriageFlowNode }>()
  cols.forEach((col, ci) => {
    let y = pad
    for (const node of col) {
      const h = Math.max(1.5, node.value * k)
      box.set(`${ci}:${node.key}`, { x: xs[ci], y, h, node })
      y += h + gap
    }
  })
  // ribbons stack in node order on both ends
  const outY = new Map<string, number>()
  const inY = new Map<string, number>()
  const ribbon = (ci: number, source: string, target: string, value: number) => {
    const a = box.get(`${ci}:${source}`)
    const b = box.get(`${ci + 1}:${target}`)
    if (!a || !b) return null
    const h = value * k
    const y0 = outY.get(`${ci}:${source}`) ?? a.y
    const y1 = inY.get(`${ci + 1}:${target}`) ?? b.y
    outY.set(`${ci}:${source}`, y0 + h)
    inY.set(`${ci + 1}:${target}`, y1 + h)
    const x0 = a.x + nodeW
    const x1 = b.x
    const mx = (x0 + x1) / 2
    return `M${x0} ${y0} C${mx} ${y0} ${mx} ${y1} ${x1} ${y1} L${x1} ${y1 + h} C${mx} ${y1 + h} ${mx} ${y0 + h} ${x0} ${y0 + h} Z`
  }
  const order = (keys: TriageFlowNode[]) => new Map(keys.map((n, i) => [n.key, i]))
  const tacticOrder = order(model.tactics)
  const stateOrder = order(model.states)
  const st = [...model.sourceTactic].sort((p, q) => (tacticOrder.get(p.target) ?? 0) - (tacticOrder.get(q.target) ?? 0))
  const ts = [...model.tacticState].sort((p, q) => (stateOrder.get(p.target) ?? 0) - (stateOrder.get(q.target) ?? 0))
  const label = (n: TriageFlowNode) => (n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label)
  return (
    <div ref={ref} className="v2-chart-frame">
      {w > 0 && (
        <svg data-chart width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={ariaLabel}>
          {st.map((l) => {
            const d = ribbon(0, l.source, l.target, l.value)
            return d ? (
              <path key={`st:${l.source}>${l.target}`} d={d} fill="var(--v2-series-other)" opacity={0.45}>
                <title>{`${box.get(`0:${l.source}`)?.node.label} → ${box.get(`1:${l.target}`)?.node.label}: ${l.value} ${unit}`}</title>
              </path>
            ) : null
          })}
          {ts.map((l) => {
            const d = ribbon(1, l.source, l.target, l.value)
            return d ? (
              <path key={`ts:${l.source}>${l.target}`} d={d} fill={stateColors[l.target] ?? SERIES_OTHER} opacity={0.55}>
                <title>{`${box.get(`1:${l.source}`)?.node.label} → ${box.get(`2:${l.target}`)?.node.label}: ${l.value} ${unit}`}</title>
              </path>
            ) : null
          })}
          {[...box.entries()].map(([key, b]) => {
            const ci = Number(key.split(':')[0])
            const fill = ci === 2 ? (stateColors[b.node.key] ?? SERIES_OTHER) : 'var(--v2-text-3)'
            const right = ci > 0
            return (
              <g key={key}>
                <rect x={b.x} y={b.y} width={nodeW} height={b.h} rx={2} fill={fill}>
                  <title>{`${b.node.label}: ${b.node.value} ${unit}`}</title>
                </rect>
                {b.h >= 8 && (
                  <text
                    x={right ? b.x + nodeW + 6 : b.x - 6}
                    y={b.y + b.h / 2 + 4}
                    textAnchor={right ? 'start' : 'end'}
                    className="v2-axis-label v2-flow-label"
                  >
                    {label(b.node)} · {b.node.value}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}
