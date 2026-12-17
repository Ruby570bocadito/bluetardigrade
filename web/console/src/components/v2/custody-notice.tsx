'use client'

// After every export, a notice with the file it saved, its SHA-256 and
// whether the console audit trail recorded it (lib/save-export.ts fires
// the event). The hash copies in one click, so it can travel with the
// file to whoever receives it. The region is always mounted, so a screen
// reader hears each new notice.
import { useEffect, useState } from 'react'
import { X } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { CUSTODY_EVENT, shortHash, type CustodyReceipt } from '@/lib/custody'

const LIFE_MS = 12_000

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // a page without clipboard access: fall back to a selection
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  area.remove()
  return ok
}

export function CustodyNotice() {
  const { dict } = useI18n()
  const t = dict.v2.custody
  const [receipt, setReceipt] = useState<CustodyReceipt | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const on = (e: Event) => {
      setReceipt((e as CustomEvent<CustodyReceipt>).detail)
      setCopied(false)
    }
    window.addEventListener(CUSTODY_EVENT, on)
    return () => window.removeEventListener(CUSTODY_EVENT, on)
  }, [])

  useEffect(() => {
    if (!receipt) return undefined
    const id = window.setTimeout(() => setReceipt(null), LIFE_MS)
    return () => window.clearTimeout(id)
  }, [receipt])

  return (
    <div className="v2-custody-region" role="status" aria-live="polite">
      {receipt && (
        <div className="v2-custody" data-recorded={String(receipt.recorded)}>
          <div className="v2-custody-text">
            <strong>{t.saved(receipt.file)}</strong>
            <span className="v2-mono" title={receipt.sha256}>
              SHA-256 {shortHash(receipt.sha256)}
            </span>
            <span className="v2-dim">{receipt.recorded === true ? t.recorded : receipt.recorded === false ? t.noTrail : t.notRecorded}</span>
          </div>
          <button type="button" className="v2-btn" onClick={() => void copyText(receipt.sha256).then(setCopied)}>
            {copied ? t.copied : t.copy}
          </button>
          <button type="button" className="v2-icon-btn" aria-label={t.close} onClick={() => setReceipt(null)}>
            <X aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
