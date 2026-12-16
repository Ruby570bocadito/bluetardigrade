'use client'

// v2 shell: the section rail with its counts (open alerts, open cases,
// silent sensors), the top bar (command palette, live state and a demo
// badge when the window holds simulated events, the clock in local time
// or UTC, language, way back to the classic console), the keyboard layer
// and the content area.
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import { MotionConfig } from 'motion/react'
import {
  ArrowSquareOut,
  ArrowUpRight,
  Briefcase,
  ChartBar,
  Crosshair,
  Desktop,
  FileText,
  GearSix,
  House,
  Lightning,
  MagnifyingGlass,
  Pulse,
  Siren,
  TreeStructure,
  type IconProps,
} from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEngine } from '@/components/providers/engine-provider'
import { useFleet } from '@/components/providers/fleet-provider'
import { useIncidents } from '@/components/providers/incidents-provider'
import type { Dict } from '@/lib/i18n'
import { V2_SECTIONS } from '@/lib/v2/palette-model'
import { railCounts } from '@/lib/v2/rail-model'
import { clockParts, demoInWindow, readClockUtc, writeClockUtc } from '@/lib/v2/shell-model'
import { CommandLayer, PaletteButton } from './command-layer'
import { CriticalAlerts } from './critical-alerts'
import { TardigradeMark } from './logo'
import { useNow } from './use-now'

type SectionId = keyof Dict['v2']['nav']

type Section = { id: SectionId; href: string; icon: ComponentType<IconProps>; ready?: boolean }

const ICONS: Record<SectionId, ComponentType<IconProps>> = {
  inicio: House,
  alertas: Siren,
  incidentes: Briefcase,
  investigar: MagnifyingGlass,
  equipos: Desktop,
  directorio: TreeStructure,
  deteccion: Crosshair,
  respuesta: Lightning,
  informes: FileText,
  analitica: ChartBar,
  plataforma: Pulse,
  ajustes: GearSix,
}

// one list of sections for the rail, the palette and the keyboard chords
const SECTIONS: readonly Section[] = V2_SECTIONS.map((s) => ({ id: s.id, href: s.href, icon: ICONS[s.id], ready: true }))

type Badge = { n: number; tone: 'danger' | 'warn' | 'muted'; label: string }

function Rail({ current }: { current: SectionId }) {
  const { dict } = useI18n()
  const t = dict.v2
  const { alerts, status } = useEngine()
  const fleet = useFleet()
  const cases = useIncidents()
  const counts = railCounts({
    alerts,
    engineDown: status === 'down',
    cases: cases.available ? cases.incidents : null,
    silent: fleet.available && fleet.fleet ? fleet.fleet.silent : null,
  })
  const badgeOf = (id: SectionId): Badge | null => {
    if (id === 'alertas' && counts.alerts > 0) return { n: counts.alerts, tone: counts.critical ? 'danger' : 'muted', label: dict.badges.openAlerts(counts.alerts, counts.critical) }
    if (id === 'incidentes' && counts.cases) return { n: counts.cases, tone: 'warn', label: dict.badges.openIncidents(counts.cases) }
    if (id === 'equipos' && counts.silent) return { n: counts.silent, tone: 'danger', label: dict.badges.silentHosts(counts.silent) }
    return null
  }
  return (
    <nav className="v2-rail" aria-label={t.railAria}>
      <a className="v2-brand" href="/" aria-label={t.brandAria}>
        <TardigradeMark size={30} />
        <span className="v2-brand-name">bluetardigrade</span>
      </a>
      <div className="v2-nav">
        {SECTIONS.map(({ id, href, icon: Icon, ready }) => {
          const label = t.nav[id]
          const badge = badgeOf(id)
          return (
            <a
              key={id}
              href={href}
              className="v2-nav-item"
              aria-current={id === current ? 'page' : undefined}
              title={badge ? `${label} · ${badge.label}` : ready ? label : t.navClassicTitle(label)}
            >
              <Icon weight={id === current ? 'fill' : 'regular'} aria-hidden="true" />
              <span className="v2-nav-label">{label}</span>
              {badge && (
                <span className="v2-nav-badge" data-tone={badge.tone}>
                  <span aria-hidden="true">{badge.n > 99 ? '99+' : badge.n}</span>
                  <span className="v2-sr-only">{badge.label}</span>
                </span>
              )}
              {!ready && (
                <>
                  <ArrowUpRight className="v2-nav-classic" aria-hidden="true" />
                  <span className="v2-sr-only">({t.classicBadge})</span>
                </>
              )}
            </a>
          )
        })}
      </div>
    </nav>
  )
}

function LiveState() {
  const { dict } = useI18n()
  const { status, events } = useEngine()
  const t = dict.v2.topbar
  const text = status === 'live' ? t.live : status === 'down' ? t.offline : t.connecting
  // simulator or benchmark events in the window are said, never passed off as telemetry
  const demo = useMemo(() => demoInWindow(events), [events])
  return (
    <>
      <span className="v2-live" data-state={status} role="status">
        <span className="v2-live-dot" aria-hidden="true" />
        {text}
      </span>
      {demo && (
        <span className="v2-demo" title={dict.chrome.demoBadge}>
          <span aria-hidden="true">{t.demo}</span>
          <span className="v2-sr-only">{dict.chrome.demoBadge}</span>
        </span>
      )}
    </>
  )
}

function Clock() {
  const { dict, lang } = useI18n()
  const t = dict.v2.topbar
  const now = useNow(1000)
  const [utc, setUtc] = useState(false)
  useEffect(() => setUtc(readClockUtc(window.localStorage)), [])
  const parts = now === null ? null : clockParts(now, lang, utc)
  const toggle = () => {
    setUtc(!utc)
    writeClockUtc(window.localStorage, !utc)
  }
  return (
    <button type="button" className="v2-clock" aria-pressed={utc} title={utc ? t.clockToLocal : t.clockToUtc} onClick={toggle}>
      <time dateTime={now === null ? undefined : new Date(now).toISOString()}>
        <span className="v2-sr-only">{utc ? t.clockAriaUtc : t.clockAria}: </span>
        <span className="v2-clock-date">{parts?.date ?? ''}</span>
        {utc && <span className="v2-clock-zone">UTC</span>}
        {parts?.time ?? '--:--:--'}
      </time>
    </button>
  )
}

function LanguageSwitch() {
  const { lang, dict, setLang } = useI18n()
  const next = lang === 'es' ? 'en' : 'es'
  const label = lang === 'es' ? dict.lang.toEn : dict.lang.toEs
  return (
    <button type="button" className="v2-btn" onClick={() => setLang(next)} aria-label={`${label} ${next.toUpperCase()}`} title={label}>
      {next.toUpperCase()}
    </button>
  )
}

export function V2Shell({ current, title, children }: { current: SectionId; title: string; children: ReactNode }) {
  const { dict } = useI18n()
  return (
    <MotionConfig reducedMotion="user">
      <div className="v2">
        <CriticalAlerts />
        <CommandLayer />
        <a className="v2-skip" href="#v2-content">
          {dict.v2.skip}
        </a>
        <div className="v2-layout">
          <Rail current={current} />
          <div className="v2-main">
            <header className="v2-topbar">
              <h1 className="v2-title">{title}</h1>
              <LiveState />
              <div className="v2-topbar-spacer" />
              <PaletteButton />
              <Clock />
              <LanguageSwitch />
              <a className="v2-btn v2-hide-sm" href="/clasica">
                <ArrowSquareOut aria-hidden="true" />
                {dict.v2.topbar.classic}
              </a>
            </header>
            <main id="v2-content" className="v2-content" tabIndex={-1}>
              {children}
            </main>
          </div>
        </div>
      </div>
    </MotionConfig>
  )
}
