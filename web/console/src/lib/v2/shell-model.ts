// v2 · small pieces of the top bar: the clock, in local time or in UTC as
// the operator chooses in this browser, and whether the live window holds
// demo data (events from the simulator or the benchmark), which the bar
// says instead of letting it pass for real telemetry.
import type { SfEvent } from '@/lib/console-types'

export const CLOCK_KEY = 'bluetardigrade.v2.clock'

/** The clock's date and time in the console's language, in local time or in UTC. */
export function clockParts(now: number, lang: 'es' | 'en', utc: boolean): { date: string; time: string } {
  const locale = lang === 'en' ? 'en-GB' : 'es-ES'
  const zone = utc ? { timeZone: 'UTC' } : {}
  const at = new Date(now)
  return {
    date: at.toLocaleDateString(locale, { day: '2-digit', month: 'short', ...zone }),
    time: at.toLocaleTimeString(locale, { hour12: false, ...zone }),
  }
}

/** Whether this browser asked for the clock in UTC (anything else, or a blocked storage, is local time). */
export function readClockUtc(storage: Pick<Storage, 'getItem'> | undefined): boolean {
  try {
    return storage?.getItem(CLOCK_KEY) === 'utc'
  } catch {
    return false
  }
}

/** Keeps the choice; false when the browser refuses to store it (the clock still switches). */
export function writeClockUtc(storage: Pick<Storage, 'setItem'> | undefined, utc: boolean): boolean {
  try {
    storage?.setItem(CLOCK_KEY, utc ? 'utc' : 'local')
    return storage !== undefined
  } catch {
    return false
  }
}

/** Whether any event of the live window came from the simulator or the benchmark. */
export function demoInWindow(events: readonly Pick<SfEvent, 'source'>[]): boolean {
  return events.some((e) => e.source === 'simulate' || e.source === 'bench')
}
