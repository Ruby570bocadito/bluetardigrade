// POST /api/console/custody: a file the browser built (a selection of
// alerts, a case report, a forensic bundle...) and just handed to the
// person who asked for it. The browser reports what it was, the file
// name, its size and its SHA-256; this route adds who and when from the
// session and writes the line to the console's audit trail. Any signed-in
// account may report its own exports; nothing else is written.

import { principalFor, unauthorizedResponse } from '@/lib/access'
import { readClaim } from '@/lib/custody'
import { custodyState, recordExport } from '@/lib/custody-server'
import { crossSiteContext, hostAllowed } from '@/lib/request-guard'

export const dynamic = 'force-dynamic'

const MAX_BODY = 2048

export async function POST(request: Request): Promise<Response> {
  if (!hostAllowed(request) || crossSiteContext(request)) {
    return Response.json({ error: 'cross_site', hint: 'Solo la propia consola puede anotar sus exportaciones.' }, { status: 403 })
  }
  const principal = await principalFor(request)
  if (!principal) return unauthorizedResponse()
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return Response.json({ error: 'body_too_large' }, { status: 413 })
  const raw = await request.text()
  if (raw.length > MAX_BODY) return Response.json({ error: 'body_too_large' }, { status: 413 })
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return Response.json({ error: 'bad_json' }, { status: 400 })
  }
  const claim = readClaim(body)
  if (!claim) return Response.json({ error: 'bad_claim' }, { status: 400 })
  recordExport(principal, { ...claim, path: `consola/${claim.kind}`, source: 'browser' })
  return Response.json({ recorded: custodyState() === 'on' }, { headers: { 'cache-control': 'no-store' } })
}
