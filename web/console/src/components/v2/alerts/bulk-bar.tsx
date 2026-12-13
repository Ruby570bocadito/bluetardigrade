'use client'

// What to do with the picked alerts, sliding up from the bottom of the
// queue: acknowledge, close or reopen them all, take them, put them in a
// new or an open incident, or suppress their rules. Every move ends in a
// notice (with the way to undo it where there is one). Without triage
// rights the bar only counts and clears the selection.
import { useState } from 'react'
import { X } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEngine } from '@/components/providers/engine-provider'
import { useConsoleUser } from '@/components/providers/user-session'
import { postAlertAssignBatch } from '@/lib/lifecycle'
import type { SfAlert, SfAlertStatus } from '@/lib/console-types'
import { bulkChanges } from '@/lib/v2/alerts-model'
import { CasePicker } from './case-picker'
import { SuppressButton } from './suppress-button'
import { undoWrite, useStatusWriter } from './writes'

export type Notice = { message: string; undo?: () => Promise<void>; link?: { href: string; label: string } }

export function BulkBar({ alerts, onClear, onNotice }: { alerts: SfAlert[]; onClear: () => void; onNotice: (n: Notice) => void }) {
  const { dict } = useI18n()
  const t = dict.v2.alertsView
  const w = dict.alertActions
  const me = useConsoleUser()
  const { refresh } = useEngine()
  const write = useStatusWriter()
  const [busy, setBusy] = useState(false)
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
    const result = await write(changes, to)
    setBusy(false)
    const parts = [result.ok ? t.toast.done[to](result.ok) : '', result.failed ? t.toast.failed(result.failed, result.firstError) : '']
    onNotice({ message: parts.filter(Boolean).join(' · '), undo: result.done.length ? () => undoWrite(write, result.done) : undefined })
    onClear()
  }

  async function takeThem() {
    if (ids.length === 0 || busy) return
    setBusy(true)
    const ack = await postAlertAssignBatch(ids, me.name, me.mode === 'users' ? me.name : 'consola')
    setBusy(false)
    if (!ack.ok) {
      onNotice({ message: t.toast.failed(ids.length, ack.error) })
      return
    }
    const failed = ack.result.failed
    onNotice({
      message: [t.toast.assigned(ack.result.assigned.length), failed.length ? t.toast.failed(failed.length, failed[0].error) : '']
        .filter(Boolean)
        .join(' · '),
    })
    refresh()
    onClear()
  }

  return (
    <div className="v2-bulk" role="region" aria-label={w.selectionAria}>
      <strong>{w.selected(alerts.length)}</strong>
      {canTriage && (
        <div className="v2-actions">
          <button type="button" className="v2-btn v2-btn-primary" disabled={busy || counts.acknowledged === 0} onClick={() => void move('acknowledged')}>
            {w.acknowledge(counts.acknowledged)}
          </button>
          <button type="button" className="v2-btn" disabled={busy || counts.closed === 0} onClick={() => void move('closed')}>
            {w.close(counts.closed)}
          </button>
          <button type="button" className="v2-btn" disabled={busy || counts.new === 0} onClick={() => void move('new')}>
            {w.reopen(counts.new)}
          </button>
          {me.name && (
            <button type="button" className="v2-btn" disabled={busy || ids.length === 0} onClick={() => void takeThem()}>
              {t.assignMineBulk(ids.length)}
            </button>
          )}
          <CasePicker alerts={alerts} onNotice={onNotice} onDone={onClear} up />
          <SuppressButton alerts={alerts} onNotice={onNotice} onDone={onClear} up />
        </div>
      )}
      <button type="button" className="v2-icon-btn" aria-label={w.clearSelection} onClick={onClear}>
        <X aria-hidden="true" />
      </button>
    </div>
  )
}
