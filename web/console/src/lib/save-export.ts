// Every download the console offers goes through here (lib/custody.ts):
// the file is handed to the browser, its SHA-256 is computed over the
// exact bytes saved, the console audit trail records the export, and a
// notice shows the hash to the person who made it.

import { CUSTODY_EVENT, CUSTODY_HEADER, EXPORT_HEADER, fileNameFrom, type CustodyKind, type CustodyReceipt } from './custody'
import { engineStatus } from './engine-unarmed'
import { sha256Hex } from './sha256'

function handToBrowser(file: string, mime: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = file
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function announce(receipt: CustodyReceipt): void {
  window.dispatchEvent(new CustomEvent<CustodyReceipt>(CUSTODY_EVENT, { detail: receipt }))
}

async function report(claim: { kind: CustodyKind; file: string; sha256: string; bytes: number; detail?: string }): Promise<boolean | null> {
  try {
    const res = await fetch('/api/console/custody', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(claim),
      cache: 'no-store',
    })
    if (!res.ok) return null
    const doc = (await res.json()) as { recorded?: unknown }
    return doc.recorded === true ? true : doc.recorded === false ? false : null
  } catch {
    return null
  }
}

export type BrowserExport = { kind: CustodyKind; file: string; mime: string; content: string | Uint8Array | Blob; detail?: string }

/** A file the console built: saved, hashed and reported to the audit trail. */
export async function saveExport(e: BrowserExport): Promise<CustodyReceipt> {
  const bytes =
    typeof e.content === 'string'
      ? new TextEncoder().encode(e.content)
      : e.content instanceof Uint8Array
        ? e.content
        : new Uint8Array(await e.content.arrayBuffer())
  handToBrowser(e.file, e.mime, bytes)
  const sha256 = await sha256Hex(bytes)
  const recorded = await report({ kind: e.kind, file: e.file, sha256, bytes: bytes.byteLength, detail: e.detail })
  const receipt: CustodyReceipt = { kind: e.kind, file: e.file, sha256, bytes: bytes.byteLength, recorded }
  announce(receipt)
  return receipt
}

export class ExportError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`HTTP ${status}`)
  }
}

/**
 * A file the engine produces (alert and event exports, reports): fetched
 * through the console, which hashes and records it on the way, saved with
 * the engine's own bytes and file name, and hashed again here to show it.
 */
export async function saveEngineExport(e: { kind: CustodyKind; path: string; file: string }): Promise<CustodyReceipt> {
  const res = await fetch(`/api/engine${e.path}`, { headers: { [EXPORT_HEADER]: e.kind, 'x-sf-export-file': e.file }, cache: 'no-store' })
  const status = engineStatus(res)
  if (status < 200 || status >= 300) throw new ExportError(status, await res.text().catch(() => ''))
  const file = fileNameFrom(res.headers.get('content-disposition')) ?? e.file
  const bytes = new Uint8Array(await res.arrayBuffer())
  handToBrowser(file, res.headers.get('content-type') ?? 'application/octet-stream', bytes)
  const sha256 = await sha256Hex(bytes)
  const state = res.headers.get(CUSTODY_HEADER)
  const receipt: CustodyReceipt = { kind: e.kind, file, sha256, bytes: bytes.byteLength, recorded: state === 'on' ? true : state === 'off' ? false : null }
  announce(receipt)
  return receipt
}

/** A data: URL (a PNG drawn on a canvas) as bytes. */
export function dataUrlBytes(url: string): Uint8Array {
  const comma = url.indexOf(',')
  const meta = url.slice(0, comma)
  const payload = url.slice(comma + 1)
  if (meta.endsWith(';base64')) return Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))
  return new TextEncoder().encode(decodeURIComponent(payload))
}
