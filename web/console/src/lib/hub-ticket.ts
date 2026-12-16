// Short-lived tickets for the analyst hub (web/console-service).
//
// The hub authenticates every socket against HUB_ACCESS_TOKEN. Handing
// that secret to the browser made it a credential that outlived the
// session: it kept working after sign-out, a disabled account or a
// password change, and any script on the page could read it. The console
// now hands out a ticket instead: `t1.<exp>.<nonce>.<mac>`, where mac is
// HMAC-SHA256 over `t1.<exp>.<nonce>` keyed with HUB_ACCESS_TOKEN and exp
// is a Unix time a couple of minutes ahead. The hub checks the mac and
// the expiry (console-service/hub.ts, hubTicketValid); the browser asks
// for a fresh ticket on every connection attempt. The secret itself never
// leaves the servers.

import { createHmac, randomBytes } from 'node:crypto'

/** How long a ticket opens a socket, in seconds. */
export const HUB_TICKET_TTL_S = 120

export function mintHubTicket(secret: string, nowMs = Date.now(), nonce = randomBytes(12).toString('base64url')): string {
  const exp = Math.floor(nowMs / 1000) + HUB_TICKET_TTL_S
  const body = `t1.${exp}.${nonce}`
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`
}
