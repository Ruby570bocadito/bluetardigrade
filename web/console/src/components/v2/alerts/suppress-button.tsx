'use client'

// Alertas · suprimir: the picked alerts (or the one open) become
// suppressions in one step, one per rule and host, or per rule on every
// host with its honest warning. The reason is mandatory (it is written to
// the engine's suppressions file) and every suppression can expire. The
// engine applies them at once; it refuses them without -api-write.
import { useEffect, useId, useRef, useState } from 'react'
import { Prohibit } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEngine } from '@/components/providers/engine-provider'
import { createSuppression, expiryInDays } from '@/lib/engine-writes'
import type { SfAlert } from '@/lib/console-types'
import { suppressionPairs } from '@/lib/v2/alerts-model'
import { useDismiss } from '../use-dismiss'
import type { Notice } from './bulk-bar'

const EXPIRY = ['1', '7', '30', 'never'] as const

export function SuppressButton({ alerts, onNotice, onDone, up = false }: { alerts: SfAlert[]; onNotice: (n: Notice) => void; onDone?: () => void; up?: boolean }) {
  const { dict } = useI18n()
  const w = dict.alertActions
  const { refresh } = useEngine()
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false)
  const [allHosts, setAllHosts] = useState(false)
  const [reason, setReason] = useState('')
  const [days, setDays] = useState<(typeof EXPIRY)[number]>('7')
  const [busy, setBusy] = useState(false)
  const pairs = suppressionPairs(alerts, allHosts)
  const expiryText = { '1': w.expiry24h, '7': w.expiry7d, '30': w.expiry30d, never: w.expiryNever }

  useDismiss(open, box, setOpen)
  useEffect(() => {
    if (open) reasonRef.current?.focus()
  }, [open])

  async function submit() {
    if (busy || !reason.trim() || pairs.length === 0) return
    setBusy(true)
    let ok = 0
    const errors: string[] = []
    for (const p of pairs) {
      const res = await createSuppression({ rule_id: p.rule_id, host: p.host || undefined, reason: reason.trim(), expires: days === 'never' ? undefined : expiryInDays(Number(days)) })
      if (res.ok) ok++
      else errors.push(res.status === 403 ? w.apiWriteOff : res.error)
    }
    setBusy(false)
    onNotice({ message: w.suppressResult(ok, errors[0] ?? '') })
    if (ok > 0) {
      refresh()
      setOpen(false)
      setReason('')
      onDone?.()
    }
  }

  return (
    <div className="v2-casepick" ref={box}>
      <button type="button" className="v2-btn" aria-expanded={open} aria-haspopup="dialog" disabled={busy || alerts.length === 0} onClick={() => setOpen((v) => !v)}>
        <Prohibit aria-hidden="true" />
        {w.suppress}
      </button>
      {open && (
        <form
          className="v2-alert-pop v2-suppress"
          data-up={up}
          role="dialog"
          aria-labelledby={`${id}-t`}
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <strong id={`${id}-t`}>{w.suppressTitle(pairs.length)}</strong>
          <p className="v2-small v2-dim">{w.suppressIntro}</p>
          <ul className="v2-suppress-pairs">
            {pairs.map((p) => (
              <li key={`${p.rule_id}|${p.host}`}>
                <span>{p.rule_name}</span>
                <span className="v2-mono v2-dim">{p.host || w.allHosts}</span>
              </li>
            ))}
          </ul>
          <label className="v2-check">
            <input type="checkbox" checked={allHosts} onChange={(e) => setAllHosts(e.target.checked)} />
            {w.applyAll}
          </label>
          {allHosts && <p className="v2-small v2-warn">{w.applyAllWarn}</p>}
          <label className="v2-field">
            <span>{w.reasonLabel}</span>
            <textarea ref={reasonRef} className="v2-input v2-textarea" rows={2} maxLength={500} required value={reason} placeholder={w.reasonPlaceholder} onChange={(e) => setReason(e.target.value)} />
          </label>
          <label className="v2-field">
            <span>{w.expiry}</span>
            <select className="v2-input" value={days} onChange={(e) => setDays(e.target.value as (typeof EXPIRY)[number])}>
              {EXPIRY.map((d) => (
                <option key={d} value={d}>
                  {expiryText[d]}
                </option>
              ))}
            </select>
          </label>
          <div className="v2-actions">
            <button type="submit" className="v2-btn v2-btn-primary" disabled={busy || !reason.trim()}>
              {w.suppressTitle(pairs.length)}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
