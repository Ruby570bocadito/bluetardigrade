import { describe, expect, test } from 'bun:test'
import type { SfAlert } from '@/lib/console-types'
import {
  alertTimestamps,
  analyticsTabFromParam,
  attackQueueLink,
  share,
  sourceEntries,
  tacticBatteryLink,
  tacticEntries,
  v2AnalyticsLink,
  weekWindowPath,
} from './analytics-model'

const a = (over: Partial<SfAlert>) => ({ tags: [], ...over }) as SfAlert

describe('analytics', () => {
  test('the tab comes from the URL and the link writes it back', () => {
    expect(analyticsTabFromParam('actividad')).toBe('actividad')
    expect(analyticsTabFromParam('otra')).toBe('deteccion')
    expect(analyticsTabFromParam(null)).toBe('deteccion')
    expect(v2AnalyticsLink()).toBe('/analitica')
    expect(v2AnalyticsLink('actividad')).toBe('/analitica?vista=actividad')
  })

  test('alerts per tactic, untagged ones as their own slice', () => {
    const entries = tacticEntries(
      [a({ tags: ['attack.credential-access'] }), a({ tags: ['attack.credential_access', 'attack.t1003'] }), a({ tags: [] })],
      'Sin táctica',
    )
    expect(entries).toEqual([
      { key: 'credential-access', label: 'Credenciales', value: 2 },
      { key: '__sin-tactica', label: 'Sin táctica', value: 1 },
    ])
  })

  test('alerts per declared source', () => {
    expect(sourceEntries([a({ source: 'sysmon' }), a({ source: ' sysmon ' }), a({})], 'Sin fuente')).toEqual([
      { key: 'sysmon', label: 'sysmon', value: 2 },
      { key: '__sin-fuente', label: 'Sin fuente', value: 1 },
    ])
  })

  test('shares and links', () => {
    expect(share(1, 3)).toBe('33 %')
    expect(share(0, 0)).toBe('—')
    expect(attackQueueLink('attack.Credential-Access')).toBe('/alertas?q=attack.credential-access')
    expect(attackQueueLink('T1003')).toBe('/alertas?q=t1003')
    expect(tacticBatteryLink('lateral-movement')).toBe('/deteccion?vista=validacion&sc=lateral-movement')
  })

  test('the week read starts at the local midnight that opens the window and is bounded', () => {
    const now = new Date(2026, 11, 16, 17, 30).getTime()
    const path = weekWindowPath(now)
    const since = decodeURIComponent(path.match(/since=([^&]+)/)![1])
    const start = new Date(since)
    expect(start.getHours()).toBe(0)
    expect(start.getMinutes()).toBe(0)
    expect(Math.round((now - start.getTime()) / 86_400_000)).toBe(7)
    expect(path.endsWith('&limit=1000')).toBe(true)
  })

  test('only items with a timestamp reach the grid', () => {
    expect(alertTimestamps([{ timestamp: '2026-12-16T10:00:00Z', id: 'x' }, { id: 'y' }, null, 'z'])).toEqual([{ timestamp: '2026-12-16T10:00:00Z' }])
    expect(alertTimestamps({ error: 'no' })).toEqual([])
  })
})
