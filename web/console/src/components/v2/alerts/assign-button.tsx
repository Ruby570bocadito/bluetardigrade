'use client'

// Alertas · asignar la selección: to me, to someone else by name, or no one.
// One batch write to the engine (lib/lifecycle): a stale selection comes
// back as per-alert failures in the notice instead of hiding the ones that
// made it. The queue follows through the stream; the refresh covers a
// stream that is down for a moment.
import { useRef, useState } from 'react'
import { UserPlus } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEngine } from '@/components/providers/engine-provider'
import { useConsoleUser } from '@/components/providers/user-session'
import { postAlertAssignBatch } from '@/lib/lifecycle'
import type { SfAlert } from '@/lib/console-types'
import { useDismiss } from '../use-dismiss'
import type { Notice } from './bulk-bar'

export function AssignButton({ alerts, onNotice, onDone, up = false }: { alerts: SfAlert[]; onNotice: (n: Notice) => void; onDone?: () => void; up?: boolean }) {
  const { dict } = useI18n()
  const t = dict.v2.alertsView
  const words = dict.alerts
  const me = useConsoleUser()
  const { refresh } = useEngine()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, box, setOpen)
  const ids = alerts.map((a) => a.id).filter((id): id is string => !!id)
  // signed with the session account when there are accounts, like every triage write
  const by = me.mode === 'users' ? me.name : 'consola'

  async function assign(assignee: string) {
    if (busy || ids.length === 0) return
    setBusy(true)
    const ack = await postAlertAssignBatch(ids, assignee, by)
    setBusy(false)
    setOpen(false)
    if (!ack.ok) return onNotice({ message: t.toast.failed(ids.length, ack.error) })
    const { assigned, failed } = ack.result
    const done =
      assignee === '' ? t.assign.cleared(assigned.length) : assignee === me.name ? t.toast.assigned(assigned.length) : t.assign.toOther(assigned.length, assignee)
    onNotice({ message: [done, failed.length ? t.toast.failed(failed.length, failed[0].error) : ''].filter(Boolean).join(' · ') })
    setName('')
    refresh()
    onDone?.()
  }

  return (
    <div className="v2-casepick" ref={box}>
      <button type="button" className="v2-btn" aria-expanded={open} aria-haspopup="dialog" disabled={busy || ids.length === 0} onClick={() => setOpen((v) => !v)}>
        <UserPlus aria-hidden="true" />
        {t.assign.button(ids.length)}
      </button>
      {open && (
        <div className="v2-alert-pop v2-assign" data-up={up} role="dialog" aria-label={t.assign.menuAria}>
          {me.name && (
            <button type="button" className="v2-casepick-item" disabled={busy} onClick={() => void assign(me.name)}>
              <strong>{words.mineOption(me.name)}</strong>
            </button>
          )}
          <form
            className="v2-assign-other"
            onSubmit={(e) => {
              e.preventDefault()
              const who = name.trim()
              if (who) void assign(who)
            }}
          >
            <label className="v2-field">
              <span>{words.otherOption}</span>
              <input className="v2-input" value={name} maxLength={200} placeholder={words.namePlaceholder} onChange={(e) => setName(e.target.value)} />
            </label>
            <button type="submit" className="v2-btn v2-btn-primary" disabled={busy || !name.trim()}>
              {words.submitAssign}
            </button>
          </form>
          <button type="button" className="v2-casepick-item" disabled={busy} onClick={() => void assign('')}>
            <strong>{words.noneOption}</strong>
          </button>
        </div>
      )}
    </div>
  )
}
