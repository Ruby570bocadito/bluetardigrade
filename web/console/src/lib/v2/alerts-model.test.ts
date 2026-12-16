import { describe, expect, test } from 'bun:test'
import type { SfAlert } from '@/lib/console-types'
import {
  DEFAULT_LENS, boardColumns, bulkChanges, focusStart, groupByHost, isFiltering, matchesQuery, otherTags, queueAlerts,
  queueViewFromParam, setSearchParam, severityChips, statusOf, techniqueIds, timelineDots, v2AlertLink, linkedAlertQuery, withLifecycle, suppressionPairs,
  alertsCsv, alertsJsonl, exportStamp,
} from './alerts-model'

function alert(over: Partial<SfAlert>): SfAlert {
  return {
    id: over.id ?? Math.random().toString(16).slice(2),
    timestamp: '2026-11-16T10:00:00Z',
    rule_id: 'r1',
    rule_name: 'Regla',
    severity: 'low',
    host: 'PC-01',
    event_id: 'e1',
    event_type: 'process.create',
    summary: '',
    matched_on: [],
    tags: [],
    ...over,
  } as SfAlert
}

const queue = [
  alert({ id: 'a', severity: 'critical', host: 'WS-014', rule_name: 'Volcado de credenciales', timestamp: '2026-11-16T10:05:00Z' }),
  alert({ id: 'b', severity: 'high', host: 'SRV-DC01', status: 'acknowledged', assignee: 'ana', timestamp: '2026-11-16T10:09:00Z' }),
  alert({ id: 'c', severity: 'high', host: 'WS-020', status: 'closed', timestamp: '2026-11-16T09:00:00Z' }),
  alert({ id: 'd', severity: 'low', host: 'WS-014', user: 'CORP\\luis', attributes: { parent: 'winword.exe' }, timestamp: '2026-11-16T10:01:00Z' }),
]

describe('queueAlerts', () => {
  test('the default lens shows every alert, newest first', () => {
    expect(queueAlerts(queue, DEFAULT_LENS, 'ana').map((a) => a.id)).toEqual(['b', 'a', 'd', 'c'])
  })

  test('severity, state and assignment narrow the queue like the classic one', () => {
    expect(queueAlerts(queue, { ...DEFAULT_LENS, sev: 'high' }, 'ana').map((a) => a.id)).toEqual(['b', 'c'])
    expect(queueAlerts(queue, { ...DEFAULT_LENS, state: 'open' }, 'ana').map((a) => a.id)).toEqual(['b', 'a', 'd'])
    expect(queueAlerts(queue, { ...DEFAULT_LENS, state: 'new' }, 'ana').map((a) => a.id)).toEqual(['a', 'd'])
    expect(queueAlerts(queue, { ...DEFAULT_LENS, assignee: 'mine' }, 'ANA').map((a) => a.id)).toEqual(['b'])
    expect(queueAlerts(queue, { ...DEFAULT_LENS, assignee: 'unassigned' }, 'ana').map((a) => a.id)).toEqual(['a', 'd', 'c'])
  })

  test('the search reads rule, host, user and what the source observed', () => {
    expect(queueAlerts(queue, { ...DEFAULT_LENS, q: 'ws-014' }, '').map((a) => a.id)).toEqual(['a', 'd'])
    expect(queueAlerts(queue, { ...DEFAULT_LENS, q: 'winword' }, '').map((a) => a.id)).toEqual(['d'])
    expect(matchesQuery(queue[0], '  credenciales ')).toBe(true)
  })
})

describe('severityChips', () => {
  test('counts each severity under the rest of the lens, not under its own severity filter', () => {
    const chips = severityChips(queue, { ...DEFAULT_LENS, sev: 'critical', state: 'open' }, '')
    expect(chips).toEqual({ all: 3, critical: 1, high: 1, medium: 0, low: 1, info: 0 })
  })
})

describe('helpers', () => {
  test('isFiltering is false only for the default lens', () => {
    expect(isFiltering(DEFAULT_LENS)).toBe(false)
    expect(isFiltering({ ...DEFAULT_LENS, q: '  ' })).toBe(false)
    expect(isFiltering({ ...DEFAULT_LENS, assignee: 'mine' })).toBe(true)
  })

  test('an alert without lifecycle is new', () => {
    expect(statusOf({})).toBe('new')
    expect(statusOf({ status: 'closed' })).toBe('closed')
  })

  test('tags split into ATT&CK techniques and the rest', () => {
    const tags = ['attack.credential-access', 'attack.t1003.001', 'attack.T1003.001', 'attack.t1059', 'pack:core']
    expect(techniqueIds(tags)).toEqual(['T1003.001', 'T1059'])
    expect(otherTags(tags)).toEqual(['pack:core'])
  })

  test('links keep their parameters encoded', () => {
    expect(v2AlertLink('0123456789abcdef')).toBe('/v2/alertas?alert=0123456789abcdef')
  })
})

describe('linked alerts', () => {
  test('an engine id is looked up by the search text, a composite key is not', () => {
    expect(linkedAlertQuery('881ce49d58c494ce')).toBe('/api/alerts/search?limit=25&q=881ce49d58c494ce')
    expect(linkedAlertQuery('2026-11-27T10:00:05Z\x1fev\x1frule')).toBeNull()
    expect(linkedAlertQuery('')).toBeNull()
  })

  test('triage decisions from the stream land on a looked-up alert, the freshest winning', () => {
    const a = { id: 'aaaaaaaaaaaaaaaa', status: 'new', status_at: '2026-11-27T10:00:00Z' } as unknown as SfAlert
    const updated = withLifecycle(a, [
      { alert_id: 'aaaaaaaaaaaaaaaa', status: 'closed', at: '2026-11-27T10:05:00Z' },
      { alert_id: 'aaaaaaaaaaaaaaaa', status: 'acknowledged', at: '2026-11-27T10:02:00Z' },
      { alert_id: 'bbbbbbbbbbbbbbbb', status: 'closed', at: '2026-11-27T11:00:00Z' },
    ])
    expect(updated.status).toBe('closed')
    expect(withLifecycle(a, []).status).toBe('new')
  })
})

describe('suppression pairs', () => {
  const a = (rule_id: string, host: string) => ({ rule_id, rule_name: `R ${rule_id}`, host })
  test('one per rule and host, host compared without case', () => {
    expect(suppressionPairs([a('r1', 'WS-1'), a('r1', 'ws-1'), a('r2', 'WS-1'), a('r1', 'WS-2')], false)).toEqual([
      { rule_id: 'r1', rule_name: 'R r1', host: 'WS-1' },
      { rule_id: 'r2', rule_name: 'R r2', host: 'WS-1' },
      { rule_id: 'r1', rule_name: 'R r1', host: 'WS-2' },
    ])
  })
  test('every host means one per rule with no host', () => {
    expect(suppressionPairs([a('r1', 'WS-1'), a('r1', 'WS-2'), a('r2', 'WS-1')], true)).toEqual([
      { rule_id: 'r1', rule_name: 'R r1', host: '' },
      { rule_id: 'r2', rule_name: 'R r2', host: '' },
    ])
  })
})

describe('export of a selection', () => {
  const picked = [
    alert({ id: 'aa01', severity: 'critical', rule_id: 'r9', rule_name: 'Volcado, de LSASS', host: 'SRV-DC01', user: 'CORP\\ana', summary: '=cmd|calc' }),
    alert({ id: 'aa02', status: 'closed', summary: 'dijo "hola"' }),
  ]
  test('CSV with the header, the state of each alert and guarded cells', () => {
    const lines = alertsCsv(picked).trimEnd().split('\n')
    expect(lines[0]).toBe('id,timestamp,severity,rule_id,rule_name,host,user,event_type,status,summary')
    expect(lines[1]).toBe(`aa01,2026-11-16T10:00:00Z,critical,r9,"Volcado, de LSASS",SRV-DC01,CORP\\ana,process.create,new,'=cmd|calc`)
    expect(lines[2]).toBe('aa02,2026-11-16T10:00:00Z,low,r1,Regla,PC-01,,process.create,closed,"dijo ""hola"""')
  })
  test('JSON Lines with one alert per line, as it came', () => {
    const lines = alertsJsonl(picked).trimEnd().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0]).rule_name).toBe('Volcado, de LSASS')
  })
  test('the file stamp is the UTC time without separators that break file names', () => {
    expect(exportStamp(new Date('2026-12-13T14:05:09.120Z'))).toBe('2026-12-13-14-05-09')
  })
})

describe('views of the queue', () => {
  test('the view and the query string keys', () => {
    expect([queueViewFromParam('tablero'), queueViewFromParam('foco'), queueViewFromParam('otra'), queueViewFromParam(null)]).toEqual([
      'tablero', 'foco', 'lista', 'lista',
    ])
    expect(setSearchParam('?sev=high', 'vista', 'tablero')).toBe('?sev=high&vista=tablero')
    expect(setSearchParam('?vista=tablero', 'vista', null)).toBe('')
  })

  test('timeline: the last hour from start (0) to now (1), the rest counted apart', () => {
    const now = Date.parse('2026-11-16T10:10:00Z')
    const { dots, older } = timelineDots(queue, now)
    // a 10:05 -> 55 min into the window; c 09:00 is older than an hour
    expect(older).toBe(1)
    expect(dots.find((d) => d.key === 'a')!.x).toBeCloseTo(55 / 60, 5)
    expect(dots.map((d) => d.key).sort()).toEqual(['a', 'b', 'd'])
  })

  test('groups by host, the worst host first, each in queue order', () => {
    const groups = groupByHost(queueAlerts(queue, DEFAULT_LENS, ''))
    expect(groups.map((g) => [g.host, g.alerts.map((a) => a.id), g.worst])).toEqual([
      ['WS-014', ['a', 'd'], 'critical'],
      ['SRV-DC01', ['b'], 'high'],
      ['WS-020', ['c'], 'high'],
    ])
    expect(groups[0].counts).toEqual({ critical: 1, high: 0, medium: 0, low: 1, info: 0 })
  })

  test('the board has one column per state', () => {
    const cols = boardColumns(queue)
    expect([cols.new.map((a) => a.id), cols.acknowledged.map((a) => a.id), cols.closed.map((a) => a.id)]).toEqual([['a', 'd'], ['b'], ['c']])
  })

  test('a bulk move only touches what changes and remembers where each alert was', () => {
    const changes = bulkChanges([...queue, alert({ id: undefined, rule_id: 'x' })], 'acknowledged')
    expect(changes).toEqual([
      { id: 'a', key: 'a', from: 'new' },
      { id: 'c', key: 'c', from: 'closed' },
      { id: 'd', key: 'd', from: 'new' },
    ])
  })

  test('focus starts on the open alert, else the first new one', () => {
    const list = queueAlerts(queue, DEFAULT_LENS, '')
    expect(focusStart(list, 'c')).toBe(3)
    expect(focusStart(list, null)).toBe(1)
    expect(focusStart([], null)).toBe(-1)
  })
})
