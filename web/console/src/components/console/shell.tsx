'use client'

import { describeTelemetrySources } from '@/lib/telemetry-source'

// Console shell: fixed sidebar on desktop, top bar plus horizontal nav
// on mobile (explicit collapse). The topbar carries the only status dot
// of the chrome: it reflects the real engine connection state.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { useEntrance } from '@/components/reactbits/entrance'
import { ActivityIcon, BatteryCharging, ChatsCircle, Database, Desktop, DeviceMobile, Files, Flask, FlowArrow, FolderOpen, Gauge, Gear, Keyboard, Lightning, ListMagnifyingGlass, MagnifyingGlass, Prohibit, RocketLaunch, ShieldCheck, SpeakerHigh, SquaresFour, TreeStructure, Warning, CornersOut } from '@phosphor-icons/react'
import { useEngine } from '@/components/providers/engine-provider'
import { BlurText } from '@/components/reactbits/blur-text'
import { ShinyText } from '@/components/reactbits/shiny-text'
import { DotGridLayer } from '@/components/reactbits/dot-grid'
import { DecryptedText } from '@/components/reactbits/decrypted-text'
import { BrandMark } from './brand-mark'
import { Dashboard, type ConsoleView, type HuntLens } from './dashboard'
import { LiveFeed } from './live-feed'
import { AlertsView } from './alerts-view'
import { DetectionHub } from './detection-hub'
import { IncidentsView } from './incidents-view'
import { HostsView } from './hosts-view'
import { useIncidents } from '@/components/providers/incidents-provider'
import { useFleet } from '@/components/providers/fleet-provider'
import { RespondView } from './respond-view'
import { PlatformStatusView } from './platform-status'
import { AnalystPanel } from './analyst-panel'
import { ShortcutsHelp, type ShortcutHelpRow } from './shortcuts-help'
import { CommandPalette } from './command-palette'
import { NotifyMenu } from './critical-notifier'
import { NocMode } from './noc-mode'
import { DetectorsMenu } from './detectors-menu'
import { ReadOnlyBanner, UserChip } from './user-session'
import { OnboardingWizard } from './onboarding-wizard'
import { readDismissed, shouldAutoOpen } from '@/lib/onboarding'
import { ThemeToggle } from './theme-toggle'
import { ReportsView } from './reports-view'
import { DbQueryView } from './db-query-view'
import { DirectoryView } from './directory-view'
import { SettingsView } from './settings-view'
import { buildConsoleCommands, buildDestinations, type ConsoleCommand } from '@/lib/console-commands'
import { useI18n } from '@/components/providers/i18n-provider'
import { LanguageToggle } from './language-toggle'
import { formatUptime, type EngineStats, type SfAlert } from '@/lib/console-types'
import { buildIncidentAnalysis, type PendingIncidentAnalysis } from '@/lib/incident-analysis'
import { writeScenarioLensToSearch, writeReportLensToSearch, currentSearch, isDetectionView, pushOperatorState, readOperatorState, writeAlertLens, writeHostToSearch, writeIncidentToSearch, writeRulesToSearch, writeViewToSearch } from '@/lib/url-state'
import {
  SHORTCUT_ARM_MS,
  SHORTCUT_PREFIX,
  isHelpToggleKey,
  isKeyboardScope,
  isPaletteToggleKey,
  isTypingTarget,
  resolveShortcut,
  shortcutHintFor,
  shortcutRows,
} from '@/lib/keyboard-nav'
import { useAnalystChannel } from '@/components/providers/socket-provider'
import { writeTriageDestination, type TriageTarget } from '@/lib/operations'
import { areaColor, areaOf, areaSelection } from '@/lib/areas'

const NAV_ICONS: Record<ConsoleView, React.ElementType> = {
  panel: SquaresFour, estado: Gauge, flujo: ActivityIcon, alertas: Warning, incidentes: FolderOpen, equipos: Desktop, informes: Files,
  consulta: Database,
  reglas: ShieldCheck, cadenas: FlowArrow, inteligencia: ListMagnifyingGlass, supresiones: Prohibit, probador: Flask,
  ruido: SpeakerHigh, simulacion: BatteryCharging,
  directorio: TreeStructure,
  respuesta: Lightning, analista: ChatsCircle, ajustes: Gear,
}
const isCurrent = (id: ConsoleView, view: ConsoleView) => (id === 'reglas' ? isDetectionView(view) : id === view)

export function ConsoleShell() {
  const { status, stats, alerts, events, suppressions, sequences, rules, endpoint, refresh, refreshing } = useEngine()
  const { status: analystStatus } = useAnalystChannel()
  const { incidents } = useIncidents()
  const openIncidents = incidents.filter((i) => i.status !== 'closed').length
  const { fleet, enroll, loaded: fleetLoaded } = useFleet()
  const { dict } = useI18n()
  const silentHosts = fleet?.silent ?? 0
  const [view, setViewState] = useState<ConsoleView>('panel')
  const [helpOpen, setHelpOpen] = useState(false)
  const [nocOpen, setNocOpen] = useState(false)
  const closeNoc = useCallback(() => setNocOpen(false), [])
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const helpOpenRef = useRef(false)
  const paletteOpenRef = useRef(false)
  helpOpenRef.current = helpOpen
  paletteOpenRef.current = paletteOpen
  const nocOpenRef = useRef(false)
  nocOpenRef.current = nocOpen

  // Operator state in the URL (url-state.ts): the active view survives a
  // refresh, back/forward navigate between views and deep links open the
  // right section. The URL is read AFTER mount (never during render) so
  // the pre-rendered HTML always matches the default and hydration stays
  // quiet. Every view change pushes a history entry; popstate re-syncs.
  useEffect(() => {
    setViewState(readOperatorState(currentSearch()).view)
    const onPop = () => setViewState(readOperatorState(currentSearch()).view)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const setView = (next: ConsoleView) => {
    setViewState(next)
    if (readOperatorState(currentSearch()).view !== next) {
      pushOperatorState((search) => writeViewToSearch(search, next))
    }
  }

  // IDEA-11: offer the first-run assistant once, only on a genuinely
  // fresh install as the engine reports it (fleet and enrollment loaded,
  // no inventory hosts, none active) and while this browser has not
  // recorded a dismissal. The effect runs once that state is first
  // observable; it never re-opens on later data changes.
  const offeredRef = useRef(false)
  useEffect(() => {
    if (offeredRef.current || status !== 'live' || !fleetLoaded) return
    offeredRef.current = true
    const facts = {
      engineLive: true,
      loaded: fleetLoaded,
      enroll: enroll
        ? {
            enabled: enroll.enabled,
            usableTokens: enroll.tokens.filter((t) => t.status === 'active').length,
            pendingHosts: enroll.hosts.filter((h) => h.state === 'pending').length,
            activeHosts: enroll.hosts.filter((h) => h.state === 'active').length,
          }
        : null,
      inventoryHosts: fleet ? fleet.hosts.length : null,
    }
    if (shouldAutoOpen(facts, readDismissed(window.localStorage))) setOnboardingOpen(true)
  }, [status, fleetLoaded, enroll, fleet])
  const openTriage = (target: TriageTarget) => {
    pushOperatorState((search) => writeTriageDestination(search, target))
    setViewState('alertas')
    requestAnimationFrame(() => document.getElementById('console-main')?.focus({ preventScroll: true }))
  }
  // Chart click-through: open the live alert queue with that lens.
  const openHunt = (lens: HuntLens) => {
    pushOperatorState((search) => writeViewToSearch(writeAlertLens(search, lens.sev ?? 'all', lens.q ?? '', 'all', 'live'), 'alertas'))
    setViewState('alertas')
    requestAnimationFrame(() => document.getElementById('console-main')?.focus({ preventScroll: true }))
  }
  const jump = (mutate: (search: string) => string, next: ConsoleView) => {
    pushOperatorState((search) => writeViewToSearch(mutate(search), next))
    setViewState(next)
    requestAnimationFrame(() => document.getElementById('console-main')?.focus({ preventScroll: true }))
  }
  const openHost = (host: string) => jump((search) => writeHostToSearch(search, host), 'equipos')
  const openIncident = (id: string) => jump((search) => writeIncidentToSearch(search, id), 'incidentes')
  const openAlert = (id: string) => jump((search) => writeAlertLens(search, 'all', '', 'all', 'live', id), 'alertas')
  const openRule = (id: string) => jump((search) => writeRulesToSearch(search, '', id), 'reglas')
  // SIM-3 click-through: a validated tactic cell opens the battery filtered by tactic
  const openScenarioTactic = (slug: string) => jump((search) => writeScenarioLensToSearch(search, slug), 'simulacion')
  // REP-4 hand-off: the case's own report in the engine catalog
  const openIncidentReport = (id: string) => jump((search) => writeReportLensToSearch(search, 'incident', '', id), 'informes')
  const hintTitle = (id: ConsoleView): string | undefined => {
    const hint = shortcutHintFor(id)
    return hint ? dict.badges.atajo(hint) : undefined
  }

  // Navigation in the operator's language (IDEA-10): labels, groups and
  // descriptions come from the active dictionary; icons and order stay
  // fixed. The palette catalogue follows the same dictionary.
  const nav = useMemo(() => buildDestinations(dict).map((item) => ({ ...item, icon: NAV_ICONS[item.id] })), [dict])
  // Sidebar and mobile nav: the detection tabs collapse into one
  // "Detección" entry (the palette and the help sheet keep every view).
  const sidebar = useMemo(
    () => nav.filter((item) => !isDetectionView(item.id) || item.id === 'reglas').map((item) =>
      item.id === 'reglas' ? { ...item, label: dict.chrome.detectionTab } : item,
    ),
    [nav, dict],
  )
  // Help sheet rows: the resolver's map (keys, ordered) zipped with the
  // nav labels/groups — both single sources of truth; flatMap drops a row
  // only if nav ever lacks a view (type-impossible today), so the sheet
  // can never advertise an unlabeled binding.
  const helpRows = useMemo(
    (): ShortcutHelpRow[] => shortcutRows().flatMap((row) => {
      const navItem = nav.find((item) => item.id === row.view)
      return navItem ? [{ key: row.key, label: navItem.label, group: navItem.group }] : []
    }),
    [nav],
  )
  const commands = useMemo(() => buildConsoleCommands(dict), [dict])

  // g-prefixed navigation (keyboard-nav.ts): 'g' arms a one-key buffer
  // that expires after SHORTCUT_ARM_MS, the next key jumps through the
  // SAME setView path as a click (URL and history stay consistent).
  // Typing targets (queues' search boxes, analyst note, selects) and
  // modifier chords are never hijacked. The ref mirrors setView so the
  // listener stays stable across renders.
  const navRef = useRef(setView)
  navRef.current = setView
  const armedRef = useRef(false)
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const clearPrefix = () => {
      armedRef.current = false
      if (armTimerRef.current) clearTimeout(armTimerRef.current)
      armTimerRef.current = null
    }
    const onKey = (e: KeyboardEvent) => {
      const wasArmed = armedRef.current
      clearPrefix()
      // NOC mode owns the keyboard while it is open.
      if (e.defaultPrevented || e.repeat || e.isComposing || nocOpenRef.current) return
      if (isPaletteToggleKey(e)) {
        if (paletteOpenRef.current || helpOpenRef.current || (!isTypingTarget(e.target) && !isKeyboardScope(e.target))) {
          e.preventDefault()
          setHelpOpen(false)
          setPaletteOpen((value) => !value)
        }
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return
      if (paletteOpenRef.current) return
      if (helpOpenRef.current) {
        if (isHelpToggleKey(e.key)) { e.preventDefault(); setHelpOpen(false) }
        return
      }
      if (isKeyboardScope(e.target)) return
      if (isHelpToggleKey(e.key)) {
        e.preventDefault()
        setHelpOpen(true)
        return
      }
      const result = resolveShortcut({ key: e.key, prefixed: wasArmed })
      if (result.action === 'navigate') { e.preventDefault(); navRef.current(result.view) }
      else if (result.action === 'arm') {
        armedRef.current = true
        armTimerRef.current = setTimeout(() => {
          armedRef.current = false
        }, SHORTCUT_ARM_MS)
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', clearPrefix)
    document.addEventListener('focusin', clearPrefix)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', clearPrefix)
      document.removeEventListener('focusin', clearPrefix)
      clearPrefix()
    }
  }, [])
  const reduce = useReducedMotion()

  const executeCommand = (command: ConsoleCommand) => {
    setPaletteOpen(false)
    if (command.kind === 'help') setHelpOpen(true)
    else if (command.kind === 'refresh') refresh()
    else if (command.kind === 'noc') setNocOpen(true)
    else if (command.kind === 'onboarding') setOnboardingOpen(true)
    else {
      setView(command.view)
      requestAnimationFrame(() => document.getElementById('console-main')?.focus({ preventScroll: true }))
    }
  }

  const telemetry = describeTelemetrySources(events)

  const [pendingAlert, setPendingAlert] = useState<SfAlert | null>(null)
  const [pendingIncident, setPendingIncident] = useState<PendingIncidentAnalysis | null>(null)

  const openInAnalyst = (al: SfAlert) => {
    setPendingAlert(al)
    setView('analista')
  }

  // Multi-alert hand-offs: the payload is built here from real case or
  // selection data (capped by the lib); the panel attaches the frozen
  // bundle of the most severe alert right before emitting.
  const openIncidentInAnalyst = (pending: PendingIncidentAnalysis) => {
    setPendingIncident(pending)
    setView('analista')
  }

  const openSelectionInAnalyst = (alerts: SfAlert[]) => {
    setPendingIncident({
      payload: buildIncidentAnalysis({ source: 'selection', alerts }),
      label: dict.chrome.selectionLabel,
    })
    setView('analista')
  }

  const statusColor = status === 'live' ? 'bg-emerald-500' : status === 'connecting' ? 'bg-amber-400' : 'bg-red-500'
  const statusText = status === 'live' ? dict.chrome.live : status === 'connecting' ? dict.chrome.connecting : dict.chrome.engineOffline
  const openAlerts = alerts.filter((a) => a.status !== 'closed')
  const openCritical = openAlerts.some((a) => a.severity === 'critical')
  const destination = nav.find((item) => item.id === view)
  const currentGroup = sidebar.find((item) => isCurrent(item.id, view))?.group

  return (
    <div className="relative min-h-[100dvh] bg-zinc-950 text-zinc-100">
      <a href="#console-main" className="sr-only z-50 rounded-md bg-primary-link px-4 py-2 text-sm text-zinc-950 focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        {dict.chrome.skipToContent}
      </a>
      {/* DotGrid (React Bits): fondo de toda la consola, reactivo al puntero
          con la misma contención y congelado bajo prefers-reduced-motion. */}
      <DotGridLayer />
      <div className="relative flex min-h-[100dvh] w-full flex-col lg:flex-row">
        <aside className="sidebar-shell theme-island-dark sticky top-0 hidden h-[100dvh] w-64 shrink-0 flex-col border-r border-white/[0.06] lg:flex">
          <BrandBlock live={status === 'live'} />
          <nav aria-label={dict.chrome.navLabel} className="mt-2 flex-1 overflow-y-auto px-3">
            <ul className="space-y-0.5">
              {sidebar.map((item, idx) => {
                const current = isCurrent(item.id, view)
                const area = areaOf(item.id)
                return (
                  <li key={item.id}>
                    {(idx === 0 || sidebar[idx - 1].group !== item.group) && (
                      <p className="kicker px-3 pb-1.5 pt-4 text-[10px] text-zinc-500">{item.group}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => setView(item.id)}
                      aria-current={current ? 'page' : undefined}
                      title={hintTitle(item.id)}
                      className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        current ? 'text-zinc-50' : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
                      }`}
                    >
                      {/* píldora activa con layoutId, en el tono del área de la
                          sección (lib/areas.ts): el resalte viaja entre secciones y
                          cambia de color. pointer-events-none: durante el vuelo del
                          spring nunca intercepta clicks de los vecinos. */}
                      {current && (
                        <motion.span
                          layoutId="nav-pill"
                          style={areaSelection(area)}
                          className="pointer-events-none absolute inset-0 rounded-lg border"
                          transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
                        />
                      )}
                      {current && (
                        <span aria-hidden style={{ background: areaColor(area) }} className="pointer-events-none absolute -left-3 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full" />
                      )}
                      <item.icon size={17} weight={current ? 'fill' : 'duotone'} aria-hidden style={{ color: areaColor(area) }} className="relative" />
                      <span className="relative">{item.label}</span>
                      {item.id === 'alertas' && openAlerts.length > 0 && (
                        <span
                          title={dict.badges.openAlerts(openAlerts.length, openCritical)}
                          className={`relative ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                            openCritical ? 'bg-red-500/15 text-red-300' : 'bg-zinc-800 text-zinc-300'
                          }`}
                        >
                          {openAlerts.length}
                        </span>
                      )}
                      {item.id === 'equipos' && silentHosts > 0 && (
                        <span title={dict.badges.silentHosts(silentHosts)} className="relative ml-auto rounded-md bg-red-500/15 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-red-300">
                          {silentHosts}
                        </span>
                      )}
                      {item.id === 'incidentes' && openIncidents > 0 && (
                        <span title={dict.badges.openIncidents(openIncidents)} className="relative ml-auto rounded-md bg-amber-400/15 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-amber-200">
                          {openIncidents}
                        </span>
                      )}
                      {item.id === 'reglas' && rules.length > 0 && (
                        <span className="relative ml-auto text-[11px] tabular-nums text-zinc-500">{rules.length}</span>
                      )}
                      {item.id === 'analista' && analystStatus !== 'live' && (
                        <span aria-hidden className="relative ml-auto h-1.5 w-1.5 rounded-full bg-zinc-600" title={dict.chrome.analystDown} />
                      )}
                      {item.id === 'supresiones' && suppressions.length > 0 && (
                        <span className="relative ml-auto text-[11px] tabular-nums text-zinc-500">{suppressions.length}</span>
                      )}
                      {item.id === 'cadenas' && sequences.length > 0 && (
                        <span className="relative ml-auto text-[11px] tabular-nums text-zinc-500">{sequences.length}</span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>
          <div className="space-y-3 px-4 pb-4 pt-3">
            <div className="panel px-3 py-3">
              <p className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                <span className="relative flex h-2 w-2" aria-hidden>
                  {status === 'live' ? (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />
                  ) : null}
                  <span aria-hidden className={`relative inline-flex h-2 w-2 rounded-full ${statusColor}`} />
                </span>
                {statusText}
                {stats && status === 'live' && (
                  <span className="ml-auto text-[11px] font-normal tabular-nums text-zinc-500">{formatUptime(stats.uptime_s)}</span>
                )}
              </p>
              <p className="mt-1.5 truncate font-mono text-[11px] text-zinc-500" title={endpoint}>{endpoint}</p>
              <p className="mt-0.5 truncate text-[11px] text-zinc-500" title={telemetry.label}>{telemetry.label}</p>
            </div>
            <p className="text-[11px] leading-relaxed text-zinc-500">
              {dict.chrome.dataHonesty}
            </p>
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="inline-flex items-center gap-1.5 rounded text-[11px] text-zinc-500 transition-colors hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Keyboard size={12} aria-hidden />
              {dict.chrome.shortcutsLine} <span className="font-mono">{SHORTCUT_PREFIX}·vista</span> · <span className="font-mono">?</span>
            </button>
            <button
              type="button"
              onClick={() => setOnboardingOpen(true)}
              className="inline-flex items-center gap-1.5 rounded text-[11px] text-zinc-500 transition-colors hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RocketLaunch size={12} aria-hidden />
              {dict.chrome.onboardingOpen}
            </button>
          </div>
        </aside>

        {/* Main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="glass sticky top-0 z-20 border-b border-white/[0.06]">
            <div className="flex min-h-16 items-center justify-between gap-3 px-4 py-2.5 lg:px-8">
              <div className="flex min-w-0 shrink-0 items-center gap-3 lg:shrink">
                <div className="flex items-center gap-2 lg:hidden">
                  <BrandRow />
                  {/* the phone view (app/clasica/movil): the same data, cards instead of tables */}
                  <a href="/clasica/movil" className="chip px-2 py-1 text-[11px] text-zinc-300 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <DeviceMobile size={13} aria-hidden /> {dict.chrome.mobileView}
                  </a>
                </div>
                <div className="hidden min-w-0 lg:block">
                  {/* the sign-in page's eyebrow: the section the view lives in */}
                  {currentGroup && <p style={{ color: areaColor(areaOf(view)) }} className="text-[10px] font-semibold uppercase leading-4 tracking-[0.14em]">{currentGroup}</p>}
                  {/* BlurText (React Bits): la entrada palabra a palabra marca el
                      cambio de vista; key={view} reinicia la secuencia. */}
                  <h1 className="truncate text-[15px] font-semibold tracking-tight text-zinc-50">
                    <BlurText key={view} text={dict.views[view].title} />
                  </h1>
                  {destination && <p className="truncate text-xs text-zinc-500">{destination.description}</p>}
                </div>
              </div>
              {/* Wraps instead of scrolling: the old overflow-x-auto hid the
                  last controls (detectors, clock) off the edge at every
                  laptop width from 1280 to 1536 px, with nothing showing
                  they were there. The search button stays compact until
                  its label fits next to everything else. */}
              <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setHelpOpen(false); setPaletteOpen(true) }}
                  aria-label={`${dict.chrome.openCommands} — ${dict.chrome.searchViewsCommands} Ctrl K`}
                  aria-haspopup="dialog"
                  aria-keyshortcuts="Control+k Meta+k"
                  title={dict.chrome.commandsTitle}
                  className="chip shrink-0 gap-2 px-2.5 py-1.5 text-zinc-400 transition-colors hover:border-primary/40 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[1700px]:min-w-[200px]"
                >
                  <MagnifyingGlass size={15} aria-hidden />
                  <span className="hidden text-xs min-[1700px]:inline">{dict.chrome.searchViewsCommands}</span>
                  {' '}
                  <kbd aria-hidden className="ml-auto hidden rounded border border-zinc-700 px-1 font-mono text-[10px] text-zinc-400 min-[1400px]:inline">Ctrl K</kbd>
                </button>
                <div className="chip shrink-0 whitespace-nowrap px-2.5 py-1.5">
                  <span className="relative flex h-2 w-2" aria-hidden>
                    {status === 'live' ? (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />
                    ) : null}
                    <span aria-hidden className={`relative inline-flex h-2 w-2 rounded-full ${statusColor}`} />
                  </span>
                  <span className="text-xs text-zinc-300">
                    {/* ShinyText (React Bits): el barrido solo corre con el motor
                        en vivo — comunica flujo activo, no decora. */}
                    {status === 'live' ? <ShinyText>{dict.chrome.live}</ShinyText> : statusText}
                  </span>
                  {telemetry.hasDemo && <span className="rounded bg-amber-400/10 px-1 text-[11px] text-amber-300" aria-label={dict.chrome.demoBadge}>demo</span>}
                </div>
                <UserChip />
                <NotifyMenu />
                <LanguageToggle />
                <ThemeToggle />
                <button
                  type="button"
                  onClick={() => setNocOpen(true)}
                  aria-label={dict.chrome.openNoc}
                  title={dict.chrome.nocTitle}
                  className="chip shrink-0 px-2 py-1.5 text-zinc-400 transition-colors hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CornersOut size={15} aria-hidden />
                </button>
                <WebhookChip stats={stats} />
                <DetectorsMenu stats={stats} onOpen={setView} />
                <UtcClock />
              </div>
            </div>
            <ReadOnlyBanner />
          </header>

          {/* Mobile nav: explicit collapse of the sidebar */}
          <nav aria-label={dict.chrome.navLabel} className="flex gap-1 overflow-x-auto border-b border-white/[0.06] px-3 py-2 lg:hidden">
            {sidebar.map((item) => {
              const current = isCurrent(item.id, view)
              const area = areaOf(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  aria-current={current ? 'page' : undefined}
                  title={hintTitle(item.id)}
                  style={current ? areaSelection(area) : undefined}
                  className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    current ? 'text-zinc-100' : 'border-transparent text-zinc-400'
                  }`}
                >
                  <item.icon size={14} weight={current ? 'fill' : 'duotone'} aria-hidden style={{ color: areaColor(area) }} />
                  {item.label}
                </button>
              )
            })}
          </nav>

          <main id="console-main" tabIndex={-1} data-area={areaOf(view)} className="area-aura flex-1 px-4 py-5 outline-none lg:px-8 lg:py-6">
            <div className="mx-auto w-full max-w-[1560px]">
              <AnimatedView viewKey={view}>
                {view === 'panel' && <Dashboard onAnalyze={openInAnalyst} onNavigate={setView} onTriage={openTriage} onHunt={openHunt} onHost={openHost} onScenarioTactic={openScenarioTactic} />}
                {view === 'estado' && <PlatformStatusView />}
                {view === 'flujo' && <LiveFeed />}
                {view === 'alertas' && <AlertsView onAnalyze={openInAnalyst} onAnalyzeGroup={openSelectionInAnalyst} onHost={openHost} onOpenIncident={openIncident} />}
                {view === 'incidentes' && <IncidentsView onHost={openHost} onOpenAlert={openAlert} onAnalyze={openIncidentInAnalyst} onOpenEngineReport={openIncidentReport} />}
                {view === 'equipos' && <HostsView onHunt={(q) => openHunt({ q })} onOpenAlert={openAlert} onOpenIncident={openIncident} />}
                {view === 'directorio' && <DirectoryView />}
                {view === 'informes' && <ReportsView />}
                {view === 'consulta' && <DbQueryView />}
                {isDetectionView(view) && <DetectionHub tab={view} onTab={setView} onOpenRule={openRule} />}
                {view === 'respuesta' && <RespondView />}
                {view === 'analista' && (
                  <AnalystPanel
                    pendingAlert={pendingAlert}
                    clearPending={() => setPendingAlert(null)}
                    pendingIncident={pendingIncident}
                    clearPendingIncident={() => setPendingIncident(null)}
                  />
                )}
                {view === 'ajustes' && <SettingsView onNavigate={setView} onOpenOnboarding={() => setOnboardingOpen(true)} />}
              </AnimatedView>
            </div>
          </main>

          <footer className="border-t border-white/[0.06] px-4 py-3 lg:px-8">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
              <span>{dict.chrome.footerProduct}</span>
              <span aria-hidden>·</span>
              <span>{dict.chrome.footerTagline}</span>
            </p>
          </footer>
        </div>
      </div>
      <ShortcutsHelp open={helpOpen} rows={helpRows} onClose={() => setHelpOpen(false)} />
      {paletteOpen && <CommandPalette open refreshing={refreshing} commands={commands} onClose={() => setPaletteOpen(false)} onExecute={executeCommand} />}
      {nocOpen && <NocMode onClose={closeNoc} />}
      <OnboardingWizard open={onboardingOpen} onClose={() => setOnboardingOpen(false)} />
    </div>
  )
}

/** Wall clock in UTC (the timezone incident timelines are written in). */
function UtcClock() {
  const { dict } = useI18n()
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    setNow(new Date())
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  if (!now) return null
  return (
    <span className="chip hidden shrink-0 whitespace-nowrap px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-zinc-400 min-[1800px]:flex" title={dict.chrome.utcTitle}>
      {/* text-zinc-500: the AA-remapped hint tier (PUL-B axe round) — raw
          zinc-600 is 2.6:1 here and this label is real text on wide screens */}
      <span className="text-zinc-500">UTC</span>
      {now.toISOString().slice(11, 19)}
    </span>
  )
}

/**
 * Webhook delivery chip, fed by the engine's own counters
 * (/api/stats -> hub -> this chip). Honest by design:
 * - hidden while there is zero traffic (connector disabled or idle):
 *   an all-green chip for a disabled feature would be a lie;
 * - green only when every delivery attempt succeeded;
 * - red as soon as something failed or was dropped, with the counts
 *   on display so the operator knows the SIEM is missing alerts.
 */
function WebhookChip({ stats }: { stats: EngineStats | null }) {
  const { dict } = useI18n()
  // mode is hub-only: with direct engine telemetry the chip shows whenever
  // the engine reports webhook counters (they are real either way).
  if (!stats || (stats.mode && stats.mode !== 'engine')) return null
  const { webhook_sent: sent, webhook_failed: failed, webhook_dropped: dropped } = stats
  const total = sent + failed + dropped
  if (total === 0) return null
  const healthy = failed === 0 && dropped === 0
  return (
    <div
      title={
        healthy
          ? dict.badges.webhookOk(sent)
          : dict.badges.webhookBad(failed, dropped, sent)
      }
      className={`chip hidden whitespace-nowrap px-2.5 py-1.5 font-mono text-[11px] xl:flex ${
        healthy ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-red-400/40 bg-red-400/10 text-red-300'
      }`}
    >
      <span aria-hidden>{healthy ? '✓' : '✕'}</span>
      <span>
        webhook {sent}
        {failed > 0 && <span> / {dict.badges.webhookErr(failed)}</span>}
        {dropped > 0 && <span> / {dict.badges.webhookDropped(dropped)}</span>}
      </span>
    </div>
  )
}

function BrandBlock({ live }: { live: boolean }) {
  return (
    <div className="px-5 pb-2 pt-5">
      <div className="flex items-center gap-3">
        <BrandMark size={38} live={live} className="shrink-0" />
        <span className="min-w-0 leading-tight">
          <span className="block text-[15px] font-semibold tracking-tight text-zinc-50">bluetardigrade</span>
          {/* DecryptedText (React Bits): la etiqueta se descodifica una vez
              al montar; gesto temático y contenido, cero ruido después. */}
          <DecryptedText text="Security Operations" className="mt-0.5 block text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500" />
        </span>
      </div>
      <div aria-hidden className="mt-4 h-px bg-gradient-to-r from-primary/35 via-[var(--hairline)] to-transparent" />
    </div>
  )
}

function BrandRow() {
  return (
    <div className="flex items-center gap-2">
      <BrandMark size={26} />
      <span className="text-sm font-semibold tracking-tight text-zinc-100">bluetardigrade</span>
    </div>
  )
}

/** Cross-fade between views (state transition, nothing decorative). The
 *  first render never animates (useEntrance: the server cannot know the
 *  reduced-motion preference); later view changes cross-fade unless the
 *  user asked for reduced motion. */
function AnimatedView({ viewKey, children }: { viewKey: string; children: React.ReactNode }) {
  const initial = useEntrance({ opacity: 0, y: 6 })
  return (
    <motion.div
      key={viewKey}
      initial={initial}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  )
}
