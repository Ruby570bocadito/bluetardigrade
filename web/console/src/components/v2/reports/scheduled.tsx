'use client'

// The executive reports the engine writes on its own schedule
// (-report-schedule): when it writes them, the next run, and each file
// with its size and SHA-256. The engine checks every file against the
// hash it recorded when it wrote it and refuses to serve one that no
// longer matches; the list says so. A download goes through the chain of
// custody (lib/save-export.ts), so it is recorded like any other export.
import { useEffect, useState } from 'react'
import { DownloadSimple } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { formatDateTime } from '@/lib/console-types'
import { shortHash } from '@/lib/custody'
import { fetchScheduledReports, scheduledReportPath, type ScheduledReports as Listing } from '@/lib/reports'
import { ExportError, saveEngineExport } from '@/lib/save-export'
import { scheduleParts } from '@/lib/v2/reports-model'
import { formatBytes } from '../respond/parts'

type State = { kind: 'loading' } | { kind: 'off' } | { kind: 'scoped' } | { kind: 'error'; error: string } | { kind: 'ok'; data: Listing }

export function ScheduledReports() {
  const { dict, lang } = useI18n()
  const t = dict.v2.reportsView
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [failed, setFailed] = useState<Record<string, string>>({})

  useEffect(() => {
    let alive = true
    void fetchScheduledReports().then((r) => {
      if (!alive) return
      if (r.ok) setState(r.data.schedule === 'off' && r.data.files.length === 0 ? { kind: 'off' } : { kind: 'ok', data: r.data })
      else if (r.status === 501) setState({ kind: 'off' })
      else if (r.status === 403) setState({ kind: 'scoped' })
      else setState({ kind: 'error', error: r.error })
    })
    return () => {
      alive = false
    }
  }, [])

  async function get(name: string) {
    setFailed((f) => ({ ...f, [name]: '' }))
    try {
      await saveEngineExport({ kind: 'scheduled-report', path: scheduledReportPath(name), file: name })
    } catch (err) {
      setFailed((f) => ({ ...f, [name]: err instanceof ExportError ? `HTTP ${err.status}` : err instanceof Error ? err.message : String(err) }))
    }
  }

  let body: React.ReactNode = null
  if (state.kind === 'loading') body = <p className="v2-small v2-dim">…</p>
  else if (state.kind === 'off') body = <p className="v2-small v2-dim">{t.schOff}</p>
  else if (state.kind === 'scoped') body = <p className="v2-small v2-dim">{t.schScoped}</p>
  else if (state.kind === 'error') body = <p className="v2-small v2-warn">{t.schError(state.error)}</p>
  else {
    const { data } = state
    const spec = scheduleParts(data.schedule)
    const when = spec.every === 'daily' ? t.schDaily(spec.at) : spec.every === 'weekly' ? t.schWeekly(t.schDays[spec.day] ?? spec.day, spec.at) : ''
    body = (
      <>
        {when ? <p className="v2-small">{t.schWhen(when, data.next_run ? formatDateTime(data.next_run, lang) : '')}</p> : <p className="v2-small v2-dim">{t.schOff}</p>}
        {data.files.length === 0 ? (
          <p className="v2-small v2-dim">{t.schNone}</p>
        ) : (
          <ul className="v2-sched-list">
            {data.files.map((f) => (
              <li key={f.name} data-intact={f.intact}>
                <span className="v2-sched-file">
                  <strong className="v2-mono">{f.name}</strong>
                  <span className="v2-small v2-dim">
                    {formatDateTime(f.created, lang)} · {formatBytes(f.bytes)} ·{' '}
                    <span className="v2-mono" title={f.sha256}>
                      SHA-256 {shortHash(f.sha256)}
                    </span>
                  </span>
                  {!f.intact && <span className="v2-small v2-warn">{t.schBroken}</span>}
                  {failed[f.name] && <span className="v2-small v2-warn">{t.error(failed[f.name])}</span>}
                </span>
                <button type="button" className="v2-btn" disabled={!f.intact} onClick={() => void get(f.name)}>
                  <DownloadSimple aria-hidden="true" />
                  {t.schDownload}
                </button>
              </li>
            ))}
          </ul>
        )}
        {data.truncated && <p className="v2-small v2-dim">{t.schTruncated}</p>}
      </>
    )
  }

  return (
    <section className="v2-rep-block v2-sched" aria-labelledby="v2-sched-title">
      <h3 id="v2-sched-title" className="v2-eyebrow">
        {t.schTitle}
      </h3>
      {body}
    </section>
  )
}
