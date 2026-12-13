import { describe, expect, test } from 'bun:test'
import { SAVED_QUERIES_KEY } from './investigate-model'
import { ALERT_SEARCHES_KEY } from './saved-alert-searches'
import {
  CARRYOVER_KEY,
  CLASSIC_SEARCHES_KEY,
  carryOverClassicSearches,
  classicEventQuery,
  mergeClassicSearches,
  parseClassicSearches,
} from './saved-search-carryover'

const id = (n: number) => n.toString(16).padStart(32, '0')

function classicStore(items: unknown[]): string {
  return JSON.stringify({ version: 1, items })
}

const critical = { id: id(1), name: 'Críticas abiertas', lens: { kind: 'alerts', severity: 'critical', state: 'open', scope: 'live', q: '' } }
const kerberos = { id: id(2), name: 'Kerberos en el histórico', lens: { kind: 'alerts', severity: 'all', state: 'all', scope: 'history', q: 'kerberos' } }
const encoded = { id: id(3), name: 'PowerShell codificado', lens: { kind: 'events', eventType: 'process.create', q: 'powershell -enc' } }

function memory(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed))
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  }
}

describe('classic saved searches carried over', () => {
  test('reads alert lenses and feed searches, skipping what cannot be read back exactly', () => {
    const parsed = parseClassicSearches(
      classicStore([
        critical,
        encoded,
        { id: id(4), name: 'Mal', lens: { kind: 'alerts', severity: 'urgent', state: 'all', scope: 'live', q: '' } },
        { id: 'not-an-id', name: 'Sin id', lens: critical.lens },
        { id: id(5), name: '', lens: critical.lens },
        'junk',
      ]),
    )
    expect(parsed).toEqual([
      { kind: 'alerts', id: id(1), name: 'Críticas abiertas', sev: 'critical', state: 'open', scope: 'live', q: '' },
      { kind: 'events', id: id(3), name: 'PowerShell codificado', eventType: 'process.create', q: 'powershell -enc' },
    ])
    expect(parseClassicSearches(null)).toEqual([])
    expect(parseClassicSearches('{not json')).toEqual([])
    expect(parseClassicSearches(JSON.stringify({ version: 2, items: [critical] }))).toEqual([])
  })

  test('a feed search becomes an Investigar query with its type and its text as one phrase', () => {
    expect(classicEventQuery('process.create', 'powershell -enc')).toBe('tipo:process.create "powershell -enc"')
    expect(classicEventQuery('all', 'certutil')).toBe('certutil')
    expect(classicEventQuery('all', '  ')).toBe('')
  })

  test('names already used in the v2 keep the v2 entry; full lists take no more', () => {
    const v2Alerts = [{ id: id(9), name: 'críticas ABIERTAS', lens: { sev: 'high' as const, state: 'all' as const, assignee: 'mine' as const, q: '' }, scope: 'live' as const }]
    const merged = mergeClassicSearches(parseClassicSearches(classicStore([critical, kerberos, encoded])), v2Alerts, [])
    expect(merged.added).toBe(2)
    expect(merged.alerts.map((s) => s.name)).toEqual(['críticas ABIERTAS', 'Kerberos en el histórico'])
    expect(merged.alerts[1]).toEqual({ id: id(2), name: 'Kerberos en el histórico', lens: { sev: 'all', state: 'all', assignee: 'all', q: 'kerberos' }, scope: 'history' })
    expect(merged.queries).toEqual([{ id: id(3), name: 'PowerShell codificado', q: 'tipo:process.create "powershell -enc"' }])
    const full = Array.from({ length: 20 }, (_, i) => ({ id: id(100 + i), name: `q${i}`, q: 'x' }))
    expect(mergeClassicSearches(parseClassicSearches(classicStore([encoded])), [], full).added).toBe(0)
  })

  test('runs once per browser and leaves the classic store as it was', () => {
    const store = memory({ [CLASSIC_SEARCHES_KEY]: classicStore([critical, encoded]) })
    expect(carryOverClassicSearches(store)).toBe(2)
    expect(JSON.parse(store.data.get(ALERT_SEARCHES_KEY) ?? '[]')).toHaveLength(1)
    expect(JSON.parse(store.data.get(SAVED_QUERIES_KEY) ?? '[]')).toHaveLength(1)
    expect(store.data.get(CLASSIC_SEARCHES_KEY)).toBe(classicStore([critical, encoded]))
    expect(store.data.get(CARRYOVER_KEY)).toBe('1')
    expect(carryOverClassicSearches(store)).toBeNull()
  })

  test('without classic searches it only marks itself done', () => {
    const store = memory()
    expect(carryOverClassicSearches(store)).toBe(0)
    expect(store.data.has(ALERT_SEARCHES_KEY)).toBe(false)
    expect(store.data.get(CARRYOVER_KEY)).toBe('1')
  })

  test('a storage that refuses writes is not marked done', () => {
    const store = {
      getItem: (k: string) => (k === CLASSIC_SEARCHES_KEY ? classicStore([critical]) : null),
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(carryOverClassicSearches(store)).toBeNull()
  })
})
