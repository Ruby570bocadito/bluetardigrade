'use client'

// The entity graph of the command center: hosts, users, detections,
// processes and network destinations linked by what the alerts and the
// telemetry say. One drawing for the NOC wall, an alert's neighbourhood
// and a host's relationships. The layout is the shared deterministic one
// (lib/entity-graph), measured to its frame, and a live graph keeps the
// nodes it already placed where they were.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { layoutGraph, placeLabels, type EntityGraph, type GraphNode, type NodeKind, type Point } from '@/lib/entity-graph'
import { SEV_COLOR } from './home/parts'

export const NODE_KINDS: readonly NodeKind[] = ['host', 'user', 'rule', 'process', 'destination']

export function NodeShape({ kind, r, tone }: { kind: NodeKind; r: number; tone?: string }) {
  const cls = `v2-graph-node v2-graph-node-${kind}`
  if (kind === 'host') return <rect x={-r} y={-r * 0.8} width={r * 2} height={r * 1.6} rx={3} className={cls} style={tone ? { stroke: tone } : undefined} />
  if (kind === 'destination') return <path d={`M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`} className={cls} />
  return <circle r={kind === 'process' ? r * 0.8 : r} className={cls} style={tone ? { fill: tone } : undefined} />
}

/** The kinds present in a graph, as a legend (the shapes carry the kind; color carries severity). */
export function GraphLegend({ graph }: { graph: EntityGraph }) {
  const { dict } = useI18n()
  const present = NODE_KINDS.filter((k) => graph.nodes.some((n) => n.kind === k))
  if (present.length === 0) return null
  return (
    <div className="v2-legend v2-graph-legend" aria-hidden="true">
      {present.map((k) => (
        <span key={k}>
          <svg width="14" height="14" viewBox="-8 -8 16 16">
            <NodeShape kind={k} r={6} />
          </svg>
          {dict.charts.graph.kinds[k]}
        </span>
      ))}
    </div>
  )
}

/**
 * The drawing. `height` fixes the frame's height (the NOC fills its panel
 * instead, with `fill`); the width is always the frame's own.
 */
export function EntityGraphView({
  graph,
  ariaLabel,
  height,
  fill = false,
  labelMax = 26,
}: {
  graph: EntityGraph
  ariaLabel: string
  height?: number
  fill?: boolean
  labelMax?: number
}) {
  const { dict } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const previous = useRef<Map<string, Point> | undefined>(undefined)

  useEffect(() => {
    const el = box.current
    if (!el) return undefined
    const measure = () => {
      const w = Math.max(240, Math.round(el.clientWidth))
      const h = fill ? Math.max(220, Math.round(el.clientHeight)) : (height ?? 280)
      setSize((prev) => (prev && Math.abs(prev.w - w) < 8 && prev.h === h ? prev : { w, h }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [fill, height])

  const pos = useMemo(() => {
    if (!size) return null
    const next = layoutGraph(graph, size.w, size.h, 260, previous.current)
    previous.current = next
    return next
  }, [graph, size])
  const maxWeight = Math.max(1, ...graph.nodes.map((n) => n.weight))
  const radius = (n: GraphNode) => (n.focus ? 14 : 8 + 9 * Math.sqrt(n.weight / maxWeight))
  const shown = (n: GraphNode) => (n.label.length > labelMax ? `${n.label.slice(0, labelMax - 1)}…` : n.label)
  // labels never overlap: below, above, or only in the tooltip
  const spots = useMemo(
    () =>
      pos
        ? placeLabels(
            graph.nodes.flatMap((n) => {
              const p = pos.get(n.id)
              return p ? [{ id: n.id, x: p.x, y: p.y, r: radius(n), text: shown(n), priority: (n.focus ? 1e6 : 0) + n.weight }] : []
            }),
          )
        : null,
    [graph, pos], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const neighbours = useMemo(() => {
    const out = new Map<string, number>()
    for (const e of graph.edges) {
      out.set(e.source, (out.get(e.source) ?? 0) + 1)
      out.set(e.target, (out.get(e.target) ?? 0) + 1)
    }
    return out
  }, [graph])

  return (
    <div ref={box} className={fill ? 'v2-graph v2-graph-fill' : 'v2-graph'} style={fill ? undefined : { height: height ?? 280 }}>
      {size && pos && (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} role="img" aria-label={ariaLabel}>
          {graph.edges.map((e) => {
            const a = pos.get(e.source)
            const b = pos.get(e.target)
            if (!a || !b) return null
            return <line key={`${e.source}>${e.target}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="v2-graph-edge" data-hot={e.hot === true} />
          })}
          {graph.nodes.map((n) => {
            const p = pos.get(n.id)
            if (!p) return null
            const r = radius(n)
            const tone = n.severity && (n.kind === 'rule' || n.kind === 'host') ? SEV_COLOR[n.severity] : undefined
            const what = `${dict.charts.graph.kinds[n.kind]}: ${n.label}${n.severity ? ` · ${dict.alerts.sevLabels[n.severity]}` : ''} · ${dict.charts.graph.connections(neighbours.get(n.id) ?? 0)}`
            return (
              <g key={n.id} transform={`translate(${p.x} ${p.y})`} data-focus={n.focus === true}>
                <title>{what}</title>
                <NodeShape kind={n.kind} r={r} tone={tone} />
                {spots?.get(n.id) !== 'hidden' && (
                  <text y={spots?.get(n.id) === 'above' ? -r - 6 : r + 14} textAnchor="middle" className="v2-graph-label">
                    {shown(n)}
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
