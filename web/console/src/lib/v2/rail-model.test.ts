import { describe, expect, test } from 'bun:test'
import { railCounts } from './rail-model'

describe('rail counts', () => {
  const alerts = [
    { severity: 'critical' as const, status: 'closed' as const },
    { severity: 'high' as const },
    { severity: 'low' as const, status: 'acknowledged' as const },
  ]
  test('open alerts, marked critical only when an open one is critical', () => {
    expect(railCounts({ alerts, engineDown: false, cases: null, silent: null })).toEqual({ alerts: 2, critical: false, cases: null, silent: null })
    const withCritical = [...alerts, { severity: 'critical' as const, status: 'new' as const }]
    expect(railCounts({ alerts: withCritical, engineDown: false, cases: null, silent: null }).critical).toBe(true)
  })
  test('nothing stale while the engine is down', () => {
    expect(railCounts({ alerts, engineDown: true, cases: null, silent: null })).toEqual({ alerts: 0, critical: false, cases: null, silent: null })
  })
  test('open cases and silent sensors when their lists were read', () => {
    const cases = [{ status: 'open' }, { status: 'contained' }, { status: 'closed' }]
    expect(railCounts({ alerts: [], engineDown: false, cases, silent: 3 })).toEqual({ alerts: 0, critical: false, cases: 2, silent: 3 })
  })
})
