'use client'

// A chart of Analítica in its frame: title, legend, the chart or its table
// twin (no value is reachable only through a tooltip), a footer that says
// what the data covers, and the export of the data (CSV) and of the
// drawing (SVG, PNG) with the shared helpers of lib/chart-export.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DownloadSimple } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { chartToPngDataUrl, fileStamp, serializeChartSvg, slugFileName, tableToCsv } from '@/lib/chart-export'
import { dataUrlBytes, saveExport } from '@/lib/save-export'
import { useDismiss } from '../use-dismiss'

export type TableTwin = { caption: string; columns: string[]; rows: (string | number)[][] }
export type LegendItem = { key: string; label: string; color: string; value?: ReactNode; shape?: 'rect' | 'line' }

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="v2-chart-legend">
      {items.map((item) => (
        <li key={item.key}>
          <i aria-hidden="true" data-shape={item.shape ?? 'rect'} style={{ background: item.color }} />
          <span>{item.label}</span>
          {item.value !== undefined && <b className="v2-mono">{item.value}</b>}
        </li>
      ))}
    </ul>
  )
}

export function ChartPanel({
  id,
  title,
  subtitle,
  legend,
  table,
  footer,
  actions,
  className,
  children,
}: {
  id: string
  title: string
  subtitle?: string
  legend?: LegendItem[]
  table?: TableTwin
  footer?: ReactNode
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  const { dict } = useI18n()
  const f = dict.charts.frame
  const [mode, setMode] = useState<'chart' | 'table'>('chart')
  const [menu, setMenu] = useState(false)
  const [svg, setSvg] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(menu, box, setMenu)

  // the drawing can come and go with the data: look for it after each render
  useEffect(() => {
    setSvg(Boolean(body.current?.querySelector('svg[data-chart]')))
  })

  const fileName = (ext: string) => `${slugFileName(title)}-${fileStamp()}.${ext}`
  const background = () => (body.current ? getComputedStyle(body.current).getPropertyValue('--v2-panel').trim() : '') || '#17181b'
  const drawing = () => body.current?.querySelector<SVGSVGElement>('svg[data-chart]') ?? null

  async function exportAs(kind: 'csv' | 'svg' | 'png') {
    setMenu(false)
    setError(null)
    try {
      if (kind === 'csv' && table) await saveExport({ kind: 'chart', file: fileName('csv'), mime: 'text/csv;charset=utf-8', content: tableToCsv(table.columns, table.rows), detail: title })
      const el = drawing()
      if (kind === 'svg' && el) await saveExport({ kind: 'chart', file: fileName('svg'), mime: 'image/svg+xml', content: serializeChartSvg(el, (n) => getComputedStyle(n), background()), detail: title })
      if (kind === 'png' && el) await saveExport({ kind: 'chart', file: fileName('png'), mime: 'image/png', content: dataUrlBytes(await chartToPngDataUrl(el, (n) => getComputedStyle(n), background())), detail: title })
    } catch {
      setError(kind === 'csv' ? f.csvError : kind === 'svg' ? f.svgError : f.pngError)
    }
  }

  return (
    <section className={['v2-panel', 'v2-chart-panel', className].filter(Boolean).join(' ')} aria-labelledby={id}>
      <div className="v2-panel-head">
        <div>
          <h2 id={id}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="v2-chart-tools">
          {actions}
          {table && (
            <button type="button" className="v2-btn" aria-pressed={mode === 'table'} onClick={() => setMode(mode === 'chart' ? 'table' : 'chart')}>
              {mode === 'chart' ? f.table : f.chart}
            </button>
          )}
          {(table || svg) && (
            <div className="v2-chart-export" ref={box}>
              <button type="button" className="v2-btn" aria-expanded={menu} aria-haspopup="menu" title={f.exportTitle} aria-label={f.exportMenu(title)} onClick={() => setMenu((v) => !v)}>
                <DownloadSimple aria-hidden="true" />
              </button>
              {menu && (
                <div className="v2-alert-pop" role="menu">
                  {table && (
                    <button type="button" role="menuitem" onClick={() => void exportAs('csv')}>
                      {f.exportCsv}
                    </button>
                  )}
                  {svg && mode === 'chart' && (
                    <>
                      <button type="button" role="menuitem" onClick={() => void exportAs('svg')}>
                        {f.exportSvg}
                      </button>
                      <button type="button" role="menuitem" onClick={() => void exportAs('png')}>
                        {f.exportPng}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {legend && legend.length > 0 && mode === 'chart' && <Legend items={legend} />}
      <div ref={body} className="v2-chart-body">
        {mode === 'table' && table ? (
          <div className="v2-table-wrap">
            <table className="v2-table">
              <caption className="v2-sr-only">{table.caption}</caption>
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j} className={typeof cell === 'number' ? 'v2-mono' : undefined}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
      {error && <p className="v2-error">{error}</p>}
      {footer && <footer className="v2-chart-foot">{footer}</footer>}
    </section>
  )
}
