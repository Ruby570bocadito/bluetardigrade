import { describe, expect, test } from 'bun:test'
import type { SfAlert, SfEvent } from '@/lib/console-types'
import { activityByMinute, criticalTally, latestCritical, networkDestinations, nocKey, stepSlide } from './noc-model'

function alert(over: Partial<SfAlert>): SfAlert {
  return {
    id: over.id ?? Math.random().toString(16).slice(2),
    timestamp: '2026-12-13T10:00:00Z',
    rule_id: 'r1',
    rule_name: 'Regla',
    severity: 'low',
    host: 'PC-01',
    event_id: 'e1',
    summary: '',
    tags: [],
    ...over,
  } as SfAlert
}

function event(over: Partial<SfEvent>): SfEvent {
  return { id: 'e', timestamp: '2026-12-13T10:00:00Z', type: 'process.create', host: 'PC-01', ...over } as SfEvent
}

describe('the rotation', () => {
  test('steps wrap at both ends', () => {
    expect(stepSlide(0, 1)).toBe(1)
    expect(stepSlide(2, 1)).toBe(0)
    expect(stepSlide(0, -1)).toBe(2)
    expect(stepSlide(1, -4)).toBe(0)
  })

  test('keys switch, pause, leave, go full screen and jump to a screen', () => {
    expect(nocKey({ key: 'ArrowRight' })).toEqual({ action: 'next' })
    expect(nocKey({ key: 'ArrowLeft' })).toEqual({ action: 'prev' })
    expect(nocKey({ key: ' ' })).toEqual({ action: 'pause' })
    expect(nocKey({ key: 'Escape' })).toEqual({ action: 'exit' })
    expect(nocKey({ key: 'f' })).toEqual({ action: 'fullscreen' })
    expect(nocKey({ key: '3' })).toEqual({ action: 'goto', slide: 2 })
    expect(nocKey({ key: '4' })).toBeNull()
    expect(nocKey({ key: 'x' })).toBeNull()
  })

  test('keys typed into a field or with a modifier are not the wall’s', () => {
    expect(nocKey({ key: 'ArrowRight' }, true)).toBeNull()
    expect(nocKey({ key: 'f', ctrlKey: true })).toBeNull()
    expect(nocKey({ key: '1', altKey: true })).toBeNull()
  })
})

describe('the situation screen', () => {
  test('critical alerts on the queue, split by whether anyone looked at them', () => {
    const tally = criticalTally([
      alert({ severity: 'critical' }),
      alert({ severity: 'critical', status: 'new' }),
      alert({ severity: 'critical', status: 'acknowledged' }),
      alert({ severity: 'critical', status: 'closed' }),
      alert({ severity: 'high' }),
    ])
    expect(tally).toEqual({ open: 3, unreviewed: 2, acknowledged: 1 })
  })

  test('the latest open critical alerts come newest first', () => {
    const list = latestCritical(
      [
        alert({ id: 'old', severity: 'critical', timestamp: '2026-12-13T09:00:00Z' }),
        alert({ id: 'new', severity: 'critical', timestamp: '2026-12-13T10:00:00Z' }),
        alert({ id: 'closed', severity: 'critical', status: 'closed', timestamp: '2026-12-13T11:00:00Z' }),
        alert({ id: 'high', severity: 'high', timestamp: '2026-12-13T11:00:00Z' }),
      ],
      5,
    )
    expect(list.map((a) => a.id)).toEqual(['new', 'old'])
  })

  test('activity is bucketed per minute and says how far back the data reaches', () => {
    const now = Date.parse('2026-12-13T10:00:00Z')
    const act = activityByMinute(
      [
        event({ timestamp: '2026-12-13T09:59:30Z' }),
        event({ timestamp: '2026-12-13T09:59:10Z' }),
        event({ timestamp: '2026-12-13T09:57:30Z' }),
        event({ timestamp: '2026-12-13T08:00:00Z' }),
        event({ timestamp: 'not a date' }),
      ],
      [alert({ severity: 'critical', timestamp: '2026-12-13T09:58:30Z' })],
      now,
      5,
    )
    expect(act.events).toEqual([0, 0, 1, 0, 2])
    expect(act.marks).toEqual([{ minute: 3, severity: 'critical' }])
    expect(act.covered).toBe(3)
  })

  test('without data nothing is covered', () => {
    const act = activityByMinute([], [], Date.parse('2026-12-13T10:00:00Z'), 60)
    expect(act.covered).toBe(0)
    expect(act.events.every((n) => n === 0)).toBe(true)
  })
})

describe('the coverage screen', () => {
  test('network destinations by name when known, busiest first', () => {
    const net = (domain: string | undefined, ip: string) => event({ type: 'network.connect', network: { domain, destination_ip: ip } as SfEvent['network'] })
    const top = networkDestinations(
      [net('github.com', '140.82.112.4'), net('github.com', '140.82.112.4'), net(undefined, '203.0.113.9'), event({ type: 'process.create' })],
      5,
    )
    expect(top).toEqual([
      { key: 'github.com', count: 2 },
      { key: '203.0.113.9', count: 1 },
    ])
  })
})
