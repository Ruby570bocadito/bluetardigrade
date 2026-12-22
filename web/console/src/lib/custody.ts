// Chain of custody for exports: every file the console hands out leaves
// a line in the console's audit trail (CONSOLE_AUDIT_FILE) with what was
// exported, the file name, its size and its SHA-256, and who exported it
// and when, both taken from the session by the server, never from the
// browser. A file the engine produces (alert and event exports, reports)
// is hashed by the console server as it passes through; a file the
// browser builds (a selection, a case report, a forensic bundle) is
// hashed by the browser, which then reports it here.

/** What can be exported, the closed list the server accepts. */
export const CUSTODY_KINDS = [
  'alerts',
  'events',
  'report',
  'scheduled-report',
  'alerts-selection',
  'events-view',
  'sql-result',
  'forensic',
  'case-report',
  'write-up',
  'respond-audit',
  'console-audit',
  'chart',
] as const

export type CustodyKind = (typeof CUSTODY_KINDS)[number]

/** Request header that marks an engine read as an export (its value is the kind). */
export const EXPORT_HEADER = 'x-sf-export'
/** Response header: whether the console keeps an audit trail ('on') or not ('off'). */
export const CUSTODY_HEADER = 'x-sf-custody'
/** Fired on window after each export, for the notice that shows its hash. */
export const CUSTODY_EVENT = 'sf:custody'

export type CustodySource = 'engine' | 'browser'

/** One export as the browser reports it. */
export type CustodyClaim = { kind: CustodyKind; file: string; sha256: string; bytes: number; detail?: string }

/** What the person who exported sees afterwards. recorded: true written, false no trail configured, null the record failed. */
export type CustodyReceipt = { kind: CustodyKind; file: string; sha256: string; bytes: number; recorded: boolean | null }

export function isCustodyKind(value: unknown): value is CustodyKind {
  return typeof value === 'string' && (CUSTODY_KINDS as readonly string[]).includes(value)
}

const MAX_FILE = 160
const MAX_DETAIL = 200

/** A plain file name: no path, no control characters, bounded. */
export function cleanFileName(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > MAX_FILE) return null
  if (/[\\/\u0000-\u001f\u007f]/.test(trimmed) || trimmed === '.' || trimmed === '..') return null
  return trimmed
}

/** A browser's report of an export, validated field by field; null when anything is off. */
export function readClaim(body: unknown): CustodyClaim | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const b = body as Record<string, unknown>
  if (!isCustodyKind(b.kind)) return null
  const file = typeof b.file === 'string' ? cleanFileName(b.file) : null
  if (!file) return null
  if (typeof b.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(b.sha256)) return null
  if (typeof b.bytes !== 'number' || !Number.isSafeInteger(b.bytes) || b.bytes < 0) return null
  let detail: string | undefined
  if (b.detail !== undefined) {
    if (typeof b.detail !== 'string') return null
    detail = b.detail.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_DETAIL) || undefined
  }
  return { kind: b.kind, file, sha256: b.sha256, bytes: b.bytes, detail }
}

/** The file name a Content-Disposition header gives, if it gives a clean one. */
export function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition)
  if (star) {
    try {
      return cleanFileName(decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')))
    } catch {
      return null
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(disposition)
  return plain ? cleanFileName((plain[2] ?? plain[1]).trim()) : null
}

/** A hash short enough to read aloud and long enough to tell files apart: 3f2a1c9e…7d0b44e1. */
export function shortHash(sha256: string): string {
  return sha256.length > 16 ? `${sha256.slice(0, 8)}…${sha256.slice(-8)}` : sha256
}
