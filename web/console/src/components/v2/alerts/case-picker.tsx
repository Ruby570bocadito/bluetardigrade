'use client'

// Alertas · incidentes: the picked alerts (or the one open) go into a new
// incident or into one already open. The engine adds them, updates the
// incident's hosts and severity and answers with the incident, which
// joins the list at once. Alerts without an engine id cannot be added.
import { useRef, useState } from 'react'
import { FolderPlus } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useIncidents } from '@/components/providers/incidents-provider'
import { useConsoleUser } from '@/components/providers/user-session'
import { addIncidentAlerts, createIncident } from '@/lib/engine-writes'
import { hostsOf, v2IncidentLink, worstSeverity } from '@/lib/v2/incidents-model'
import type { SfAlert } from '@/lib/console-types'
import { SEV_COLOR } from '../home/parts'
import { useDismiss } from '../use-dismiss'
import type { Notice } from './bulk-bar'

const MAX_IDS = 500

export function CasePicker({
  alerts,
  onNotice,
  onDone,
  up = false,
}: {
  alerts: SfAlert[]
  onNotice: (n: Notice) => void
  onDone?: () => void
  /** open the menu upwards (the bulk bar sits at the bottom of the screen) */
  up?: boolean
}) {
  const { dict } = useI18n()
  const t = dict.v2.alertsView.cases
  const w = dict.alertActions
  const me = useConsoleUser()
  const { incidents, available, upsert } = useIncidents()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const withId = alerts.filter((a) => a.id)
  const ids = withId.map((a) => a.id as string).slice(0, MAX_IDS)
  const hosts = hostsOf(withId)
  const by = me.mode === 'users' ? me.name : 'consola'
  const active = incidents.filter((i) => i.status !== 'closed').sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))

  useDismiss(open, box, setOpen)

  async function toNew() {
    if (busy || ids.length === 0) return
    const title =
      withId.length === 1
        ? w.incidentDefaultOne(withId[0].rule_name, withId[0].host)
        : w.incidentDefaultMany(withId.length, `${hosts.slice(0, 2).join(', ')}${hosts.length > 2 ? '…' : ''}`)
    setBusy(true)
    const res = await createIncident({ title, severity: worstSeverity(withId), alert_ids: ids, hosts, by })
    setBusy(false)
    setOpen(false)
    if (!res.ok) return onNotice({ message: res.status === 404 || res.status === 405 ? w.noIncidents : res.error })
    upsert(res.data)
    onNotice({ message: dict.v2.incidentsView.created, link: { href: v2IncidentLink(res.data.id), label: dict.v2.incidentsView.openCase } })
    onDone?.()
  }

  async function toExisting(id: string, title: string) {
    if (busy || ids.length === 0) return
    setBusy(true)
    const res = await addIncidentAlerts(id, ids, hosts, by)
    setBusy(false)
    setOpen(false)
    if (!res.ok) return onNotice({ message: res.status === 404 || res.status === 405 ? w.noIncidents : res.error })
    upsert(res.data)
    onNotice({ message: t.added(ids.length, title), link: { href: v2IncidentLink(id), label: dict.v2.incidentsView.openCase } })
    onDone?.()
  }

  return (
    <div className="v2-casepick" ref={box}>
      <button
        type="button"
        className="v2-btn"
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={busy || ids.length === 0}
        title={ids.length === 0 ? t.noIds : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <FolderPlus aria-hidden="true" />
        {t.button(ids.length)}
      </button>
      {open && (
        <div className="v2-alert-pop v2-casepick-menu" data-up={up} role="menu" aria-label={t.menuAria}>
          <button type="button" role="menuitem" className="v2-casepick-item" disabled={busy} onClick={() => void toNew()}>
            <strong>{t.newCase}</strong>
          </button>
          <p className="v2-eyebrow">{t.open}</p>
          {!available ? (
            <p className="v2-small v2-warn">{t.unreadable}</p>
          ) : active.length === 0 ? (
            <p className="v2-small v2-dim">{t.none}</p>
          ) : (
            <div className="v2-casepick-list">
              {active.map((inc) => (
                <button key={inc.id} type="button" role="menuitem" className="v2-casepick-item" disabled={busy} onClick={() => void toExisting(inc.id, inc.title)}>
                  <i style={{ background: SEV_COLOR[inc.severity] }} aria-hidden="true" />
                  <span>{inc.title}</span>
                  <small className="v2-dim">
                    {dict.incidents.statusLabels[inc.status]} · {t.alerts(inc.alert_ids.length)}
                  </small>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
