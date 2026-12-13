'use client'

// An alert link (a notification, a bookmark, another section) can name an
// alert that already left the live ring. The engine's alert search matches
// alert ids, so that one alert is looked up in the history by its id and
// opened directly: the queue keeps its lens and nothing depends on which
// history page the alert would fall on.
import { useEffect, useState } from 'react'
import { alertKey, engineApiBase, mapAlert, readEngineJson } from '@/lib/engine-client'
import type { AlertSearchPage } from '@/lib/alert-search'
import type { SfAlert } from '@/lib/console-types'
import { linkedAlertQuery } from '@/lib/v2/alerts-model'

export type LinkedLookup = { state: 'idle' | 'looking' | 'found' | 'gone' | 'error'; alert: SfAlert | null }

export function useLinkedAlert(key: string | null): LinkedLookup {
  const [result, setResult] = useState<{ key: string } & LinkedLookup>({ key: '', state: 'idle', alert: null })

  useEffect(() => {
    if (!key) return undefined
    const path = linkedAlertQuery(key)
    if (!path) {
      setResult({ key, state: 'gone', alert: null })
      return undefined
    }
    const ctrl = new AbortController()
    setResult({ key, state: 'looking', alert: null })
    void readEngineJson<AlertSearchPage>(engineApiBase(), path, ctrl.signal)
      .then((raw) => {
        if (ctrl.signal.aborted) return
        const found = (raw.items ?? []).map((a) => mapAlert(a as unknown as Record<string, unknown>)).find((a) => alertKey(a) === key) ?? null
        setResult({ key, state: found ? 'found' : 'gone', alert: found })
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setResult({ key, state: 'error', alert: null })
      })
    return () => ctrl.abort()
  }, [key])

  if (!key) return { state: 'idle', alert: null }
  return result.key === key ? { state: result.state, alert: result.alert } : { state: 'looking', alert: null }
}
