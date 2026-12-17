'use client'

// The case's alerts that left the console's live window, looked up one
// by one in the engine's alert search: found ones come back from the
// history, and the ones the engine no longer has at all (deleted, or
// aged out of the store) are named as such, so a case never presents
// references that lead nowhere as if they were fine. Bounded: past
// MAX_LOOKUPS ids the rest stay counted as "outside the window".
import { useEffect, useMemo, useState } from 'react'
import { alertKey, engineApiBase, mapAlert, readEngineJson } from '@/lib/engine-client'
import type { SfAlert } from '@/lib/console-types'
import { linkedAlertQuery } from '@/lib/v2/alerts-model'
import type { AlertSearchPage } from '@/lib/alert-search'

export const MAX_LOOKUPS = 25

export type CaseHistory = {
  /** looked up and found in the engine's history */
  found: SfAlert[]
  /** ids the engine answered for and does not have */
  gone: string[]
  /** lookups still running */
  looking: number
  /** ids past the lookup bound, or whose lookup failed: not known either way */
  unknown: number
}

export function useCaseHistory(ids: readonly string[]): CaseHistory {
  const key = ids.join(',')
  const [state, setState] = useState<{ key: string; found: SfAlert[]; gone: string[]; failed: number; done: number }>({ key: '', found: [], gone: [], failed: 0, done: 0 })
  const checked = useMemo(() => ids.slice(0, MAX_LOOKUPS), [key]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (checked.length === 0) return undefined
    const ctrl = new AbortController()
    setState({ key, found: [], gone: [], failed: 0, done: 0 })
    for (const id of checked) {
      const path = linkedAlertQuery(id)
      if (!path) {
        setState((s) => (s.key === key ? { ...s, gone: [...s.gone, id], done: s.done + 1 } : s))
        continue
      }
      void readEngineJson<AlertSearchPage>(engineApiBase(), path, ctrl.signal)
        .then((raw) => {
          if (ctrl.signal.aborted) return
          const hit = (raw.items ?? []).map((a) => mapAlert(a as unknown as Record<string, unknown>)).find((a) => alertKey(a) === id) ?? null
          setState((s) => (s.key !== key ? s : hit ? { ...s, found: [...s.found, hit], done: s.done + 1 } : { ...s, gone: [...s.gone, id], done: s.done + 1 }))
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setState((s) => (s.key === key ? { ...s, failed: s.failed + 1, done: s.done + 1 } : s))
        })
    }
    return () => ctrl.abort()
  }, [key, checked])

  if (checked.length === 0) return { found: [], gone: [], looking: 0, unknown: 0 }
  const mine = state.key === key ? state : { found: [], gone: [], failed: 0, done: 0 }
  return {
    found: mine.found,
    gone: mine.gone,
    looking: checked.length - mine.done,
    unknown: ids.length - checked.length + mine.failed,
  }
}
