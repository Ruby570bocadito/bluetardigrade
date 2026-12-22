// The server half of the chain of custody (lib/custody.ts): one audit
// line per export, and the tap that hashes an engine export while it
// streams to the browser. Who and when always come from the session.

import { createHash } from 'node:crypto'
import { CUSTODY_HEADER, cleanFileName, fileNameFrom, type CustodyKind, type CustodySource } from '@/lib/custody'
import { audit, auditFile, type Principal } from '@/lib/users'

export type ExportRecord = {
  kind: CustodyKind
  // the engine read (with its filters) or, for a browser file, consola/<kind>
  path: string
  file: string
  sha256: string
  bytes: number
  source: CustodySource
  detail?: string
}

export function custodyState(): 'on' | 'off' {
  return auditFile() ? 'on' : 'off'
}

export function recordExport(principal: Principal, e: ExportRecord): void {
  audit({
    at: new Date().toISOString(),
    user: principal.name,
    role: principal.role,
    mode: principal.mode,
    method: 'EXPORT',
    path: e.path,
    status: 200,
    outcome: 'ok',
    kind: e.kind,
    file: e.file,
    bytes: e.bytes,
    sha256: e.sha256,
    source: e.source,
    detail: e.detail,
  })
}

/**
 * An engine export on its way to the browser: the bytes pass unchanged,
 * a SHA-256 runs over them, and the record is written once the last byte
 * has gone out (a download the browser abandons leaves no record). Only a
 * successful answer is recorded; the response says whether the console
 * keeps an audit trail at all.
 */
export function custodied(res: Response, principal: Principal, kind: CustodyKind, path: string, suggested: string | null): Response {
  const headers = new Headers(res.headers)
  headers.set(CUSTODY_HEADER, custodyState())
  if (!res.ok || !res.body) return new Response(res.body, { status: res.status, headers })
  const file = fileNameFrom(res.headers.get('content-disposition')) ?? (suggested ? cleanFileName(suggested) : null) ?? `${kind}.bin`
  const hash = createHash('sha256')
  let bytes = 0
  const tap = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hash.update(chunk)
      bytes += chunk.byteLength
      controller.enqueue(chunk)
    },
    flush() {
      recordExport(principal, { kind, path, file, sha256: hash.digest('hex'), bytes, source: 'engine' })
    },
  })
  return new Response(res.body.pipeThrough(tap), { status: res.status, headers })
}
