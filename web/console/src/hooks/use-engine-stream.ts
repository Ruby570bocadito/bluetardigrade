'use client'

// One shared, bounded SSE + REST connection. The engine owns all
// counters; snapshots merge with frames received during resync.
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  EngineStats, RuleMeta, SfAlert, SfAlertLifecycle, SfEvent,
  SfRespondAudit, SfRespondState, SfSequence, SfSuppression,
} from '@/lib/console-types'
import { severityOf } from '@/lib/console-types'
import { applyAlertLifecycle } from '@/lib/alert-search'
import {
  alertKey, engineApiBase, engineDisplayEndpoint, mapAlert, mergeNewest, prependLive,
  prependLiveBatch, readEngineJson, readOptionalEngineJson, readRoleGatedEngineJson, settledBatch, streamRetryPlan,
} from '@/lib/engine-client'

export type EngineStatus = 'connecting' | 'live' | 'down'
export type StreamStatus = 'connecting' | 'live' | 'retrying' | 'down'

export type EngineState = {
  status: EngineStatus
  streamStatus: StreamStatus
  lastSyncAt: number | null
  refreshing: boolean
  refresh: () => void
  lifecycleUpdates: SfAlertLifecycle[]
  applyTriage: (entry: SfAlertLifecycle) => void
  events: SfEvent[]
  alerts: SfAlert[]
  rules: RuleMeta[]
  suppressions: SfSuppression[]
  sequences: SfSequence[]
  respondState: SfRespondState | null
  respondAudit: SfRespondAudit | null
  auditLimit: 100 | 500
  setAuditLimit: (n: 100 | 500) => void
  stats: EngineStats | null
  endpoint: string
}

const STATS_POLL_MS = 2000
const REBOOT_DELAY_MS = 3000
const STREAM_RETRY_MIN_MS = 1000
const STREAM_RETRY_MAX_MS = 15000
const MAX_EVENTS = 300
// the engine keeps its last 256 alerts in memory (internal/api, maxAlerts):
// holding the same window keeps every counter of the console on it
const MAX_ALERTS = 256
// Event frames are applied in batches: a sensor draining its backlog
// after an engine outage (in-memory queue + disk spool) delivers
// hundreds of events per second, and one React update per frame
// re-rendered every view (feed, host tree, graph) at that rate. Alerts
// stay per-frame: they are rare and the triage overlay applies to them.
const EVENT_FLUSH_MS = 500

function mapRule(raw: Record<string, unknown>): RuleMeta {
  const tags = Array.isArray(raw.tags) ? (raw.tags as string[]) : []
  const conditions = Array.isArray(raw.conditions) ? (raw.conditions as RuleMeta['conditions']) : []
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    description: String(raw.description ?? ''),
    severity: severityOf(typeof raw.severity === 'string' ? raw.severity : undefined),
    event_type: String(raw.event_type ?? ''),
    mitre: String(raw.mitre ?? ''),
    tactic: String(raw.tactic ?? ''),
    tags,
    conditions: conditions.map((c) => ({
      field: String(c.field ?? ''),
      operator: String(c.operator ?? ''),
      value: c.value as string | string[],
    })),
  }
}

export function useEngineStream(): EngineState {
  const [status, setStatus] = useState<EngineStatus>('connecting')
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('connecting')
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [lifecycleUpdates, setLifecycleUpdates] = useState<SfAlertLifecycle[]>([])
  const triageDuringSync = useRef<((entry: SfAlertLifecycle) => void) | null>(null)
  const applyTriage = useCallback((entry: SfAlertLifecycle) => {
    triageDuringSync.current?.(entry)
    setLifecycleUpdates((previous) => {
      const current = previous.find((item) => item.alert_id === entry.alert_id)
      if (current && Date.parse(current.at) > Date.parse(entry.at)) return previous
      return [...previous.filter((item) => item.alert_id !== entry.alert_id), entry].slice(-MAX_ALERTS)
    })
    setAlerts((list) => list.map((a) => applyAlertLifecycle(a, entry)))
  }, [])
  const [events, setEvents] = useState<SfEvent[]>([])
  const [alerts, setAlerts] = useState<SfAlert[]>([])
  const [rules, setRules] = useState<RuleMeta[]>([])
  const [suppressions, setSuppressions] = useState<SfSuppression[]>([])
  const [sequences, setSequences] = useState<SfSequence[]>([])
  const [respondState, setRespondState] = useState<SfRespondState | null>(null)
  const [respondAudit, setRespondAudit] = useState<SfRespondAudit | null>(null)
  const [auditLimit, setAuditLimitState] = useState<100 | 500>(100)
  const [stats, setStats] = useState<EngineStats | null>(null)
  const [endpoint] = useState(() => engineDisplayEndpoint(engineApiBase()))
  const auditLimitRef = useRef<100 | 500>(100)
  const refreshRef = useRef<(() => void) | null>(null)
  const refresh = useCallback(() => refreshRef.current?.(), [])

  function setAuditLimit(n: 100 | 500): void {
    auditLimitRef.current = n
    setAuditLimitState(n)
  }

  useEffect(() => {
    let disposed = false
    let offline = true
    let failures = 0
    let lastUptime: number | null = null
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let es: EventSource | null = null
    let streamTimer: ReturnType<typeof setTimeout> | null = null
    let streamRetryMs = STREAM_RETRY_MIN_MS
    let syncPending: Promise<boolean> | null = null
    let liveEvents: SfEvent[] = []
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    let syncEvents: SfEvent[] = []
    let syncAlerts: SfAlert[] = []
    let syncLifecycle: SfAlertLifecycle[] = []
    triageDuringSync.current = (entry) => {
      if (syncPending) syncLifecycle = [...syncLifecycle, entry].slice(-MAX_ALERTS)
    }
    const ctrl = new AbortController()
    const base = engineApiBase()
    const getJson = <T,>(path: string) => readEngineJson<T>(base, path, ctrl.signal)
    const optional = <T,>(path: string) => readOptionalEngineJson<T>(base, path, ctrl.signal)
    // the active-response audit is an administrator's read: for any
    // other account the first refusal ends the polling of it
    const auditGate = { denied: false }
    const readAudit = () =>
      readRoleGatedEngineJson<SfRespondAudit>(base, '/api/respond/audit?limit=' + auditLimitRef.current, ctrl.signal, auditGate)

    function dropLiveEvents() {
      liveEvents = []
      if (flushTimer) clearTimeout(flushTimer)
      flushTimer = null
    }

    function flushLiveEvents() {
      flushTimer = null
      const batch = liveEvents
      liveEvents = []
      if (disposed || offline || batch.length === 0) return
      setEvents((prev) => prependLiveBatch(batch, prev, (e) => e.id, MAX_EVENTS))
    }

    function queueLiveEvent(ev: SfEvent) {
      liveEvents.push(ev)
      // only the newest MAX_EVENTS can survive the merge anyway
      if (liveEvents.length > MAX_EVENTS) liveEvents = liveEvents.slice(-MAX_EVENTS)
      if (!flushTimer) flushTimer = setTimeout(flushLiveEvents, EVENT_FLUSH_MS)
    }

    function clearTelemetry() {
      dropLiveEvents()
      setStats(null)
      setLifecycleUpdates([])
      setEvents([])
      setAlerts([])
      setRules([])
      setSuppressions([])
      setSequences([])
      setRespondState(null)
      setRespondAudit(null)
    }

    function markDown() {
      if (disposed) return
      offline = true
      setStatus('down')
      setStreamStatus('down')
      clearTelemetry()
    }

    function applyLifecycle(list: SfAlert[], entry: SfAlertLifecycle): SfAlert[] {
      return list.map((a) => applyAlertLifecycle(a, entry))
    }

    async function performSync(): Promise<boolean> {
      setRefreshing(true)
      syncEvents = []
      syncAlerts = []
      syncLifecycle = []
      try {
        const [rs, evs, als, st, sup, seq, response, audit] = await settledBatch([
          getJson<Record<string, unknown>[]>('/api/rules'),
          getJson<SfEvent[]>('/api/events?limit=' + MAX_EVENTS),
          getJson<Record<string, unknown>[]>('/api/alerts?limit=' + MAX_ALERTS),
          getJson<EngineStats>('/api/stats'),
          optional<{ entries?: SfSuppression[] }>('/api/suppressions'),
          optional<SfSequence[]>('/api/sequences'),
          optional<SfRespondState>('/api/respond/state'),
          readAudit(),
        ])
        if (disposed) return false
        const receivedEvents = [...syncEvents]
        const receivedAlerts = [...syncAlerts]
        const decisions = [...syncLifecycle]
        setEvents(mergeNewest(receivedEvents, evs, (e) => e.id, MAX_EVENTS))
        // REST includes the lifecycle overlay; raw alert frames do not.
        // A duplicate received during sync must not erase that decision.
        let merged = mergeNewest(als.map(mapAlert), receivedAlerts, alertKey, MAX_ALERTS)
        for (const decision of decisions) merged = applyLifecycle(merged, decision)
        setAlerts(merged)
        setRules(rs.map(mapRule))
        setStats(st)
        if (sup !== undefined) setSuppressions(sup?.entries ?? [])
        if (seq !== undefined) setSequences(seq ?? [])
        if (response !== undefined) setRespondState(response)
        if (audit !== undefined) setRespondAudit(audit)
        lastUptime = st.uptime_s
        failures = 0
        offline = false
        setStatus('live')
        setLastSyncAt(Date.now())
        if (es) setStreamStatus(es.readyState === EventSource.OPEN ? 'live' : 'retrying')
        return true
      } catch {
        return false
      } finally {
        if (!disposed) setRefreshing(false)
      }
    }

    // Initial handshake, SSE reconnect and manual refresh share one
    // in-flight snapshot, preventing out-of-order full-sync overwrites.
    function syncAll(): Promise<boolean> {
      if (syncPending) return syncPending
      syncPending = performSync().finally(() => { syncPending = null })
      return syncPending
    }
    refreshRef.current = () => { void syncAll().then((ok) => { if (!ok) markDown() }) }

    async function poll() {
      try {
        if (syncPending) {
          await syncPending
          return
        }
        const [st, rs, sup, seq, response, audit] = await settledBatch([
          getJson<EngineStats>('/api/stats'),
          getJson<Record<string, unknown>[]>('/api/rules'),
          optional<{ entries?: SfSuppression[] }>('/api/suppressions'),
          optional<SfSequence[]>('/api/sequences'),
          optional<SfRespondState>('/api/respond/state'),
          readAudit(),
        ])
        if (disposed) return
        if (syncPending) {
          await syncPending
          return
        }
        const restarted = lastUptime !== null && st.uptime_s < lastUptime
        if (offline || restarted) {
          if (restarted) clearTelemetry()
          if (!(await syncAll())) throw new Error('resync failed')
          return
        }
        setStats(st)
        setRules(rs.map(mapRule)) // hot reload also refreshes the catalogue
        if (sup !== undefined) setSuppressions(sup?.entries ?? [])
        if (seq !== undefined) setSequences(seq ?? [])
        if (response !== undefined) setRespondState(response)
        if (audit !== undefined) setRespondAudit(audit)
        lastUptime = st.uptime_s
        failures = 0
        setStatus('live')
        setLastSyncAt(Date.now())
      } catch {
        if (++failures >= 2) markDown()
      } finally {
        // Schedule AFTER completion: slow requests never overlap polls.
        if (!disposed) pollTimer = setTimeout(() => { void poll() }, STATS_POLL_MS)
      }
    }

    function startStream() {
      es = new EventSource(base + '/api/stream')
      es.addEventListener('event', (frame: MessageEvent<string>) => {
        if (disposed || (offline && !syncPending)) return
        try {
          const ev = JSON.parse(frame.data) as SfEvent
          if (!ev || typeof ev.id !== 'string' || typeof ev.timestamp !== 'string') return
          if (syncPending) syncEvents = [ev, ...syncEvents].slice(0, MAX_EVENTS)
          if (!offline) queueLiveEvent(ev)
        } catch { /* malformed frame */ }
      })
      es.addEventListener('alert', (frame: MessageEvent<string>) => {
        if (disposed || (offline && !syncPending)) return
        try {
          const raw = JSON.parse(frame.data) as Record<string, unknown>
          if (!raw || typeof raw.rule_id !== 'string' || typeof raw.timestamp !== 'string') return
          const al = mapAlert(raw)
          if (syncPending) syncAlerts = [al, ...syncAlerts].slice(0, MAX_ALERTS)
          if (!offline) setAlerts((prev) => prependLive(al, prev, alertKey, MAX_ALERTS))
          // Stats stay authoritative: SSE replay must not inflate totals.
        } catch { /* malformed frame */ }
      })
      es.addEventListener('alert_lifecycle', (frame: MessageEvent<string>) => {
        if (disposed || (offline && !syncPending)) return
        try {
          const entry = JSON.parse(frame.data) as SfAlertLifecycle
          if (!entry || !['new', 'acknowledged', 'closed'].includes(entry.status)) return
          if (!offline) applyTriage(entry)
          else triageDuringSync.current?.(entry)
        } catch { /* malformed frame */ }
      })
      es.onopen = () => {
        if (disposed) return
        streamRetryMs = STREAM_RETRY_MIN_MS
        setStreamStatus('live')
        void syncAll() // repair gaps on every browser-side reconnect
      }
      es.onerror = () => {
        if (disposed) return
        setStreamStatus(offline ? 'down' : 'retrying')
        // The browser only retries by itself after a network error. A
        // non-200 answer (the proxy's 502 while the engine restarts, a
        // 401 on an expired session) leaves the EventSource CLOSED for
        // good: without a new one the console would keep polling stats
        // and never show another live alert until a page reload.
        const plan = streamRetryPlan(Boolean(es && es.readyState === EventSource.CLOSED), streamRetryMs, STREAM_RETRY_MAX_MS)
        if (es && plan.recreateAfterMs !== null) {
          es.close()
          es = null
          if (streamTimer) clearTimeout(streamTimer)
          streamTimer = setTimeout(() => {
            streamTimer = null
            if (!disposed) startStream()
          }, plan.recreateAfterMs)
          streamRetryMs = plan.nextRetryMs
        }
      }
    }

    async function boot() {
      if (disposed) return
      if (!(await syncAll())) {
        markDown()
        if (!disposed) retryTimer = setTimeout(() => { void boot() }, REBOOT_DELAY_MS)
        return
      }
      if (disposed) return
      startStream()
      pollTimer = setTimeout(() => { void poll() }, STATS_POLL_MS)
    }
    void boot()

    return () => {
      disposed = true
      refreshRef.current = null
      triageDuringSync.current = null
      ctrl.abort()
      es?.close()
      dropLiveEvents()
      if (streamTimer) clearTimeout(streamTimer)
      if (pollTimer) clearTimeout(pollTimer)
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [applyTriage])

  return {
    status, streamStatus, lastSyncAt, refreshing, refresh, lifecycleUpdates, applyTriage,
    events, alerts, rules, suppressions, sequences, respondState,
    respondAudit, auditLimit, setAuditLimit, stats, endpoint,
  }
}
