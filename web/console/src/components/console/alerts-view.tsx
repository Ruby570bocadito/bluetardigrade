'use client'

// Alert triage queue.
//
// Full mode: semantic table (sticky header, row selection) plus a detail
// panel with everything the engine attached to the alert: rendered rule
// message, matched_on fields, ATT&CK tags, declared actions, enrichment
// and ids. Text search plus severity filter narrow the queue during an
// investigation. Compact mode (dashboard widget): short list with the
// same detail inline, controls hidden.

import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowCounterClockwise,
  BellRinging,
  CaretDown,
  CheckCircle,
  CircleNotch,
  Eye,
  MagnifyingGlass,
  Sparkle,
  Tray,
  UserCircle,
  UserPlus,
  X,
  XCircle,
} from '@phosphor-icons/react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useEngine } from '@/components/providers/engine-provider'
import { useI18n } from '@/components/providers/i18n-provider'
import { EmptyState, LiveAnnouncer, SectionHeader, SeverityBadge, SkeletonRows } from './ui-bits'
import { TABLIST_CLASS, tabButtonClass } from './ui-tabs'
import { ExportButtons } from './export-menu'
import { ForensicPanel } from './forensic-panel'
import { ReportPanel } from './report-panel'
import { ReportLibrary } from './report-library'
import { observationSearch } from '@/lib/source-observation'
import { SavedSearches } from './saved-searches'
import { alertSearchLens, searchForSavedLens, type SavedLens } from '@/lib/saved-searches'
import { postAlertAssign, postAlertStatus } from '@/lib/lifecycle'
import { alertKey } from '@/lib/engine-client'
import { matchesAlertState, alertStateFromParam, matchesAssignee, type AlertScope, type AlertStateFilter, type AssigneeLens } from '@/lib/alert-search'
import { useAlertHistory } from '@/hooks/use-alert-history'
import { Meter } from '@/components/charts/bars'
import { EntityGraphView, GraphLegend } from '@/components/charts/entity-graph'
import { buildAlertGraph } from '@/lib/entity-graph'
import { SEV_COLOR, SeverityIcon } from '@/components/charts/severity'
import { SEVERITIES, severityCounts } from '@/lib/soc-metrics'
import {
  currentSearch,
  readOperatorState,
  replaceOperatorState,
  pushOperatorState,
  sevFromParam,
  readAlertLens,
  writeAlertLens,
  MAX_QUERY_CHARS,
  type SeverityFilter,
} from '@/lib/url-state'
import {
  formatDateTime,
  formatTime,
  SEVERITY_STYLE,
  type Severity,
  type SfAlert,
  type SfAlertStatus,
} from '@/lib/console-types'
import { AlertActionBar, AlertQuickActions, AssignDialog, useAlertSelection } from './alert-actions'
import { useConsoleUser } from '@/components/providers/user-session'

type Props = {
  compact?: boolean
  onAnalyze?: (alert: SfAlert) => void
  onAnalyzeGroup?: (alerts: SfAlert[]) => void
  onHost?: (host: string) => void
  onOpenIncident?: (id: string) => void
}

export function AlertsView({ compact = false, onAnalyze, onAnalyzeGroup, onHost, onOpenIncident }: Props) {
  const { alerts, status, lifecycleUpdates } = useEngine()
  const { dict, lang } = useI18n()
  const me = useConsoleUser()
  const reduce = useReducedMotion()
  const [sevFilter, setSevFilterState] = useState<SeverityFilter>('all')
  const [query, setQueryState] = useState('')
  const [stateFilter, setStateFilter] = useState<AlertStateFilter>('all')
  // Assignment lens (TEAM-3/C-2): «Mis alertas» and the unassigned queue.
  // Deliberately ephemeral (NOT in the URL lens): the assignment state of
  // a live queue is volatile and the URL contract stays untouched;
  // shareable links wait for the search language to grow the filter.
  const [assigneeLens, setAssigneeLensState] = useState<AssigneeLens>('all')
  const [scope, setScope] = useState<AlertScope>('live')
  const [lensReady, setLensReady] = useState(false)
  const history = useAlertHistory(!compact && scope === 'history' && lensReady, { severity: sevFilter, state: stateFilter, q: query }, status, lifecycleUpdates)
  const historyMode = !compact && scope === 'history'
  const displayedAlerts = historyMode ? history.items : alerts

  // Triage filters in the URL (url-state.ts, full mode only — the
  // dashboard widget keeps its own ephemeral lens): the investigation
  // context survives a refresh and a filtered queue is a shareable
  // link. Read AFTER mount (hydration-safe, like the shell view); sev
  // writes immediately, the query debounces so typing does not thrash
  // replaceState; popstate re-syncs both. The ref mirrors the latest
  // lens so every write uses the current keys from one source.
  const filterRef = useRef({ sev: 'all' as SeverityFilter, q: '', state: 'all' as AlertStateFilter, scope: 'live' as AlertScope, alert: null as string | null })
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (compact) return
    const apply = (first = false) => {
      const st = readOperatorState(currentSearch())
      const lens = readAlertLens(currentSearch())
      filterRef.current = { sev: st.sev, q: st.q, ...lens }
      setStateFilter(lens.state)
      setScope(lens.scope)
      setLensReady(true)
      setSevFilterState(st.sev)
      setQueryState(st.q)
      // The URL is the selection source on mount and on back/forward;
      // the operator regains ownership with the next row click.
      setUrlAlertId(lens.alert)
      setSelectedKeyState(null)
      // A handoff link for an alert that already left the live ring
      // looks in the engine history first — initial load only: popstate
      // re-syncs exactly what the operator navigated back to.
      if (first && lens.alert && lens.scope !== 'history' && !alerts.some((a) => alertKey(a) === lens.alert)) {
        filterRef.current = { ...filterRef.current, scope: 'history' }
        setScope('history')
        replaceOperatorState((search) => writeAlertLens(search, filterRef.current.sev, filterRef.current.q, filterRef.current.state, 'history', lens.alert))
      }
    }
    apply(true)
    const onPop = () => apply()
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [compact])

  const writeFilters = () => {
    replaceOperatorState((search) => writeAlertLens(search, filterRef.current.sev, filterRef.current.q, filterRef.current.state, filterRef.current.scope, filterRef.current.alert))
  }
  // Lens changes clear the linked selection by design (the alert= key
  // describes a queue the operator is about to replace); the linked
  // selection itself survives pagination on purpose — it may sit on a
  // later history page.
  const clearLinkedSelection = () => {
    setSelectedKeyState(null)
    setUrlAlertId(null)
    filterRef.current = { ...filterRef.current, alert: null }
  }
  const setSevFilter = (next: string) => {
    const sev = sevFromParam(next)
    filterRef.current = { ...filterRef.current, sev }
    setSevFilterState(sev)
    if (!compact) {
      clearLinkedSelection()
      writeFilters()
    }
  }
  const setQuery = (raw: string) => {
    const next = raw.slice(0, MAX_QUERY_CHARS)
    filterRef.current = { ...filterRef.current, q: next }
    setQueryState(next)
    if (compact) return
    clearLinkedSelection()
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(writeFilters, 250)
  }
  const changeState = (next: string) => {
    const state = alertStateFromParam(next)
    filterRef.current = { ...filterRef.current, state }
    setStateFilter(state)
    if (!compact) {
      clearLinkedSelection()
      writeFilters()
    }
  }
  // Ephemeral lens: no URL write, just drop the linked selection so the
  // panel never shows a row the operator filtered away.
  const changeAssignee = (next: string) => {
    const lens: AssigneeLens = next === 'mine' || next === 'unassigned' ? next : 'all'
    setAssigneeLensState(lens)
    if (!compact) clearLinkedSelection()
  }
  const changeScope = (scope: AlertScope) => {
    filterRef.current = { ...filterRef.current, scope }
    setScope(scope)
    clearLinkedSelection()
    writeFilters()
  }
  const applySaved = (lens: SavedLens) => {
    if (lens.kind !== 'alerts') return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    filterRef.current = { sev: lens.severity, q: lens.q, state: lens.state, scope: lens.scope, alert: null }
    setSevFilterState(lens.severity)
    setQueryState(lens.q)
    setStateFilter(lens.state)
    setScope(lens.scope)
    clearLinkedSelection()
    pushOperatorState((search) => searchForSavedLens(search, lens))
  }
  // Row selection and the URL are the same thing: picking a row makes
  // it a shareable link, deselecting clears the key (no ghosts), and a
  // handoff link (?alert=<id>) selects its alert as soon as the alert
  // is on screen — in the live ring or on the loaded history page.
  const selectAlert = (key: string | null) => {
    setSelectedKeyState(key)
    setUrlAlertId(null)
    filterRef.current = { ...filterRef.current, alert: key }
    replaceOperatorState((search) => writeAlertLens(search, filterRef.current.sev, filterRef.current.q, filterRef.current.state, filterRef.current.scope, key))
  }
  const [openId, setOpenId] = useState<string | null>(null)
  // The detail panel follows the LIVE alert, not a click-time snapshot:
  // the lifecycle frame patches the ring immutably, so the selection is
  // stored as a key and the object is derived on every render. A triage
  // decision lands in the panel the moment the stream delivers it (the
  // buttons swap to cerrar/reabrir, the note and by/when appear) - no
  // re-selection needed. If the alert leaves the ring, the panel closes
  // instead of showing a ghost. A deep-linked alert (?alert=<id>) takes
  // over until the operator picks a row or changes a lens.
  const [userSelectedKey, setSelectedKeyState] = useState<string | null>(null)
  const [urlAlertId, setUrlAlertId] = useState<string | null>(null)
  const selectedKey = userSelectedKey ?? urlAlertId
  const selected = useMemo(
    () => (selectedKey === null ? null : (displayedAlerts.find((a) => alertKey(a) === selectedKey) ?? null)),
    [displayedAlerts, selectedKey],
  )
  const [announcement, setAnnouncement] = useState('')
  const knownTop = useRef<string | null>(null)

  // Screen readers only get told about genuinely new alerts, not about
  // re-renders: the live region updates once per arrival.
  useEffect(() => {
    const top = alerts[0]
    if (!top) return
    const key = alertKey(top)
    if (knownTop.current === null) {
      knownTop.current = key
      return
    }
    if (knownTop.current !== key) {
      knownTop.current = key
      // top.severity is the raw engine value (critical/high/...): data, not
      // copy — the sentence around it is what the dictionary owns.
      setAnnouncement(dict.alerts.arrival(top.severity, top.rule_name, top.host))
    }
  }, [alerts, dict])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (historyMode) return displayedAlerts.filter((a) => matchesAssignee(a, assigneeLens, me.name))
    const list = alerts.filter((a) => {
      if (!matchesAlertState(a, stateFilter)) return false
      if (!matchesAssignee(a, assigneeLens, me.name)) return false
      if (sevFilter !== 'all' && a.severity !== sevFilter) return false
      if (!q) return true
      // triage search: anything an analyst remembers about the alert
      const haystack = [
        a.rule_name, a.rule_id, a.summary, a.host, a.user ?? '',
        a.event_type, a.source ?? '', a.status_note ?? '', a.assignee ?? '', ...a.tags ?? [], ...a.matched_on, ...observationSearch(a.attributes, a.network),
      ].join(' ').toLowerCase()
      return haystack.includes(q)
    })
    return compact ? list.slice(0, 6) : list
  }, [alerts, displayedAlerts, sevFilter, stateFilter, assigneeLens, me.name, query, compact, historyMode])

  // Multi-select (full mode): the picked set is pruned to what is on
  // screen, so a lens change never acts on rows the analyst cannot see.
  const selection = useAlertSelection(useMemo(() => visible.map(alertKey), [visible]))
  const pickedAlerts = visible.filter((a) => selection.picked.has(alertKey(a)))
  const filtering = sevFilter !== 'all' || stateFilter !== 'all' || assigneeLens !== 'all' || query.trim() !== ''
  // With the detail panel open the queue loses ~400px: the host column
  // steps aside so the alert name keeps room.
  const hostColumn = selected ? '2xl:table-cell' : 'lg:table-cell'

  // O4 honesty (export-menu): with a filter active, the export tooltips
  // declare that the bulk file ignores the lens — and how much it keeps.
  const activeFilterLabel =
    filtering && !compact
      ?
        [
          sevFilter !== 'all' ? dict.alerts.filterSev(sevFilter) : null,
          stateFilter !== 'all' ? dict.alerts.filterState(stateFilter) : null,
          assigneeLens === 'mine' ? dict.alerts.filterAssigneeMine : assigneeLens === 'unassigned' ? dict.alerts.filterAssigneeUnassigned : null,
          query.trim() !== '' ? dict.alerts.filterQuery(query.trim()) : null,
        ]
          .filter(Boolean)
          .join(' + ') || undefined
      : undefined
  // Dedicated empty states for the assignment lenses: a queue with zero
  // alerts is the engine's business («Sin alertas todavía»), but a queue
  // whose alerts all left the lens deserves its own sentence.
  const assigneeEmpty =
    alerts.length > 0 && assigneeLens !== 'all' && visible.length === 0
      ? assigneeLens === 'mine'
        ? { title: dict.alerts.emptyMineTitle, hint: dict.alerts.emptyMineHint }
        : { title: dict.alerts.emptyUnassignedTitle, hint: dict.alerts.emptyUnassignedHint }
      : null
  const hiddenByFilter = filtering && !compact && !historyMode ? alerts.length - visible.length : undefined

  const header = (
    <SectionHeader
      title={compact ? dict.alerts.recentTitle : dict.alerts.queueTitle}
      count={visible.length}
      hint={historyMode ? dict.alerts.hintHistory : !compact ? dict.alerts.hintLive(alerts.length) : undefined}
      action={
        !compact && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <MagnifyingGlass
                size={13}
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuery('')
                }}
                placeholder={dict.alerts.searchPlaceholder}
                aria-label={dict.alerts.searchAria}
                maxLength={MAX_QUERY_CHARS}
                className="h-8 w-[220px] rounded-md border-zinc-800 bg-zinc-900 pl-7 text-xs text-zinc-200 placeholder:text-zinc-500"
              />
            </div>
            <Select value={sevFilter} onValueChange={setSevFilter}>
              <SelectTrigger className="h-8 w-[150px] rounded-md border-zinc-800 bg-zinc-900 font-mono text-xs" aria-label={dict.alerts.sevFilterAria}>
                <SelectValue placeholder={dict.alerts.sevPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{dict.alerts.sevOptions.all}</SelectItem>
                <SelectItem value="critical">{dict.alerts.sevOptions.critical}</SelectItem>
                <SelectItem value="high">{dict.alerts.sevOptions.high}</SelectItem>
                <SelectItem value="medium">{dict.alerts.sevOptions.medium}</SelectItem>
                <SelectItem value="low">{dict.alerts.sevOptions.low}</SelectItem>
                <SelectItem value="info">{dict.alerts.sevOptions.info}</SelectItem>
              </SelectContent>
            </Select>
            <select value={stateFilter} onChange={(e) => changeState(e.target.value)} aria-label={dict.alerts.stateFilterAria}
              className="h-8 rounded-md border border-zinc-800 bg-zinc-900 px-2 font-mono text-xs text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <option value="all">{dict.alerts.stateOptions.all}</option>
              <option value="open">{dict.alerts.stateOptions.open}</option>
              <option value="new">{dict.alerts.stateOptions.new}</option>
              <option value="acknowledged">{dict.alerts.stateOptions.acknowledged}</option>
              <option value="closed">{dict.alerts.stateOptions.closed}</option>
            </select>
            <select value={assigneeLens} onChange={(e) => changeAssignee(e.target.value)} aria-label={dict.alerts.assigneeFilterAria}
              className="h-8 rounded-md border border-zinc-800 bg-zinc-900 px-2 font-mono text-xs text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <option value="all">{dict.alerts.assigneeOptions.all}</option>
              <option value="mine">{dict.alerts.assigneeOptions.mine}</option>
              <option value="unassigned">{dict.alerts.assigneeOptions.unassigned}</option>
            </select>
            <ExportButtons kind="alerts" filterLabel={activeFilterLabel} hiddenCount={hiddenByFilter} />
          </div>
        )
      }
    />
  )

  if (compact) {
    return (
      <section aria-label={dict.alerts.sectionAria}>
        {header}
        {status === 'connecting' && alerts.length === 0 ? (
          <SkeletonRows rows={5} className="border-y border-zinc-800 py-6" />
        ) : status === 'down' ? (
          <EmptyState icon={Tray} title={dict.alerts.offlineTitle} hint={dict.alerts.offlineHintCompact} />
        ) : alerts.length === 0 ? (
          <div className="border-y border-zinc-800">
            <EmptyState
              icon={Tray}
              title={dict.alerts.emptyTitle}
              hint={dict.alerts.emptyHintCompact}
            />
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800/80 border-y border-zinc-800">
            {visible.map((al) => {
              const open = openId === alertKey(al)
              return (
                <li key={alertKey(al)} className="relative">
                  <span aria-hidden className={`absolute inset-y-0 left-0 w-[3px] ${SEVERITY_STYLE[al.severity]?.bar ?? 'bg-sky-400'} opacity-80`} />
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : alertKey(al))}
                    aria-expanded={open}
                    className="flex w-full items-center gap-3 py-2.5 pl-4 pr-3 text-left transition-colors hover:bg-zinc-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <SeverityBadge severity={al.severity} />
                        <StatusChip status={al.status} />
                        {al.assignee && <AssignChip who={al.assignee} />}
                        <span className="truncate text-sm text-zinc-100">{al.rule_name}</span>
                        {al.notify && <BellRinging size={13} weight="fill" aria-label={dict.alerts.notifyIconAria} className="shrink-0 text-amber-400" />}
                      </span>
                      <span className="mt-1 block truncate font-mono text-xs text-zinc-500">{al.summary}</span>
                    </span>
                    <span className="hidden shrink-0 font-mono text-xs tabular-nums text-zinc-500 sm:inline">
                      {formatTime(al.timestamp, lang)}
                    </span>
                    <CaretDown size={13} aria-hidden className={`shrink-0 text-zinc-500 transition-transform ${open ? 'rotate-180' : ''}`} />
                  </button>
                  {open && (
                    <div className="border-t border-zinc-800/80 bg-zinc-900/60 px-4 py-3.5">
                      <AlertDetailBody alert={al} onAnalyze={onAnalyze} onHost={onHost} onOpenIncident={onOpenIncident} />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <LiveAnnouncer message={announcement} />
      </section>
    )
  }

  return (
    <section aria-label={dict.alerts.sectionAria}>
      {header}
      <SeverityStrip alerts={alerts} active={sevFilter} onToggle={(sev) => setSevFilter(sevFilter === sev ? 'all' : sev)} />
      <ReportLibrary />
      <SavedSearches kind="alerts" getLens={() => alertSearchLens(filterRef.current.sev, filterRef.current.state, filterRef.current.scope, filterRef.current.q)} onApply={applySaved} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5">
        <div role="group" aria-label={dict.alerts.scopeGroupAria} className={TABLIST_CLASS}>
          {([['live', dict.alerts.scopeLive], ['history', dict.alerts.scopeHistory]] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={scope === id} onClick={() => changeScope(id)}
              className={tabButtonClass(scope === id)}>
              {label}
            </button>
          ))}
        </div>
        {historyMode ? (
          <nav aria-label={dict.alerts.pagesAria} className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-zinc-400">{dict.alerts.page(history.pageNumber)}</span>
            <Button variant="outline" size="sm" onClick={history.previous} disabled={!history.canPrevious || history.loading || status !== 'live'}>{dict.alerts.previous}</Button>
            <Button variant="outline" size="sm" onClick={history.next} disabled={!history.page?.has_more || history.loading || status !== 'live'}>{history.page?.scan_limited ? dict.alerts.keepSearching : dict.alerts.next}</Button>
            <Button variant="outline" size="sm" onClick={history.refresh} disabled={history.loading || status !== 'live'} aria-busy={history.loading}>{dict.alerts.refreshHistory}</Button>
          </nav>
        ) : <span className="text-[11px] text-zinc-500">{dict.alerts.liveWindowHint(alerts.length)}</span>}
      </div>
      {historyMode && history.page && (
        <p role="status" className="mb-3 text-xs text-zinc-500">
          {history.page.source === 'sqlite' ? dict.alerts.historySourceSqlite : dict.alerts.historySourceMemory}
          {' '}{dict.alerts.historyPaging}
          {history.page.scan_limited && ` ${dict.alerts.historyScanLimited}`}
        </p>
      )}
      {historyMode && history.error && <p role="alert" className="mb-3 rounded-md border border-red-400/20 bg-red-400/5 px-3 py-3 text-sm text-red-300">{dict.alerts.historyErrors[history.error]}</p>}
      {!compact && lensReady && status === 'live' && urlAlertId && !selected && !(historyMode && history.loading) && (
        <p role="status" className="mb-3 rounded-md border border-zinc-800 bg-zinc-900/40 px-3 py-2.5 text-xs text-zinc-400">
          {dict.alerts.linkedProseA}<span className="font-mono break-all">{urlAlertId.length > 24 ? urlAlertId.slice(0, 24) + '…' : urlAlertId}</span>{dict.alerts.linkedProseB}
        </p>
      )}

      {status === 'connecting' || (historyMode && history.loading) ? (
        <div className="panel px-4 py-6">
          <SkeletonRows rows={6} />
        </div>
      ) : status === 'down' ? (
        <div className="panel"><EmptyState icon={Tray} title={dict.alerts.offlineTitle} hint={dict.alerts.offlineHintFull} /></div>
      ) : historyMode && history.error ? null : displayedAlerts.length === 0 && !filtering && !history.page?.scan_limited ? (
        <div className="panel">
          <EmptyState
            icon={Tray}
            title={dict.alerts.emptyTitle}
            hint={dict.alerts.emptyHintFull}
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={MagnifyingGlass}
            title={assigneeEmpty?.title ?? dict.alerts.noResultsTitle}
            hint={assigneeEmpty ? assigneeEmpty.hint : history.page?.scan_limited ? dict.alerts.noResultsHintScan : dict.alerts.noResultsHintLens}
            action={
              <Button
                variant="outline"
                size="sm"
                className="rounded-md border-zinc-800 bg-transparent text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                onClick={() => {
                  setQuery('')
                  setSevFilter('all')
                  changeState('all')
                  changeAssignee('all')
                }}
              >
                {dict.alerts.clearFilters}
              </Button>
            }
          />
        </div>
      ) : (
        <>
        {pickedAlerts.length > 0 && (
          <AlertActionBar alerts={pickedAlerts} onClear={selection.clear} onAnalyze={onAnalyze} onAnalyzeGroup={onAnalyzeGroup} onOpenIncident={onOpenIncident} />
        )}
        <div className={selected ? 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]' : ''}>
          <div className="panel min-w-0 overflow-hidden">
            <div className="max-h-[68vh] overflow-y-auto">
              <table className="w-full table-fixed border-collapse text-left text-sm">
                <caption className="sr-only">
                  {dict.alerts.tableCaption}
                </caption>
                <thead className="sticky top-0 z-10">
                  <tr className="bg-zinc-900">
                    <th scope="col" className="w-10 border-b border-zinc-800 py-2 pl-4">
                      <input
                        type="checkbox"
                        checked={selection.allPicked}
                        ref={(el) => { if (el) el.indeterminate = pickedAlerts.length > 0 && !selection.allPicked }}
                        onChange={selection.toggleAll}
                        aria-label={dict.alerts.selectAllAria}
                        className="h-3.5 w-3.5 accent-primary-tint"
                      />
                    </th>
                    <th scope="col" className="w-[124px] border-b border-zinc-800 py-2 pl-2 pr-3 text-[11px] font-medium uppercase tracking-wider text-zinc-500 sm:w-[136px]">{dict.alerts.thSev}</th>
                    <th scope="col" className="border-b border-zinc-800 px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">{dict.alerts.thAlert}</th>
                    <th scope="col" className={`hidden w-[180px] border-b border-zinc-800 px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500 ${hostColumn}`}>{dict.alerts.thHostUser}</th>
                    <th scope="col" className="hidden w-[104px] border-b border-zinc-800 px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500 md:table-cell">{dict.alerts.thTechnique}</th>
                    {/* on phones the time moves under the alert name: its 84 px
                        column left the name about five letters wide */}
                    <th scope="col" className="hidden w-[84px] border-b border-zinc-800 px-3 py-2 text-right text-[11px] font-medium uppercase tracking-wider text-zinc-500 sm:table-cell">{dict.alerts.thTime}</th>
                    <th scope="col" className="w-9 border-b border-zinc-800 px-2 py-2"><span className="sr-only">{dict.alerts.thDetail}</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {visible.map((al) => {
                    const key = alertKey(al)
                    const isSelected = selectedKey === key
                    const picked = selection.picked.has(key)
                    const mitre = (al.tags ?? []).find((t) => t.startsWith('attack.t'))
                    return (
                      <tr
                        key={key}
                        aria-selected={isSelected}
                        onClick={() => selectAlert(isSelected ? null : key)}
                        className={`group cursor-pointer align-middle transition-colors focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring ${
                          isSelected ? 'bg-zinc-800/60' : picked ? 'bg-primary-tint/[0.06]' : 'hover:bg-zinc-800/40'
                        }`}
                      >
                        <td className="py-2.5 pl-4 align-middle" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={picked}
                            onChange={() => selection.toggle(key)}
                            aria-label={dict.alerts.selectRowAria(al.rule_name, formatTime(al.timestamp, lang))}
                            className="h-3.5 w-3.5 accent-primary-tint"
                          />
                        </td>
                        <td className="py-2.5 pl-2 pr-3 align-middle">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span aria-hidden className={`h-4 w-[3px] rounded-full ${SEVERITY_STYLE[al.severity]?.bar ?? 'bg-sky-400'}`} />
                            <SeverityBadge severity={al.severity} />
                            <StatusChip status={al.status} />
                          </span>
                        </td>
                        <td className="max-w-0 px-3 py-2.5 align-middle">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                selectAlert(isSelected ? null : key)
                              }}
                              className="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-zinc-100 focus-visible:outline-none"
                              title={`${al.rule_name}: ${al.summary}`}
                            >
                              {al.rule_name}
                            </button>
                            {al.assignee && <AssignChip who={al.assignee} />}
                          </span>
                          <span className="block truncate font-mono text-xs text-zinc-500">
                            <span className="tabular-nums text-zinc-400 sm:hidden">{formatTime(al.timestamp, lang)} · </span>
                            {al.summary}
                          </span>
                        </td>
                        <td className={`hidden px-3 py-2.5 align-middle ${hostColumn}`}>
                          <span className="block truncate font-mono text-xs text-zinc-300">{al.host}</span>
                          <span className="block truncate font-mono text-xs text-zinc-500">{al.user ?? dict.alerts.nd}</span>
                        </td>
                        <td className="hidden px-3 py-2.5 align-middle md:table-cell">
                          {mitre ? (
                            <span className="inline-flex rounded-md border border-primary/20 bg-primary-tint/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-primary-soft">
                              {mitre.replace('attack.', '').toUpperCase()}
                            </span>
                          ) : (
                            <span className="text-xs text-zinc-500">{dict.alerts.nd}</span>
                          )}
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2.5 text-right align-middle font-mono text-xs tabular-nums text-zinc-400 sm:table-cell">
                          {formatTime(al.timestamp, lang)}
                        </td>
                        <td className="px-2 py-2.5 text-right align-middle">
                          <CaretDown
                            size={13}
                            aria-hidden
                            className={`ml-auto text-zinc-500 transition-transform group-hover:text-zinc-400 ${isSelected ? 'rotate-180' : ''}`}
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-zinc-800 px-4 py-2 text-[11px] text-zinc-500">
              {historyMode ? dict.alerts.showingPage(visible.length) : dict.alerts.showingLive(visible.length, alerts.length)}
            </p>
          </div>

          {selected && (
            <motion.aside
              key={alertKey(selected)}
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              aria-label={dict.alerts.detailAria}
              className="panel min-w-0"
            >
              <AlertDetail alert={selected} onClose={() => selectAlert(null)} onAnalyze={onAnalyze} onHost={onHost} onOpenIncident={onOpenIncident} />
            </motion.aside>
          )}
        </div>
        </>
      )}
      <LiveAnnouncer message={announcement} />
    </section>
  )
}

/**
 * Severity strip of the live window: count, share and a one-click
 * severity lens (the same filter as the select; a second click clears).
 */
function SeverityStrip({ alerts, active, onToggle }: { alerts: SfAlert[]; active: SeverityFilter; onToggle: (sev: Severity) => void }) {
  const { dict } = useI18n()
  const counts = severityCounts(alerts)
  const total = alerts.length
  return (
    <div role="group" aria-label={dict.alerts.stripAria} className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
      {SEVERITIES.map((sev) => {
        const pressed = active === sev
        return (
          <button
            key={sev}
            type="button"
            aria-pressed={pressed}
            onClick={() => onToggle(sev)}
            title={pressed ? dict.alerts.stripTitleOff : dict.alerts.stripTitleOn}
            className={`panel min-w-0 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              pressed ? 'border-primary/50 bg-primary-tint/[0.08]' : 'hover:border-zinc-700'
            }`}
          >
            <span className="flex items-center gap-1.5 text-xs text-zinc-400">
              <SeverityIcon severity={sev} size={13} />
              {dict.alerts.sevLabels[sev]}
            </span>
            <span className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-xl font-semibold text-zinc-50">{counts[sev]}</span>
              <span className="text-[11px] tabular-nums text-zinc-500">{total ? Math.round((counts[sev] / total) * 100) : 0} %</span>
            </span>
            <Meter className="mt-2" value={counts[sev]} max={Math.max(1, total)} color={SEV_COLOR[sev]} />
          </button>
        )
      })}
    </div>
  )
}

/** Header + actions of the detail panel (full mode). */
function AlertDetail({
  alert,
  onClose,
  onAnalyze,
  onHost,
  onOpenIncident,
}: {
  alert: SfAlert
  onClose: () => void
  onAnalyze?: (alert: SfAlert) => void
  onHost?: (host: string) => void
  onOpenIncident?: (id: string) => void
}) {
  const { dict, lang } = useI18n()
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div className="min-w-0">
          <SeverityBadge severity={alert.severity} />
          <h3 className="mt-2 truncate text-sm font-medium text-zinc-100" title={alert.rule_name}>
            {alert.rule_name}
          </h3>
          <p className="mt-0.5 font-mono text-[11px] text-zinc-500">{formatDateTime(alert.timestamp, lang)}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={dict.alerts.closeDetailAria}
          className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CaretDown size={14} aria-hidden className="rotate-180" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-3.5">
        <AlertDetailBody alert={alert} onAnalyze={onAnalyze} onHost={onHost} onOpenIncident={onOpenIncident} />
      </div>
    </div>
  )
}

/** Every field the engine attached to the alert, shared by both modes. */
export function AlertDetailBody({ alert, onAnalyze, onHost, onOpenIncident }: { alert: SfAlert; onAnalyze?: (alert: SfAlert) => void; onHost?: (host: string) => void; onOpenIncident?: (id: string) => void }) {
  const { dict } = useI18n()
  const attackTags = (alert.tags ?? []).filter((t) => t.startsWith('attack.'))
  const otherTags = (alert.tags ?? []).filter((t) => !t.startsWith('attack.'))
  const enrichmentEntries = Object.entries(alert.enrichment ?? {})

  return (
    <div className="min-w-0">
      {alert.message && (
        <div className="mb-4 border-l-2 border-zinc-700 pl-3">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.ruleMessage}</p>
          <p className="mt-1 text-sm leading-relaxed text-zinc-300">{alert.message}</p>
        </div>
      )}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-2">
        <Detail label={dict.alerts.labels.host} value={alert.host} mono />
        <Detail label={dict.alerts.labels.user} value={alert.user ?? dict.alerts.nd} mono />
        <Detail label={dict.alerts.labels.source} value={alert.source ?? dict.alerts.sourceNotDeclared} mono />
        <Detail label={dict.alerts.labels.eventType} value={alert.event_type} mono />
        <Detail label={dict.alerts.labels.eventId} value={alert.event_id} mono />
        <Detail label={dict.alerts.labels.ruleId} value={alert.rule_id} mono />
        <Detail label={dict.alerts.labels.matchedOn} value={alert.matched_on.join(', ') || dict.alerts.nd} mono />
      </dl>

      <AlertGraph alert={alert} />

      {(attackTags.length > 0 || otherTags.length > 0) && (
        <div className="mt-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.tagsHeading}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {attackTags.map((t) => (
              <span key={t} className="rounded-md border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                {t}
              </span>
            ))}
            {otherTags.map((t) => (
              <span key={t} className="rounded-md border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
                {t}
              </span>
            ))}
            {alert.notify && (
              <span className="flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-400">
                <BellRinging size={11} weight="fill" aria-hidden />
                {dict.alerts.notifyChip}
              </span>
            )}
          </div>
        </div>
      )}

      {alert.actions && alert.actions.length > 0 && (
        <div className="mt-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.actionsHeading}</p>
          <ul className="mt-1.5 space-y-1">
            {alert.actions.map((a) => (
              <li key={a} className="font-mono text-xs text-zinc-400">
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      {alert.network && <div className="mt-4 min-w-0"><p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.flowHeading}</p><p className="mt-1 break-all font-mono text-xs text-zinc-300">{alert.network.protocol ?? '?'} · {alert.network.source_ip ?? '?'}:{alert.network.source_port ?? '?'} → {alert.network.destination_ip ?? '?'}:{alert.network.destination_port ?? '?'}</p></div>}
      {Object.keys(alert.attributes ?? {}).length > 0 && <div className="mt-4 min-w-0"><p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.attributesHeading}</p><p className="mt-1 text-xs text-zinc-500">{dict.alerts.attributesProse}</p><dl className="mt-2 divide-y divide-zinc-800 rounded-md border border-zinc-800">{Object.entries(alert.attributes ?? {}).map(([key, value]) => <div key={key} className="grid min-w-0 grid-cols-1 gap-1 p-2 sm:grid-cols-[minmax(0,120px)_minmax(0,1fr)]"><dt className="break-all font-mono text-[10px] text-zinc-500">{key}</dt><dd className="whitespace-pre-wrap break-all font-mono text-[11px] text-zinc-300">{value}</dd></div>)}</dl></div>}
      {enrichmentEntries.length > 0 && (
        <div className="mt-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.enrichmentHeading}</p>
          <dl className="mt-1.5 divide-y divide-zinc-800/80 rounded-md border border-zinc-800">
            {enrichmentEntries.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[130px_1fr] gap-3 px-2.5 py-1.5">
                <dt className="truncate font-mono text-[11px] text-zinc-500" title={k}>{k}</dt>
                <dd className="break-all font-mono text-[11px] text-zinc-300" title={v}>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {onAnalyze && (
        <div className="mt-5">
          <Button size="sm" onClick={() => onAnalyze(alert)} className="gap-1.5 rounded-md">
            <Sparkle size={14} weight="fill" aria-hidden />
            {dict.alerts.analyzeWithAi}
          </Button>
        </div>
      )}

      <TriagePanel alert={alert} />
      <AssignPanel alert={alert} />
      <AlertQuickActions alert={alert} onHost={onHost} onOpenIncident={onOpenIncident} />
      <ForensicPanel alertId={alert.id} />
      <ReportPanel alert={alert} />
    </div>
  )
}

/** Neighbourhood of the alert: rule, host, user, process chain, destination. */
function AlertGraph({ alert }: { alert: SfAlert }) {
  const { events } = useEngine()
  const { dict } = useI18n()
  const graph = useMemo(() => buildAlertGraph(alert, events), [alert, events])
  return (
    <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950/40 p-2">
      <p className="px-1 text-[11px] font-medium text-zinc-300">{dict.alerts.graphTitle}</p>
      <EntityGraphView graph={graph} height={250} ariaLabel={dict.alerts.graphAria(alert.rule_name, graph.nodes.length)} />
      <div className="px-1 pb-1"><GraphLegend graph={graph} /></div>
    </div>
  )
}

// Status chip: "new" is NOT rendered (a chip on every fresh alert would
// be noise - the absence of a chip IS the new state). The chip animates
// in on mount because it mounting IS the state change: a triage decision
// just landed through the alert_lifecycle stream (MOTION 3). Static
// under prefers-reduced-motion.
function StatusChip({ status }: { status?: SfAlertStatus }) {
  const reduce = useReducedMotion()
  const { dict } = useI18n()
  const reveal = reduce ? {} : { initial: { opacity: 0, scale: 0.85 }, animate: { opacity: 1, scale: 1 } }
  if (status === 'acknowledged') {
    return (
      <motion.span
        {...reveal}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        className="flex shrink-0 origin-left items-center gap-1 rounded-md border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[10px] text-sky-300"
      >
        <Eye size={11} weight="fill" aria-hidden />
        {dict.alerts.chipAcknowledged}
      </motion.span>
    )
  }
  if (status === 'closed') {
    return (
      <motion.span
        {...reveal}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        className="flex shrink-0 origin-left items-center gap-1 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[10px] text-emerald-300"
      >
        <CheckCircle size={11} weight="fill" aria-hidden />
        {dict.alerts.chipClosed}
      </motion.span>
    )
  }
  return null
}

// Triage actions (r6): reconocer / cerrar / reabrir with an optional
// note. The POST travels console -> engine proxy -> engine API; the row
// AND this panel re-render from the same patched alert (the lifecycle
// SSE frame is the single source of truth), so only the in-flight and
// error states are tracked locally.
function TriagePanel({ alert }: { alert: SfAlert }) {
  const { applyTriage } = useEngine()
  const { dict, lang } = useI18n()
  const status: SfAlertStatus = alert.status ?? 'new'
  const [noteDraft, setNoteDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function apply(next: SfAlertStatus) {
    if (!alert.id || busy) return
    setBusy(true)
    setError(null)
    const ack = await postAlertStatus({ alert_id: alert.id, status: next, note: noteDraft.trim(), by: 'consola' })
    setBusy(false)
    if (!ack.ok) {
      setError(ack.error)
      return
    }
    if (ack.entry) applyTriage(ack.entry)
    setNoteDraft('')
  }

  return (
    <div className="mt-5 rounded-md border border-zinc-800 bg-zinc-950/60 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.lifecycleHeading}</p>
        <p className="font-mono text-[10px] text-zinc-500">
          {alert.id ? `id ${alert.id}` : dict.alerts.noEngineId}
          {alert.status_by ? ` · ${alert.status_by}` : ''}
          {alert.status_at ? ` · ${formatTime(alert.status_at, lang)}` : ''}
        </p>
      </div>
      {alert.status_note && status !== 'new' && (
        <p className="mb-2 border-l-2 border-zinc-700 pl-2 text-xs leading-relaxed text-zinc-300">{alert.status_note}</p>
      )}
      <Input
        value={noteDraft}
        onChange={(e) => setNoteDraft(e.target.value)}
        maxLength={2000}
        placeholder={dict.alerts.notePlaceholder}
        aria-label={dict.alerts.noteAria}
        className="mb-2 h-8 rounded-md border-zinc-800 bg-zinc-900 font-mono text-xs text-zinc-200 placeholder:text-zinc-500"
      />
      {!alert.id ? (
        <p className="text-[11px] text-zinc-500">
          {dict.alerts.noIdProse}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {status === 'new' && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => apply('acknowledged')} className="gap-1.5 rounded-md">
              {busy ? <CircleNotch size={13} className="animate-spin" aria-hidden /> : <Eye size={13} aria-hidden />}
              {dict.alerts.acknowledge}
            </Button>
          )}
          {status !== 'closed' && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => apply('closed')} className="gap-1.5 rounded-md">
              {busy ? <CircleNotch size={13} className="animate-spin" aria-hidden /> : <XCircle size={13} aria-hidden />}
              {dict.alerts.close}
            </Button>
          )}
          {status === 'closed' && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => apply('new')} className="gap-1.5 rounded-md">
              {busy ? <CircleNotch size={13} className="animate-spin" aria-hidden /> : <ArrowCounterClockwise size={13} aria-hidden />}
              {dict.alerts.reopen}
            </Button>
          )}
          {status === 'new' && <span className="text-[10px] text-zinc-500">{dict.alerts.noDecisions}</span>}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 rounded-md border border-red-400/30 bg-red-400/10 px-2 py-1.5 text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  )
}

// Assignment block of the detail panel (TEAM-3/C-2): who owns the triage
// now, who assigned it and when, and the one-click moves — take it
// yourself, hand it to another analyst (dialog), or release it. The row
// and this panel re-render from the same patched alert: the assign
// ack entry and the alert_lifecycle SSE frame travel through the same
// applyAlertLifecycle merge, so only the in-flight and error states are
// tracked locally.
function AssignPanel({ alert }: { alert: SfAlert }) {
  const { applyTriage } = useEngine()
  const { dict, lang } = useI18n()
  const me = useConsoleUser()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)

  // In accounts mode the write is signed with the session account, the
  // same identity the engine proxy stamps on triage; open/token mode
  // keeps the shared 'consola' signer.
  const by = me.mode === 'users' ? me.name : 'consola'

  async function run(assignee: string) {
    if (!alert.id || busy) return
    setBusy(true)
    setError(null)
    const ack = await postAlertAssign({ alert_id: alert.id, assignee, by })
    setBusy(false)
    if (!ack.ok) {
      setError(ack.error)
      return
    }
    applyTriage(ack.entry)
  }

  return (
    <div className="mt-5 rounded-md border border-zinc-800 bg-zinc-950/60 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] uppercase tracking-wider text-zinc-500">{dict.alerts.assignHeading}</p>
        {alert.assignee && alert.assigned_at && (
          <p className="font-mono text-[10px] text-zinc-500">{formatDateTime(alert.assigned_at, lang)}</p>
        )}
      </div>
      {alert.assignee ? (
        <p className="mb-2 text-xs leading-relaxed text-zinc-300">
          {dict.alerts.assigneeLine(alert.assignee, alert.assigned_by ?? dict.alerts.nd, alert.assigned_at ? formatDateTime(alert.assigned_at, lang) : dict.alerts.nd)}
        </p>
      ) : (
        <p className="mb-2 text-xs leading-relaxed text-zinc-500">{dict.alerts.unassignedProse}</p>
      )}
      {!alert.id ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {alert.assignee ? (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog(true)} className="gap-1.5 rounded-md">
                {busy ? <CircleNotch size={13} className="animate-spin" aria-hidden /> : <UserPlus size={13} aria-hidden />}
                {dict.alerts.reassign}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('')} className="gap-1.5 rounded-md">
                <X size={13} aria-hidden />
                {dict.alerts.unassign}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(me.name)} className="gap-1.5 rounded-md">
                {busy ? <CircleNotch size={13} className="animate-spin" aria-hidden /> : <UserPlus size={13} aria-hidden />}
                {dict.alerts.assignMine}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog(true)} className="gap-1.5 rounded-md">
                <UserCircle size={13} aria-hidden />
                {dict.alerts.assignOther}
              </Button>
            </>
          )}
        </div>
      )}
      {dialog && <AssignDialog alerts={[alert]} onClose={() => setDialog(false)} />}
      {error && (
        <p role="alert" className="mt-2 rounded-md border border-red-400/30 bg-red-400/10 px-2 py-1.5 text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  )
}

// Row chip of the current owner: a quiet pill so an assigned queue reads
// at a glance; the detail panel carries the full audit line.
function AssignChip({ who }: { who: string }) {
  const { dict } = useI18n()
  return (
    <span
      className="inline-flex max-w-[8.5rem] shrink-0 items-center gap-1 rounded-md border border-primary/20 bg-primary-tint/[0.08] px-1.5 py-0.5 text-[10px] text-primary-soft"
      title={dict.alerts.assignChipTitle(who)}
    >
      <UserCircle size={10} weight="fill" aria-hidden />
      <span className="truncate">{who}</span>
    </span>
  )
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</dt>
      <dd className={`mt-0.5 truncate text-zinc-300 ${mono ? 'font-mono text-[11px]' : ''}`} title={value}>
        {value}
      </dd>
    </div>
  )
}
