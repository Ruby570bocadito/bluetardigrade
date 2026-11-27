'use client'

// Chart container kit (dataviz method): every chart sits in a card that
// owns its title, legend and a table-view twin, so no value is reachable
// only through a hover tooltip. Charts are plain SVG measured with a
// ResizeObserver; colors come from the validated --sev-* / --series-*
// tokens in globals.css and text always wears the ink tokens.

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ChartBar, DownloadSimple, Table } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import type { Area } from '@/lib/areas'
import { useI18n } from '../providers/i18n-provider'
import {
  chartToPngDataUrl,
  downloadDataUrl,
  downloadText,
  fileStamp,
  serializeChartSvg,
  slugFileName,
  tableToCsv,
} from '@/lib/chart-export'

/** Width of an element, tracked with ResizeObserver (fallback for jsdom/SSR). */
export function useElementWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width) || fallback)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [fallback])
  return [ref, width] as const
}

export type TableTwin = {
  caption: string
  columns: string[]
  rows: (string | number)[][]
}

export type LegendItem = { key: string; label: string; color: string; value?: ReactNode; shape?: 'rect' | 'line' }

export function Legend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-400', className)}>
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={item.shape === 'line' ? 'h-0.5 w-3 shrink-0 rounded-full' : 'h-2.5 w-2.5 shrink-0 rounded-[3px]'}
            style={{ background: item.color }}
          />
          <span>{item.label}</span>
          {item.value !== undefined && <span className="font-medium tabular-nums text-zinc-200">{item.value}</span>}
        </li>
      ))}
    </ul>
  )
}

/**
 * Card with header (title, subtitle, actions), optional legend, the chart
 * body and a chart/table toggle. `table` is the accessible twin.
 */
export function ChartCard({
  title,
  subtitle,
  icon: Icon,
  actions,
  legend,
  table,
  footer,
  className,
  bodyClassName,
  children,
  label,
  area,
}: {
  title: string
  subtitle?: ReactNode
  icon?: React.ElementType
  /** the area the card is about (lib/areas.ts): its icon takes that hue;
   * without it the card follows the view's area */
  area?: Area
  actions?: ReactNode
  legend?: LegendItem[]
  table?: TableTwin
  footer?: ReactNode
  className?: string
  bodyClassName?: string
  children: ReactNode
  /** accessible name of the section (defaults to the title) */
  label?: string
}) {
  const [tableView, setTableView] = useState(false)
  const headingId = useId()
  const sectionRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  return (
    <section ref={sectionRef} aria-labelledby={label ? undefined : headingId} aria-label={label} data-area={area} className={cn('panel flex min-w-0 flex-col', className)}>
      {/* the title keeps a readable width: in a narrow card the buttons
          wrap under it (still right-aligned) instead of squeezing it to
          one word per line */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pt-3.5">
        <div className="flex min-w-[min(100%,12rem)] flex-1 items-start gap-2.5">
          {Icon && (
            <span className="icon-tile mt-0.5">
              <Icon size={14} aria-hidden />
            </span>
          )}
          <div className="min-w-0">
            <h2 id={headingId} className="text-sm font-medium text-zinc-100">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-zinc-500">{subtitle}</p>}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {actions}
          <ChartExportMenu title={title} table={table} sectionRef={sectionRef} bodyRef={bodyRef} />
          {table && <ViewToggle tableView={tableView} setTableView={setTableView} />}
        </div>
      </div>
      {legend && legend.length > 0 && !tableView && <Legend items={legend} className="px-4 pt-3" />}
      <div ref={bodyRef} className={cn('min-w-0 flex-1 px-4 pb-4 pt-3', bodyClassName)}>
        {tableView && table ? <DataTable table={table} /> : children}
      </div>
      {footer && <div className="border-t border-white/[0.06] px-4 py-2.5 text-[11px] leading-relaxed text-zinc-500">{footer}</div>}
    </section>
  )
}

export function DataTable({ table }: { table: TableTwin }) {
  return (
    <div className="max-h-72 overflow-auto rounded-lg border border-zinc-800">
      <table className="w-full border-collapse text-left text-xs">
        <caption className="sr-only">{table.caption}</caption>
        <thead className="sticky top-0 bg-zinc-900">
          <tr>
            {table.columns.map((c, i) => (
              <th key={c} scope="col" className={cn('border-b border-zinc-800 px-3 py-2 font-medium text-zinc-400', i > 0 && 'text-right')}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/70">
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row" className="px-3 py-1.5 text-left font-normal text-zinc-300">{cell}</th>
                ) : (
                  <td key={i} className="px-3 py-1.5 text-right tabular-nums text-zinc-200">{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export type TooltipRow = { key: string; color: string; value: ReactNode; label: string; shape?: 'line' | 'dot' }

/** Fallback ink when the panel background cannot be read (alpha 0). */
const EXPORT_FALLBACK_BG = '#0c0c0e'

/** Chart/table toggle of the card chrome; the copy travels in the
 * dictionary (dict.charts.frame) so every view speaks both languages. */
function ViewToggle({ tableView, setTableView }: { tableView: boolean; setTableView: (next: boolean) => void }) {
  const { dict } = useI18n()
  return (
    <button
      type="button"
      onClick={() => setTableView(!tableView)}
      aria-pressed={tableView}
      title={tableView ? dict.charts.frame.viewChart : dict.charts.frame.viewTable}
      className="chip px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {tableView ? <ChartBar size={13} aria-hidden /> : <Table size={13} aria-hidden />}
      <span>{tableView ? dict.charts.frame.chart : dict.charts.frame.table}</span>
    </button>
  )
}

function panelBackground(section: HTMLElement | null): string {
  if (typeof getComputedStyle !== 'function' || !section) return EXPORT_FALLBACK_BG
  const color = getComputedStyle(section).backgroundColor
  if (!color || color === 'transparent' || /,\s*0\)$/.test(color)) return EXPORT_FALLBACK_BG
  return color
}

/**
 * VIZ-6 — the export menu shared by every ChartCard: the data behind
 * the chart as CSV (from the table twin), the chart itself as SVG or
 * PNG. Reads the live DOM at open time, so panels whose body has no
 * <svg> (tables, empty states) simply hide the image options.
 */
function ChartExportMenu({
  title,
  table,
  sectionRef,
  bodyRef,
}: {
  title: string
  table?: TableTwin
  sectionRef: RefObject<HTMLElement | null>
  bodyRef: RefObject<HTMLDivElement | null>
}) {
  const { dict } = useI18n()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (open) menuRef.current?.focus()
  }, [open])

  const svg = open ? (bodyRef.current?.querySelector('svg') ?? null) : null
  const fileBase = `${slugFileName(title)}-${fileStamp()}`

  function close() {
    setOpen(false)
    triggerRef.current?.focus()
  }

  function exportCsv() {
    if (!table) return
    try {
      // BOM first: the CSV has to survive Excel's default encoding.
      downloadText('\uFEFF' + tableToCsv(table.columns, table.rows), `${fileBase}.csv`, 'text/csv')
      setError(null)
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : dict.charts.frame.csvError)
    }
  }

  function exportSvg() {
    if (!svg) return
    try {
      const text = serializeChartSvg(svg, getComputedStyle, panelBackground(sectionRef.current))
      downloadText(text, `${fileBase}.svg`, 'image/svg+xml')
      setError(null)
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : dict.charts.frame.svgError)
    }
  }

  async function exportPng() {
    if (!svg) return
    try {
      const url = await chartToPngDataUrl(svg, getComputedStyle, panelBackground(sectionRef.current))
      downloadDataUrl(url, `${fileBase}.png`)
      setError(null)
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : dict.charts.frame.pngError)
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setError(null)
          setOpen((value) => !value)
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        title={dict.charts.frame.exportTitle}
        className="chip flex items-center gap-1 px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <DownloadSimple size={13} aria-hidden />
        <span>{dict.charts.frame.exportOpen}</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={dict.charts.frame.exportMenu(title)}
          tabIndex={-1}
          className="absolute right-0 top-full z-30 mt-1.5 min-w-44 rounded-lg border border-zinc-800 bg-zinc-900 p-1 shadow-xl focus:outline-none"
        >
          {table && (
            <button role="menuitem" type="button" onClick={exportCsv} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-800 focus-visible:bg-zinc-800 focus-visible:outline-none">
              {dict.charts.frame.exportCsv}
            </button>
          )}
          {svg && (
            <button role="menuitem" type="button" onClick={exportSvg} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-800 focus-visible:bg-zinc-800 focus-visible:outline-none">
              {dict.charts.frame.exportSvg}
            </button>
          )}
          {svg && (
            <button role="menuitem" type="button" onClick={() => void exportPng()} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-800 focus-visible:bg-zinc-800 focus-visible:outline-none">
              {dict.charts.frame.exportPng}
            </button>
          )}
          {!table && !svg && (
            <p className="px-2.5 py-2 text-[11px] leading-relaxed text-zinc-500">{dict.charts.frame.exportEmpty}</p>
          )}
          {error && (
            <p role="alert" className="px-2.5 py-2 text-[11px] leading-relaxed text-red-300">{error}</p>
          )}
        </div>
      )}
    </div>
  )
}

/** Hover readout: values lead, labels follow, short line keys. */
export function ChartTooltip({ x, y, width, title, rows }: { x: number; y: number; width: number; title: ReactNode; rows: TooltipRow[] }) {
  const flip = x > width - 180
  return (
    <div className="viz-tooltip" style={{ left: flip ? undefined : x + 12, right: flip ? width - x + 12 : undefined, top: Math.max(0, y) }}>
      <p className="mb-1 text-[11px] text-zinc-500">{title}</p>
      <ul className="space-y-0.5">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center gap-2">
            <span
              aria-hidden
              className={row.shape === 'dot' ? 'h-2 w-2 rounded-full' : 'h-0.5 w-2.5 rounded-full'}
              style={{ background: row.color }}
            />
            <span className="font-semibold tabular-nums text-zinc-50">{row.value}</span>
            <span className="truncate text-zinc-400">{row.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
