// Hands the browser a short-lived ticket for the analyst hub.
//
// The hub (web/console-service) authenticates every socket with
// HUB_ACCESS_TOKEN when it is configured. The secret itself never reaches
// the browser: this same-origin route answers a ticket signed with it
// that opens a socket for two minutes (lib/hub-ticket.ts), and the
// browser asks again on every connection attempt. The request crossed the
// console's own gate first (src/proxy.ts), and the route applies the same
// credential and host-pinning checks as the engine proxy. A loopback hub
// without a token gets an empty string, as before.
//
// The hub reads the engine with the console's own token and answers
// about every machine, so an account limited to host groups
// (lib/users.ts, scopeOf) gets no hub credential: the AI analyst is for
// accounts that see the whole fleet.

import { principalFor, unauthorizedResponse } from '@/lib/access'
import { readRefused } from '@/lib/request-guard'
import { scopeOf } from '@/lib/users'
import { mintHubTicket } from '@/lib/hub-ticket'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const principal = await principalFor(request)
  if (!principal) return unauthorizedResponse()
  const refused = readRefused(request)
  if (refused) return refused
  if (scopeOf(principal)) {
    return Response.json(
      { error: 'scoped_account', hint: 'El analista IA lee todos los equipos: no está disponible para cuentas limitadas a grupos de equipos.' },
      { status: 403, headers: { 'cache-control': 'no-store' } },
    )
  }
  const secret = process.env.HUB_ACCESS_TOKEN || ''
  return Response.json(
    { token: secret ? mintHubTicket(secret) : '' },
    { headers: { 'cache-control': 'no-store' } },
  )
}
