'use client'

// Alertas · exportar la selección: CSV for a spreadsheet, or JSON Lines with
// each alert as the engine sent it. It only writes a file in this browser,
// so read-only accounts can export too.
import { useRef, useState } from 'react'
import { DownloadSimple } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import type { SfAlert } from '@/lib/console-types'
import { alertsCsv, alertsJsonl, exportStamp } from '@/lib/v2/alerts-model'
import { download } from '../investigate/parts'
import { useDismiss } from '../use-dismiss'
import type { Notice } from './bulk-bar'

export function ExportButton({ alerts, onNotice, up = false }: { alerts: SfAlert[]; onNotice: (n: Notice) => void; up?: boolean }) {
  const { dict } = useI18n()
  const t = dict.v2.alertsView.export
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, box, setOpen)

  function save(format: 'csv' | 'jsonl') {
    const file = `${dict.alertActions.exportName}-${exportStamp(new Date())}.${format}`
    if (format === 'csv') download(file, alertsCsv(alerts), 'text/csv;charset=utf-8', 'alerts-selection', `items=${alerts.length}`)
    else download(file, alertsJsonl(alerts), 'application/x-ndjson', 'alerts-selection', `items=${alerts.length}`)
    setOpen(false)
    onNotice({ message: t.done(alerts.length, file) })
  }

  return (
    <div className="v2-casepick" ref={box}>
      <button type="button" className="v2-btn" aria-expanded={open} aria-haspopup="menu" disabled={alerts.length === 0} onClick={() => setOpen((v) => !v)}>
        <DownloadSimple aria-hidden="true" />
        {t.button}
      </button>
      {open && (
        <div className="v2-alert-pop v2-export-menu" data-up={up} role="menu" aria-label={t.menuAria}>
          <button type="button" role="menuitem" className="v2-casepick-item" onClick={() => save('csv')}>
            <strong>{t.csv}</strong>
            <small className="v2-dim">{t.csvHint}</small>
          </button>
          <button type="button" role="menuitem" className="v2-casepick-item" onClick={() => save('jsonl')}>
            <strong>{t.jsonl}</strong>
            <small className="v2-dim">{t.jsonlHint}</small>
          </button>
        </div>
      )}
    </div>
  )
}
