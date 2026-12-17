// Shared types for the bluetardigrade web console. They mirror the
// JSON contracts served by the Go engine's local API (internal/api,
// :7778 by default): /api/stats, /api/events, /api/alerts, /api/rules
// and the SSE frames of /api/stream. The console never invents data:
// when the engine is unreachable every view shows a real empty state.

import type { Lang } from './i18n'

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'

// model.Event (pkg/model) as delivered by /api/events and /api/stream.
export type SfEvent = {
  id: string
  timestamp: string
  type: string
  source: string
  attributes?: Record<string, string>
  host: string
  user?: string
  process?: {
    pid: number
    ppid?: number
    name: string
    command_line?: string
    image?: string
    // algorithm -> hex digest (the ETW sensor fills sha256 of the image)
    hashes?: Record<string, string>
  }
  // Target of process.access (Sysmon event ID 10).
  target?: {
    pid: number
    name?: string
    image?: string
  }
  // Handle rights of process.access (granted_access is a hex mask).
  access?: {
    granted_access?: string
    call_trace?: string
  }
  file?: {
    path: string
    extension?: string
    size_bytes?: number
    hashes?: Record<string, string>
  }
  network?: {
    protocol?: string
    source_ip?: string
    source_port?: number
    destination_ip?: string
    destination_port?: number
    domain?: string
  }
  // Registry telemetry (Sysmon event IDs 12/13/14).
  registry?: {
    key?: string
    value_name?: string
    value?: string
    operation?: string
  }
  tags?: string[]
  enrichment?: Record<string, string>
}

// alert.Alert (internal/alert) as served by /api/alerts and /api/stream.
// Since r6 the engine assigns a unique 16-hex id to every alert (the
// lifecycle key); older engines without it fall back to the
// timestamp + event_id + rule_id natural key (stable across reconnects).
export type SfAlert = {
  id?: string
  /** when the engine raised the alert (engine clock) */
  timestamp: string
  /** when the triggering event happened, as its host reported it; engines before it was added do not send it */
  event_time?: string
  rule_id: string
  rule_name: string
  severity: Severity
  host: string
  user?: string
  event_id: string
  event_type: string
  source?: string
  attributes?: Record<string, string>
  network?: SfEvent['network']
  summary: string
  // rendered by the engine when the rule declares an alert action
  message?: string
  // rule asks for external notification (config.notify)
  notify?: boolean
  matched_on: string[]
  tags?: string[]
  // actions declared by the rule (alert, webhook, ...)
  actions?: string[]
  // threat intel / context attached by internal/enrich
  enrichment?: Record<string, string>
  // lifecycle overlay (r6): triage state merged by the engine read-side
  // and updated live via the alert_lifecycle SSE frame. undefined = new.
  status?: SfAlertStatus
  status_note?: string
  status_by?: string
  status_at?: string
  // assignment trio (TEAM-3/M-1): who owns the triage now. The engine
  // omits the three fields together, so absent = unassigned.
  assignee?: string
  assigned_by?: string
  assigned_at?: string
}

export type SfAlertStatus = 'new' | 'acknowledged' | 'closed'

// One lifecycle record (engine POST /api/alerts/{id}/status and
// /assign responses, and the alert_lifecycle SSE frame). The assignment
// trio travels with every frame: present when the alert is assigned,
// absent (omitempty) when it is not — a triage write echoes the trio it
// preserved, so a frame is always the full current state.
export type SfAlertLifecycle = {
  alert_id: string
  status: SfAlertStatus
  note?: string
  by?: string
  at: string
  assignee?: string
  assigned_by?: string
  assigned_at?: string
}

export type LifecycleAck =
  | { ok: true; entry: SfAlertLifecycle | null }
  | { ok: false; error: string }

// rulePayload served by /api/rules: the YAML contract as the engine
// sees it, with mitre/tactic derived from the attack.* tags.
export type RuleMeta = {
  id: string
  name: string
  description: string
  severity: Severity
  event_type: string
  mitre: string
  tactic: string
  tags: string[]
  conditions: { field: string; operator: string; value: string | string[] }[]
}

// One operator allowlist entry (engine GET /api/suppressions). Empty host
// means every host; expires is the raw RFC 3339 string or '' (no expiry).
export type SfSuppression = {
  rule_id: string
  host?: string
  reason?: string
  expires?: string
}

// One entry of the engine's hot_hosts list (package A1): a host's
// decayed risk score. Triage-prioritization signal, not a verdict —
// the score models what the engine SAW, not what the operator decided.
export type HotHost = {
  host: string
  score: number
  alerts: number
  last_seen: string
}

// One kill-chain sequence (engine GET /api/sequences, direct or via the
// hub). Steps are listed in declared order for display; the correlator
// matches them unordered inside the window.
export type SfSequence = {
  id: string
  name: string
  description: string
  severity: Severity
  window_seconds: number
  tags: string[]
  steps: string[]
  // alternatives per step (any one completes it); absent on engines
  // older than cross-host chains, where each step is its single rule
  step_rules?: string[][]
  // host: all steps on one machine; user: one account across min_hosts machines
  scope?: 'host' | 'user'
  min_hosts?: number
}

// Active response surface state (engine GET /api/respond/state). Only
// an ARMED engine serves it (-allow-kill AND token AND an open audit
// file); a disarmed engine answers a real 404, which the console maps
// to a real "no disponible" state — never to a fake card.
export type SfRespondState = {
  armed: boolean
  signal: string
  operators_count: number
  protected_count: number
  operators_path?: string
  protected_path?: string
  audit_path: string
  audit_size: number
  audit_ceiling: number
}

// One attempt line of the engine's -respond-audit JSONL (Record, R5a
// schema) as returned by GET /api/respond/audit: executed AND denied
// attempts, one line per attempt, audit written before the signal.
export type SfRespondRecord = {
  ts: string
  action_id: string
  decision: 'executed' | 'denied'
  code?: string
  pid: number
  process_name: string
  resolved_name?: string
  operator: string
  rule_id?: string
  alert_id?: string
  reason: string
  host: string
  signal?: string
  mechanism?: string
  // Travels ONLY with mechanism=fallback (omitempty in the Record):
  // the errno vocabulary of the failed pidfd_open that degraded the
  // attempt to the classic kill — enosys is the permanent kernel gap,
  // emfile/enfile are the transient, alarmable ones (R7b).
  fallback_reason?: string
  source: string
  followup?: boolean
}

// The audit tail payload: records newest first plus the honest
// bookkeeping of the scan (skipped lines are torn tails or malformed
// lines, counted and never served as data; truncated marks older
// records beyond the read window).
export type SfRespondAudit = {
  records: SfRespondRecord[]
  skipped: number
  truncated: boolean
}

// statsPayload served by /api/stats (verified against internal/api/api.go
// and a real smoke) — also the shape the hub re-emits over socket.io,
// with mode flipping to 'sin-motor' and interval_ms set by the hub when
// the engine is unreachable (the console never invents numbers).
export type EngineStats = {
  uptime_s: number
  events_total: number
  dropped: number
  ingest_rejected: number
  // Per-sensor ingest identities (engine -ingest-identities); undefined on
  // older engines. Violations = events claiming a host outside the binding.
  ingest_identities?: number
  ingest_identity_violations?: number
  events_per_min: number
  alerts_total: number
  by_severity: Record<string, number>
  // the caller's account is limited to host groups: the per-machine
  // counts above cover its machines, over the records in memory
  scoped?: boolean
  rules_count: number
  rules_types: string[]
  events_buffered: number
  // webhook delivery counters (engine -webhook flag); forwarded by the
  // hub since r3. All zero = connector disabled or nothing delivered yet.
  webhook_sent: number
  webhook_failed: number
  webhook_dropped: number
  // SIEM sink delivery triples (engine -elastic bulk indexing, -splunk
  // HEC), required by the OpenAPI Stats schema; forwarded by the hub
  // since r7 (SET-3). Same reading as webhook: all zero = disabled or
  // nothing delivered yet.
  elastic_sent?: number
  elastic_failed?: number
  elastic_dropped?: number
  splunk_sent?: number
  splunk_failed?: number
  splunk_dropped?: number
  // outbound notify channels of the engine (slack, telegram, email)
  // with their own delivery counters; forwarded by the hub since r7.
  notify_channels?: { name: string; type: string; sent: number; failed: number; dropped: number; filtered: number }[]
  // non-expired operator suppression entries, forwarded since r4
  suppressions_active: number
  // kill-chain correlator observability, forwarded since r5: in-flight
  // (sequence, host) chains, loaded sequences, tracking cap. All zero =
  // correlator off (engine found no sequences/ directory).
  correlator_states: number
  correlator_sequences: number
  correlator_cap: number
  // optional SQLite persistence (engine -store flag), forwarded by the
  // hub when the engine reports it; undefined = no store attached
  store_enabled?: boolean
  // Undefined on older engines; never equate missing data with zero failures.
  store_write_failures?: number
  // Event ids re-sent with a different payload; the stored copy is kept.
  store_id_conflicts?: number
  store_events?: number
  store_alerts?: number
  // per-host risk scoring (engine A1): width of the signal (how many
  // hosts carry non-cold risk) + top-5 decayed scores. Optional for the
  // same reason as the store trio: the hub forwards them when the
  // engine reports them; in sin-motor mode they are absent.
  risk_hosts_tracked?: number
  hot_hosts?: HotHost[]
  // beaconing detector observability (engine A3), documented in the
  // OpenAPI Stats schema: live (profile, host, destination) keys,
  // tracking cap and beacons fired since startup. All zero = detector
  // off (engine without -beacons); undefined on engines predating A3.
  // The header chip reads the trio: hidden while off, red at the cap.
  beacons_tracked?: number
  beacons_cap?: number
  beacons_fired?: number
  // volumetric threshold detector observability (engine A2): loaded
  // definitions, live aggregation keys and threshold alerts fired.
  // All zero = detector off (missing -thresholds file); undefined on
  // engines predating A2. No cap is exposed by the engine, so the
  // header chip stays neutral and never invents one.
  threshold_rules?: number
  threshold_keys?: number
  threshold_fired?: number
  // offline threat intel (indicators, lists, hits that alerted) and the
  // per-host process baseline (hosts, still learning, novelties); zeros
  // or undefined on engines without them
  intel_indicators?: number
  intel_lists?: number
  intel_hits?: number
  baseline_hosts?: number
  baseline_learning?: number
  baseline_novelties?: number
  // SET-3 (platform status), published by the merged AD/SEC-2 engine
  // (f8853eb): version string, ingest→alert latency summary, durable
  // store size and both TLS listeners' certificate expiry. Optional so
  // older engines keep decoding; absence never means zero.
  version?: string
  alert_latency?: AlertLatency
  store_size_bytes?: number
  certificates?: EngineCertificates
  // v1.1 per-team admission quotas + in-memory ring rotation (IMP-A
  // ronda 2026-10-06 48b81f8): refused new keys when a host's own quota
  // was full, records rotated out of the live view rings, and a bounded
  // worst-first pressure view. Optional so older engines keep decoding;
  // absence never means zero.
  beacon_quota_rejected?: number
  threshold_quota_rejected?: number
  ring_dropped_events?: number
  ring_dropped_alerts?: number
  quota_top_hosts?: QuotaHostRow[]
  // hub-only fields: the engine itself sends neither mode nor
  // interval_ms (mode optional so direct-engine responses type-check)
  interval_ms?: number
  mode?: 'engine' | 'sin-motor'
}

/** One worst-first row of the per-host pressure view (bounded top 8). */
export type QuotaHostRow = {
  host: string
  ring_events: number
  ring_alerts: number
  beacon: number
  threshold: number
}

/** SET-3: ingest→alert latency summary (count 0 = no alerts yet, not "no latency"). */
export type AlertLatency = {
  count: number
  p50_ms: number
  p95_ms: number
  max_ms: number
}

/** SET-3: one listener's certificate visibility; present=false without TLS. */
export type CertExpiry = {
  present: boolean
  not_after: string
  path: string
}

export type EngineCertificates = {
  api: CertExpiry
  ingest: CertExpiry
}

// hub-forwarded alias: same wire shape as EngineStats
export type SimStats = EngineStats

export type ConsoleSnapshot = {
  events: SfEvent[]
  alerts: SfAlert[]
  rules: RuleMeta[]
  suppressions?: SfSuppression[]
  sequences?: SfSequence[]
  stats: EngineStats
  started_at: string
}

export type AnalystStep = { label: string; state: 'run' | 'done' }

export type AnalystMessage = {
  id: string
  role: 'user' | 'analyst'
  // on an analyst message: the request its frames are tagged with
  requestId?: string
  alertName?: string
  // the alert a single-alert request analysed, kept on the user message
  // so a follow-up question and «Repetir» address that same alert
  alert?: SfAlert
  // multi-alert analysis (incident case or selection of the queue)
  incidentTitle?: string
  incidentMeta?: string
  question?: string
  // operator-suppression context captured when the analysis started
  // (active suppressions.yaml entries matching this rule)
  suppressionNote?: string
  // kept on the user message so «Repetir» can re-emit the same analysis
  incidentPayload?: import('./incident-analysis').IncidentAnalysisPayload
  steps?: AnalystStep[]
  text?: string
  error?: string
}

// Semantic severity colors (data semantics, not decoration). Marks use
// the validated --sev-* tokens (globals.css); text keeps a lighter step
// of the same hue so it clears contrast on the dark surfaces.
export const SEVERITY_STYLE: Record<Severity, { label: string; text: string; bg: string; border: string; bar: string; dot: string }> = {
  critical: {
    label: 'crítica',
    text: 'text-red-300',
    bg: 'bg-red-500/12',
    border: 'border-red-500/35',
    bar: 'bg-[var(--sev-critical)]',
    dot: 'bg-[var(--sev-critical)]',
  },
  high: {
    label: 'alta',
    text: 'text-orange-300',
    bg: 'bg-orange-500/10',
    border: 'border-orange-500/30',
    bar: 'bg-[var(--sev-high)]',
    dot: 'bg-[var(--sev-high)]',
  },
  medium: {
    label: 'media',
    text: 'text-yellow-200',
    bg: 'bg-yellow-400/10',
    border: 'border-yellow-400/25',
    bar: 'bg-[var(--sev-medium)]',
    dot: 'bg-[var(--sev-medium)]',
  },
  low: {
    label: 'baja',
    text: 'text-primary-link',
    bg: 'bg-primary-tint/10',
    border: 'border-primary/30',
    bar: 'bg-[var(--sev-low)]',
    dot: 'bg-[var(--sev-low)]',
  },
  info: {
    label: 'info', text: 'text-zinc-300', bg: 'bg-zinc-500/10',
    border: 'border-zinc-500/30', bar: 'bg-[var(--sev-info)]', dot: 'bg-[var(--sev-info)]',
  },
}

export function severityOf(value: string | undefined): Severity {
  return value === 'critical' || value === 'high' || value === 'medium' || value === 'low' || value === 'info' ? value : 'low'
}

// Locale for the shared formatters: the console language chooses the
// rendering, ES stays the default so existing call sites and the server
// render keep today's output (IDEA-10 phase 11). Exported for the
// number call-sites (toLocaleString) that follow the same language.
export function localeOf(lang: Lang): string {
  return lang === 'en' ? 'en-US' : 'es-ES'
}

export function formatTime(iso: string, lang: Lang = 'es'): string {
  try {
    return new Date(iso).toLocaleTimeString(localeOf(lang), { hour12: false })
  } catch {
    return iso
  }
}

export function formatDateTime(iso: string, lang: Lang = 'es'): string {
  try {
    return new Date(iso).toLocaleString(localeOf(lang), { hour12: false })
  } catch {
    return iso
  }
}

/**
 * A moment in a list that can span days: the day and the time to the
 * second ("16 dic, 18:15:32"), with the year only when it is not this
 * year's. A list that showed the time alone could not tell yesterday's
 * alert from today's.
 */
export function formatWhen(iso: string, lang: Lang = 'es', now: Date = new Date()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }
  if (at.getFullYear() !== now.getFullYear()) options.year = 'numeric'
  return at.toLocaleString(localeOf(lang), options)
}

/** Whether two moments fall on the same calendar day where the console runs. */
export function sameDay(a: string, b: string): boolean {
  const x = new Date(a)
  const y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

export function formatUptime(s: number): string {
  const d = Math.floor(s / 86400)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  // a week reads "7d 00h", not "168h 00m"
  if (d > 0) return `${d}d ${String(h % 24).padStart(2, '0')}h`
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`
  return `${sec}s`
}

// One-line human summary of an event, mirroring what the engine stores
// per event type (process, network, file, registry, process.access).
// The handful of connective words travels with the function (same
// pattern as lib/platform-status): the engine-provided tokens (Cowrie,
// osquery, IDS, field values) never translate. ES is the default so
// existing call sites keep today's output (IDEA-10 phase 11).
const EV_DETAIL_WORDS = {
  es: {
    idsDetection: 'detección',
    idsPriority: 'prioridad',
    idsSignature: 'firma',
    idsVerdict: 'veredicto',
    idsNoVerdict: 'no declarado',
    stdinOmitted: 'stdin omitido',
    mail: 'Correo',
    mailFrom: 'de',
    noSubject: '(sin asunto)',
    riskyAttachment: ' · adjunto activo',
    nd: 'n/d',
  },
  en: {
    idsDetection: 'detection',
    idsPriority: 'priority',
    idsSignature: 'signature',
    idsVerdict: 'verdict',
    idsNoVerdict: 'not declared',
    stdinOmitted: 'stdin omitted',
    mail: 'Email',
    mailFrom: 'from',
    noSubject: '(no subject)',
    riskyAttachment: ' · risky attachment',
    nd: 'n/a',
  },
} as const

export function eventDetail(ev: SfEvent, lang: Lang = 'es'): string {
  const w = EV_DETAIL_WORDS[lang]
  const a = ev.attributes ?? {}
  if (ev.type === 'network.alert') return `IDS ${a.ids_signature ?? w.idsDetection} · ${w.idsPriority} ${a.ids_priority ?? '?'} · ${w.idsSignature} ${a.ids_action ?? '?'} · ${w.idsVerdict} ${a.ids_verdict ?? w.idsNoVerdict}`
  if (ev.type === 'host.query') return `osquery ${a.query_name ?? '?'} · ${a.query_action ?? '?'} · ${a.column_name ?? ''}`
  if (ev.type.startsWith('honeypot.')) return `Cowrie ${a.honeypot_event ?? ev.type} · ${a.honeypot_input_kind === 'stdin' ? w.stdinOmitted : a.honeypot_input ?? ev.user ?? ''}`
  if (ev.type === 'network.firewall') return `Firewall ${a.firewall_action ?? '?'} ${a.firewall_direction ?? ''} · ${ev.network?.source_ip ?? '?'} -> ${ev.network?.destination_ip ?? '?'}:${ev.network?.destination_port ?? '?'}`
  if (ev.type === 'email.message') return `${w.mail} ${a.mail_subject ?? w.noSubject} · ${w.mailFrom} ${a.mail_from ?? '?'}${a.mail_risky_attachment === 'true' ? w.riskyAttachment : ''}`
  if (ev.access) {
    const who = ev.process?.name ?? '?'
    const target = ev.target?.name ?? '?'
    return `${who} -> ${target} (${ev.access.granted_access ?? w.nd})`
  }
  if (ev.registry) {
    const value = ev.registry.value_name ? ` \\${ev.registry.value_name}` : ''
    return `${ev.registry.operation ?? 'registry'} ${ev.registry.key ?? ''}${value}`
  }
  if (ev.process) {
    return ev.process.command_line ? `${ev.process.name} ${ev.process.command_line}` : ev.process.name
  }
  if (ev.network) {
    const port = ev.network.destination_port ?? ''
    return `${ev.network.domain ?? ev.network.destination_ip ?? ''}${port ? `:${port}` : ''}`
  }
  if (ev.file) return ev.file.path
  return ev.type
}
