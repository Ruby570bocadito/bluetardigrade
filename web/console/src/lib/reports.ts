// REP-1 report surfaces (engine part A by Implementación A): the catalog
// (GET /api/reports) and one report (GET /api/reports/{kind}) in JSON or
// CSV. The console renders the picker from the catalog — kinds the engine
// cannot compute today simply do not appear — and downloads exactly the
// bytes the engine serves (the CSV carries the engine's own formula
// escaping; the console never re-serializes report data).

import { engineCall, type EngineResult } from './engine-writes'
import { ExportError, saveEngineExport } from './save-export'

export type ReportKind = 'executive' | 'incident' | 'fleet' | 'soc'

export type ReportCatalogEntry = {
  kind: string
  title: string
  description: string
  /** accepted query parameters, engine-worded (e.g. "24h | 7d | 30d (default 7d)") */
  params: Record<string, string>
  formats: string[]
}

export type ReportCatalog = { reports: ReportCatalogEntry[] }

export type ReportWindow = { preset: string; from: string; until: string }

/** What the engine vouches for: since when every record of the window is
 * still held (retention prunes the store), and whether the triage history
 * behind the handling times is whole. Engines before it send none. */
export type ReportCoverage = {
  source: 'store' | 'ring'
  oldest_record?: string
  data_from?: string
  complete: boolean
  reason?: string
  /** no_records | data_starts_later */
  cause?: string
  triage_complete?: boolean
  triage_reason?: string
  /** triage_memory_only | triage_capped */
  triage_cause?: string
}

/** The window just before, only when the data reaches that far back. */
export type ReportPrevious<F> = {
  available: boolean
  reason?: string
  /** no_records | data_starts_later | current_truncated | previous_truncated | not_read | triage_memory_only | triage_capped */
  cause?: string
  window: ReportWindow
  figures?: F
}

/** Envelope every report carries so the console can say where the numbers
 * came from and whether the window is really covered. */
export type ReportEnvelope = {
  kind: string
  generated_at: string
  window?: ReportWindow
  source?: 'store' | 'ring'
  truncated?: boolean
  oldest_record?: string
  coverage?: ReportCoverage
}

/** The triage targets per severity (engine -sla, or its defaults). */
export type SlaTarget = { severity: string; respond: string; close: string; respond_seconds: number; close_seconds: number }

/** One severity's (or all four's, severity "all") outcome against its targets. */
export type SlaRow = {
  severity: string
  alerts: number
  responded_in_time: number
  responded_late: number
  waiting_past_target: number
  waiting_within_target: number
  respond_compliance_pct: number | null
  closed_in_time: number
  closed_late: number
  open_past_target: number
  open_within_target: number
  close_compliance_pct: number | null
}

export type SlaOverdue = {
  id: string
  rule_id: string
  rule_name: string
  host: string
  severity: string
  status: string
  detected_at: string
  /** respond | close */
  target: string
  due_at: string
  over_seconds: number
}

export type SlaSection = {
  /** default | file */
  source: string
  targets: SlaTarget[]
  as_of: string
  not_measured: number
  by_severity: SlaRow[]
  overall: SlaRow
  breached: number
  overdue_total: number
  overdue: SlaOverdue[]
}

export type ExecutiveSla = {
  source: string
  targets: SlaTarget[]
  measured: number
  respond_compliance_pct: number | null
  close_compliance_pct: number | null
  breached: number
  overdue_now: number
}

export type ExecutiveFigures = {
  alerts_total: number
  critical_high: number
  hosts_affected: number
  respond_compliance_pct: number | null
  close_compliance_pct: number | null
  breached: number
}

export type ReportRuleCount = { rule_id: string; rule_name: string; count: number }

export type ExecutiveReport = ReportEnvelope & {
  kind: 'executive'
  alerts_total: number
  by_severity: Record<string, number>
  by_status: Record<string, number>
  by_tactic: Record<string, number>
  hosts_affected: number
  top_rules: ReportRuleCount[]
  incidents: { opened_in_window: number; closed_in_window: number; open: number; persistent: boolean }
  fleet: { enabled: boolean; total: number; online: number; silent: number; idle: number }
  /** absent from engines before the service levels */
  critical_high?: number
  sla?: ExecutiveSla
  previous?: ReportPrevious<ExecutiveFigures>
}

export type FleetCoverageReport = ReportEnvelope & {
  kind: 'fleet'
  enabled: boolean
  summary: { total: number; online: number; silent: number; idle: number; no_signal_in_window: number }
  hosts: {
    host: string
    status: 'online' | 'silent' | 'idle'
    first_seen: string
    last_seen: string
    last_event_type?: string
    events: number
    events_in_window: number
    sensor_version?: string
    identity?: string
  }[]
}

/** One handling time over the alerts that reached a state: nearest-rank percentiles, in seconds. */
export type SocTiming = { samples: number; mean_seconds: number; median_seconds: number; p90_seconds: number }

export type SocActivityReport = ReportEnvelope & {
  kind: 'soc'
  created: number
  backlog: { new: number; acknowledged: number; closed: number }
  mean_time_to_ack_seconds: number
  mean_time_to_close_seconds: number
  /** the same times as a distribution; absent from engines before it */
  time_to_ack?: SocTiming
  time_to_close?: SocTiming
  days: { day: string; created: number; acknowledged: number; closed: number }[]
  by_operator: Record<string, number>
  /** absent from engines before the service levels */
  sla?: SlaSection
  previous?: ReportPrevious<{ created: number; time_to_ack: SocTiming; time_to_close: SocTiming; sla: SlaRow; breached: number }>
}

export type IncidentReport = ReportEnvelope & {
  kind: 'incident'
  incident: {
    id: string
    title: string
    summary?: string
    severity: string
    status: string
    owner?: string
    hosts: string[]
    created_at: string
    updated_at: string
    closed_at?: string
  }
  alerts: {
    id: string
    rule_id?: string
    rule_name?: string
    severity?: string
    host?: string
    event_type?: string
    timestamp?: string
    summary?: string
    tags?: string[]
    status?: string
    status_at?: string
    status_by?: string
    found: boolean
  }[]
  timeline: { at: string; by?: string; kind: string; text: string }[]
}

export type ReportData = ExecutiveReport | FleetCoverageReport | SocActivityReport | IncidentReport

/** One executive report the engine wrote on its schedule (-report-schedule). */
export type ScheduledReportFile = {
  name: string
  kind: string
  created: string
  bytes: number
  sha256: string
  /** false when the bytes no longer match the hash recorded when the file was written (the engine refuses to serve it) */
  intact: boolean
}

export type ScheduledReports = {
  /** off | daily@HH:MM | weekly@day@HH:MM */
  schedule: string
  next_run?: string
  dir_configured: boolean
  files: ScheduledReportFile[]
  truncated: boolean
}

export function fetchScheduledReports(): Promise<EngineResult<ScheduledReports>> {
  return engineCall<ScheduledReports>('GET', '/api/reports/scheduled')
}

/** The engine path of one scheduled report, for its download. */
export function scheduledReportPath(name: string): string {
  return `/api/reports/scheduled/${encodeURIComponent(name)}`
}

export const INCIDENT_ID_RE = /^[0-9a-f]{16}$/

export function fetchReportCatalog(): Promise<EngineResult<ReportCatalog>> {
  return engineCall<ReportCatalog>('GET', '/api/reports')
}

export type ReportQuery = { kind: string; window?: string; id?: string }

export function fetchReport(query: ReportQuery): Promise<EngineResult<ReportData>> {
  return engineCall<ReportData>('GET', reportPath(query))
}

/** URL of the report as the engine (via the same-origin proxy) serves it,
 * for downloads that keep the engine's own bytes. */
export function reportPath(query: ReportQuery, format: 'json' | 'csv' = 'json'): string {
  const params = new URLSearchParams()
  if (query.window) params.set('window', query.window)
  if (query.id) params.set('id', query.id)
  if (format !== 'json') params.set('format', format)
  const qs = params.toString()
  return `/api/reports/${encodeURIComponent(query.kind)}${qs ? `?${qs}` : ''}`
}

/** Download one report with the engine's exact bytes, JSON or CSV,
 * through the engine proxy like every other engine read: the console
 * hashes the file on its way and records the export (lib/custody.ts).
 * Every failure comes back as a sentence. */
export async function downloadReport(query: ReportQuery, format: 'json' | 'csv'): Promise<{ ok: true; filename: string } | { ok: false; error: string }> {
  try {
    const receipt = await saveEngineExport({ kind: 'report', path: reportPath(query, format), file: `${query.kind}-${downloadStamp()}.${format}` })
    return { ok: true, filename: receipt.file }
  } catch (err) {
    if (err instanceof ExportError) return { ok: false, error: `HTTP ${err.status}${err.body ? `: ${err.body.trim().slice(0, 200)}` : ''}` }
    return { ok: false, error: err instanceof Error ? err.message : 'error de red' }
  }
}

/** UTC stamp for download filenames (no colons: Windows-safe). */
export function downloadStamp(now = new Date()): string {
  return now.toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

/** Window presets the engine documents for the windowed kinds. */
export const REPORT_WINDOWS = ['24h', '7d', '30d'] as const
export type ReportWindowPreset = (typeof REPORT_WINDOWS)[number]

export function reportWindowPreset(raw: string | null | undefined): ReportWindowPreset {
  return (REPORT_WINDOWS as readonly string[]).includes(raw ?? '') ? (raw as ReportWindowPreset) : '7d'
}
