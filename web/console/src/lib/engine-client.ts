import { stringMap, observedNetwork } from './source-observation'
import { severityOf, type SfAlert } from './console-types'
import { engineStatus } from './engine-unarmed'

// Fetches are bounded and linked to the provider lifetime. A stalled
// connection must not leave the console live forever or pile up polls.
export const ENGINE_REQUEST_TIMEOUT_MS = 5000

// Promise.all rejects early. Wait for sibling requests too so a failed
// required endpoint cannot leave work overlapping the next poll.
export async function settledBatch<T extends readonly unknown[] | []>(
  jobs: T,
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  try {
    return await Promise.all(jobs)
  } catch (error) {
    await Promise.allSettled(jobs)
    throw error
  }
}

export async function readEngineJson<T>(base: string, path: string, lifetime: AbortSignal): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort(lifetime.reason)
  if (lifetime.aborted) abort()
  else lifetime.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(), ENGINE_REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(base + path, { signal: controller.signal, cache: 'no-store' })
    if (response.status === 401) await signInAgainIfSessionEnded(response)
    // a surface that is not armed arrives as 200 with the engine's status
    const status = engineStatus(response)
    if (!response.ok || status !== response.status) throw new EngineHttpError(path, status)
    return (await response.json()) as T
  } finally {
    clearTimeout(timer)
    lifetime.removeEventListener('abort', abort)
  }
}

// signInAgainIfSessionEnded sends the browser to the sign-in page when
// the CONSOLE refused the call (its session expired or was closed). A
// 401 of the engine itself (a token mismatch behind the proxy) carries
// another error code and stays an ordinary failure: redirecting on it
// would loop, since /login sends an open console straight back.
async function signInAgainIfSessionEnded(response: Response): Promise<void> {
  if (typeof window === 'undefined') return
  const body = (await response.clone().json().catch(() => null)) as { error?: unknown } | null
  if (body?.error !== 'console_auth_required') return
  const next = window.location.pathname + window.location.search
  window.location.assign(`/login?error=sesion&next=${encodeURIComponent(next)}`)
}

export class EngineHttpError extends Error {
  constructor(path: string, public readonly status: number) {
    super(path + ' -> ' + status)
  }
}

// A real missing optional surface clears its previous state; transient
// transport errors preserve the last successful snapshot.
export async function readOptionalEngineJson<T>(
  base: string, path: string, lifetime: AbortSignal,
): Promise<T | null | undefined> {
  try {
    return await readEngineJson<T>(base, path, lifetime)
  } catch (error) {
    return error instanceof EngineHttpError && error.status === 404 ? null : undefined
  }
}

// A read the console refuses to this account's role (403 from the
// proxy's read table) will be refused on every poll: the first refusal
// closes the gate and later calls answer without a request. Like a
// transient failure it reports "unknown" (undefined), never "absent".
export type RoleGate = { denied: boolean }

export async function readRoleGatedEngineJson<T>(
  base: string, path: string, lifetime: AbortSignal, gate: RoleGate,
): Promise<T | null | undefined> {
  if (gate.denied) return undefined
  try {
    return await readEngineJson<T>(base, path, lifetime)
  } catch (error) {
    if (error instanceof EngineHttpError && error.status === 403) gate.denied = true
    return error instanceof EngineHttpError && error.status === 404 ? null : undefined
  }
}

// What to do when the live stream reports an error. The browser retries
// an EventSource by itself only after a network error; one that ended
// CLOSED (a non-200 answer) must be recreated, after `delayMs`, and the
// delay doubles up to the ceiling until a stream opens again.
export function streamRetryPlan(closed: boolean, retryMs: number, maxMs: number): { recreateAfterMs: number | null; nextRetryMs: number } {
  if (!closed) return { recreateAfterMs: null, nextRetryMs: retryMs }
  return { recreateAfterMs: retryMs, nextRetryMs: Math.min(retryMs * 2, maxMs) }
}

export function mergeNewest<T extends { timestamp: string }>(
  preferred: readonly T[], snapshot: readonly T[], key: (item: T) => string, limit: number,
): T[] {
  const unique = new Map<string, T>()
  for (const item of [...preferred, ...snapshot]) {
    const id = key(item)
    if (!unique.has(id)) unique.set(id, item)
  }
  return [...unique.values()]
    .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
    .slice(0, limit)
}

export function alertKey(a: { id?: string; event_id: string; rule_id: string; timestamp: string }): string {
  return a.id || [a.timestamp, a.event_id, a.rule_id].join('\x1f')
}

// Replayed SSE frames must not overwrite a triage decision already
// applied to the same alert or count the same event twice.
export function prependLive<T extends { timestamp: string }>(
  item: T, previous: T[], key: (item: T) => string, limit: number,
): T[] {
  return previous.some((existing) => key(existing) === key(item))
    ? previous
    : mergeNewest([item], previous, key, limit)
}

// Batch form of prependLive: one merge (and one React update) for every
// frame that arrived since the last flush. A sensor draining its backlog
// after an engine outage delivers hundreds of events per second; merging
// them one by one re-sorted the buffer and re-rendered every view per
// frame. Same contract: already-known keys keep the existing entry.
export function prependLiveBatch<T extends { timestamp: string }>(
  items: readonly T[], previous: T[], key: (item: T) => string, limit: number,
): T[] {
  const known = new Set(previous.map(key))
  const fresh = items.filter((item) => !known.has(key(item)))
  return fresh.length === 0 ? previous : mergeNewest(fresh, previous, key, limit)
}

export function engineDisplayEndpoint(base: string): string {
  if (base.startsWith('/')) return 'proxy local · ' + base
  try {
    return new URL(base).origin
  } catch {
    return 'API del motor'
  }
}

export function engineApiBase(): string {
  return process.env.NEXT_PUBLIC_ENGINE_API || '/api/engine'
}

export function mapAlert(raw: Record<string, unknown>): SfAlert {
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((item): item is string => typeof item === 'string') : []
  const matched = Array.isArray(raw.matched_on) ? raw.matched_on.filter((item): item is string => typeof item === 'string') : []
  const status = raw.status
  return {
    id: raw.id ? String(raw.id) : undefined,
    timestamp: String(raw.timestamp ?? ''),
    event_time: typeof raw.event_time === 'string' && raw.event_time ? raw.event_time : undefined,
    rule_id: String(raw.rule_id ?? ''),
    rule_name: String(raw.rule_name ?? ''),
    severity: severityOf(typeof raw.severity === 'string' ? raw.severity : undefined),
    host: String(raw.host ?? ''),
    user: raw.user ? String(raw.user) : undefined,
    event_id: String(raw.event_id ?? ''),
    event_type: String(raw.event_type ?? ''),
    source: typeof raw.source === 'string' ? raw.source : undefined,
    attributes: stringMap(raw.attributes),
    network: observedNetwork(raw.network),
    summary: String(raw.summary ?? ''),
    message: raw.message ? String(raw.message) : undefined,
    notify: raw.notify === true,
    matched_on: matched,
    tags,
    actions: Array.isArray(raw.actions) ? raw.actions.filter((item): item is string => typeof item === 'string') : undefined,
    enrichment: stringMap(raw.enrichment),
    status: status === 'new' || status === 'acknowledged' || status === 'closed' ? status : undefined,
    status_note: raw.status_note ? String(raw.status_note) : undefined,
    status_by: raw.status_by ? String(raw.status_by) : undefined,
    status_at: raw.status_at ? String(raw.status_at) : undefined,
    // assignment trio (TEAM-3/M-1): engines without it never send these
    // keys, so the mapped alert stays unassigned — same shape either way.
    assignee: raw.assignee ? String(raw.assignee) : undefined,
    assigned_by: raw.assigned_by ? String(raw.assigned_by) : undefined,
    assigned_at: raw.assigned_at ? String(raw.assigned_at) : undefined,
  }
}
