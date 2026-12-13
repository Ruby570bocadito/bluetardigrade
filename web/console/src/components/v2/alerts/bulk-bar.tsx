'use client'

// What to do with the picked alerts, sliding up from the bottom of the
// queue: acknowledge, close or reopen them all with one shared note, assign
// them, put them in a new or an open incident, suppress their rules, export
// them or ask the analyst about them. Every move ends in a notice (with the
// way to undo it where there is one). Without triage rights the bar keeps
// what changes nothing: export, the analyst and clearing the selection.
import { useState } from 'react'
import { Sparkle, X } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useConsoleUser } from '@/components/providers/user-session'
import type { SfAlert, SfAlertStatus } from '@/lib/console-types'
import { bulkChanges } from '@/lib/v2/alerts-model'
import { v2AnalystLink } from '@/lib/v2/investigate-model'
import { AssignButton } from './assign-button'
import { CasePicker } from './case-picker'
import { ExportButton } from './export-button'
import { SuppressButton } from './suppress-button'
import { undoWrite, useStatusWriter } from './writes'

export type Notice = { message: string; undo?: () => Promise<void>; link?: { href: string; label: string } }

export function BulkBar({ alerts, onClear, onNotice }: { alerts: SfAlert[]; onClear: () => void; onNotice: (n: Notice) => void }) {
  const { dict } = useI18n()
  const t = dict.v2.alertsView
  const w = dict.alertActions
  const me = useConsoleUser()
  const write = useStatusWriter()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const canTriage = !me.pending && me.can_triage
  const counts = {
    acknowledged: bulkChanges(alerts, 'acknowledged').length,
    closed: bulkChanges(alerts, 'closed').length,
    new: bulkChanges(alerts, 'new').length,
  }
  const ids = alerts.map((a) => a.id).filter((id): id is string => !!id)

  async function move(to: SfAlertStatus) {
    const changes = bulkChanges(alerts, to)
    if (changes.length === 0 || busy) return
    setBusy(true)
    // the note goes with this decision only; an undo puts the alerts back without it
    const result = await write(changes, to, note.trim())
    setBusy(false)
    const parts = [result.ok ? t.toast.done[to](result.ok) : '', result.failed ? t.toast.failed(result.failed, result.firstError) : '']
    onNotice({ message: parts.filter(Boolean).join(' · '), undo: result.done.length ? () => undoWrite(write, result.done) : undefined })
    setNote('')
    onClear()
  }

  return (
    <div className="v2-bulk" role="region" aria-label={w.selectionAria}>
      <strong>{w.selected(alerts.length)}</strong>
      {canTriage && (
        <input
          className="v2-input v2-bulk-note"
          value={note}
          maxLength={2000}
          placeholder={w.notePlaceholder}
          aria-label={w.noteAria}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      <div className="v2-actions">
        {canTriage && (
          <>
            <button type="button" className="v2-btn v2-btn-primary" disabled={busy || counts.acknowledged === 0} onClick={() => void move('acknowledged')}>
              {w.acknowledge(counts.acknowledged)}
            </button>
            <button type="button" className="v2-btn" disabled={busy || counts.closed === 0} onClick={() => void move('closed')}>
              {w.close(counts.closed)}
            </button>
            <button type="button" className="v2-btn" disabled={busy || counts.new === 0} onClick={() => void move('new')}>
              {w.reopen(counts.new)}
            </button>
            <AssignButton alerts={alerts} onNotice={onNotice} onDone={onClear} up />
            <CasePicker alerts={alerts} onNotice={onNotice} onDone={onClear} up />
            <SuppressButton alerts={alerts} onNotice={onNotice} onDone={onClear} up />
          </>
        )}
        <ExportButton alerts={alerts} onNotice={onNotice} up />
        {ids.length > 0 && (
          <a className="v2-btn" href={v2AnalystLink({ kind: 'alerts', ids })} title={t.analyzeTitle}>
            <Sparkle aria-hidden="true" />
            {t.analyze}
          </a>
        )}
      </div>
      <button type="button" className="v2-icon-btn" aria-label={w.clearSelection} onClick={onClear}>
        <X aria-hidden="true" />
      </button>
    </div>
  )
}
