// Engine surfaces that are not armed, without browser console errors.
//
// The engine answers a read of a surface it was not started with as 404
// (the active-response reads, on purpose: an anonymous probe must not
// tell "disarmed" from "does not exist") or 501 (every other armed
// feature: Active Directory, notifications, the battery, forensics...).
// The console polls some of them on every page, and a browser logs each
// non-2xx answer as an error: a console without active response showed
// dozens per load. The proxy (app/api/engine) has already authenticated
// the caller, and the UI tells it "disarmed" anyway, so it answers those
// reads with 200 and the engine's status in this header; the console's
// readers restore that status before anything looks at the answer.

export const UNARMED_HEADER = 'x-sf-unarmed'

/** GET paths whose 404 means "not armed" rather than "no such thing". */
const UNARMED_404 = new Set(['/api/respond/state', '/api/respond/audit'])

/** Whether the proxy turns this engine answer into a 200 carrying the header. */
export function unarmedStatus(path: string, status: number): number | null {
  if (status === 501) return 501
  if (status === 404 && UNARMED_404.has(path)) return 404
  return null
}

/** The status the engine really answered: the header's, when the proxy set it. */
export function engineStatus(res: Pick<Response, 'status' | 'headers'>): number {
  const unarmed = Number(res.headers.get(UNARMED_HEADER))
  return Number.isInteger(unarmed) && unarmed >= 400 ? unarmed : res.status
}
