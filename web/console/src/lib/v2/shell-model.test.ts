import { describe, expect, test } from 'bun:test'
import { CLOCK_KEY, clockParts, demoInWindow, readClockUtc, writeClockUtc } from './shell-model'

describe('the top bar clock', () => {
  const at = Date.parse('2026-12-13T23:30:05Z')
  test('in UTC it shows the UTC time and date, whatever the machine zone', () => {
    expect(clockParts(at, 'es', true)).toEqual({ date: '13 dic', time: '23:30:05' })
    expect(clockParts(at, 'en', true)).toEqual({ date: '13 Dec', time: '23:30:05' })
  })
  test('in local time it uses the 24-hour clock', () => {
    expect(clockParts(at, 'es', false).time).toMatch(/^\d{2}:\d{2}:\d{2}$/)
  })
  test('the choice is kept per browser; anything unreadable is local time', () => {
    const data = new Map<string, string>()
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
    expect(readClockUtc(storage)).toBe(false)
    expect(writeClockUtc(storage, true)).toBe(true)
    expect(data.get(CLOCK_KEY)).toBe('utc')
    expect(readClockUtc(storage)).toBe(true)
    expect(readClockUtc({ getItem: () => { throw new Error('blocked') } })).toBe(false)
    expect(writeClockUtc({ setItem: () => { throw new Error('quota') } }, true)).toBe(false)
    expect(readClockUtc(undefined)).toBe(false)
  })
})

describe('demo data in the live window', () => {
  test('events from the simulator or the benchmark count; real sources do not', () => {
    expect(demoInWindow([{ source: 'sysmon' }, { source: 'etw' }])).toBe(false)
    expect(demoInWindow([{ source: 'sysmon' }, { source: 'simulate' }])).toBe(true)
    expect(demoInWindow([{ source: 'bench' }])).toBe(true)
    expect(demoInWindow([])).toBe(false)
  })
})
