// v2 · the counts on the section rail: open alerts (marked when one of them
// is critical), open cases and silent sensors. A count that cannot be known
// right now is left out instead of shown stale: the alerts while the engine
// is down, the cases or the sensors while their list could not be read.
import type { SfAlert } from '@/lib/console-types'
import { statusOf } from './alerts-model'

export type RailCounts = { alerts: number; critical: boolean; cases: number | null; silent: number | null }

export function railCounts(input: {
  alerts: readonly Pick<SfAlert, 'status' | 'severity'>[]
  engineDown: boolean
  cases: readonly { status: string }[] | null
  silent: number | null
}): RailCounts {
  const open = input.engineDown ? [] : input.alerts.filter((a) => statusOf(a) !== 'closed')
  return {
    alerts: open.length,
    critical: open.some((a) => a.severity === 'critical'),
    cases: input.cases ? input.cases.filter((c) => c.status !== 'closed').length : null,
    silent: input.silent,
  }
}
