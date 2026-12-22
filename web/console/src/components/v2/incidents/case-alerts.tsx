'use client'

// The case's alerts, each opening in Alertas: the ones still in the
// console's live window, then the ones that left it, looked up in the
// engine's history; references the engine no longer has are named as
// broken instead of being counted as merely outside the window.
import { useI18n } from '@/components/providers/i18n-provider'
import { useEngine } from '@/components/providers/engine-provider'
import { alertKey } from '@/lib/engine-client'
import { formatWhen } from '@/lib/console-types'
import type { Incident } from '@/lib/engine-writes'
import { v2AlertLink, techniqueIds } from '@/lib/v2/alerts-model'
import { caseAlerts } from '@/lib/v2/incidents-model'
import { useCaseHistory } from './use-case-history'
import { SEV_COLOR } from '../home/parts'

export function CaseAlerts({ incident }: { incident: Incident }) {
  const { dict, lang } = useI18n()
  const t = dict.v2.incidentsView
  const { alerts } = useEngine()
  const live = caseAlerts(incident, alerts)
  const liveIds = new Set(live.map((a) => alertKey(a)))
  const history = useCaseHistory(incident.alert_ids.filter((id) => !liveIds.has(id)))
  const list = [...live, ...history.found]

  return (
    <div className="v2-case-alerts">
      {list.length === 0 ? (
        <p className="v2-dim v2-small">{t.noAlerts}</p>
      ) : (
        <ul className="v2-plain-list">
          {list.map((a) => {
            const technique = techniqueIds(a.tags)[0]
            return (
              <li key={alertKey(a)}>
                <span className="v2-sev" style={{ ['--c' as string]: SEV_COLOR[a.severity] }}>
                  {dict.v2.sev[a.severity]}
                </span>
                <a href={v2AlertLink(alertKey(a))}>{a.rule_name}</a>
                <span className="v2-mono v2-dim">
                  {a.host}
                  {technique ? ` · ${technique}` : ''} · {formatWhen(a.timestamp, lang)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {history.looking > 0 && <p className="v2-dim v2-small">{t.lookingUp(history.looking)}</p>}
      {history.gone.length > 0 && (
        <p className="v2-small v2-case-orphans" role="note">
          {t.orphans(history.gone.length)}
        </p>
      )}
      {history.unknown > 0 && <p className="v2-dim v2-small">{t.outside(history.unknown)}</p>}
    </div>
  )
}
