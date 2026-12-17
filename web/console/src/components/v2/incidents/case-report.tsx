'use client'

// The case report: a preview of what the exported report says (summary,
// chronology, ATT&CK techniques, hosts, alerts, forensic evidence,
// response plan), its sections laid out one after another, and the two
// exports: Markdown for a ticket or a wiki, and a printable page to save
// as PDF. Both are built in the browser from the same data: the case
// alerts in the live window plus the ones found in the engine history,
// the notes, the graph, and the forensic bundles of the high and critical
// alerts with the SHA-256 of each (read when asked, and always before an
// export). Each download is hashed and recorded (lib/save-export.ts).
import { useState } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEngine } from '@/components/providers/engine-provider'
import { formatDateTime } from '@/lib/console-types'
import type { Incident } from '@/lib/engine-writes'
import { buildEntityGraph } from '@/lib/entity-graph'
import {
  buildIncidentHtml, buildIncidentMarkdown, evidenceCandidates, reportEvidence, reportFilename, techniques, type ReportForensics,
} from '@/lib/incident-report'
import { readForensicBundle } from '@/lib/forensic'
import { shortHash } from '@/lib/custody'
import { useConsoleUser } from '@/components/providers/user-session'
import { useCaseHistory } from './use-case-history'
import { playbookTemplate, progressOf } from '@/lib/incident-playbook'
import { caseAlerts, caseEvents } from '@/lib/v2/incidents-model'
import { saveExport } from '@/lib/save-export'
import { usePlan } from './case-plan'
import { useEntryText } from './parts'

function download(filename: string, contents: string, mime: string, detail: string) {
  void saveExport({ kind: 'case-report', file: filename, mime, content: contents, detail })
}

export function CaseReport({ incident }: { incident: Incident }) {
  const { dict, lang } = useI18n()
  const say = useEntryText()
  const t = dict.v2.incidentsView
  const { alerts, events } = useEngine()
  const { plan } = usePlan(incident.id)
  const me = useConsoleUser()
  const [done, setDone] = useState<'md' | 'html' | null>(null)
  const [busy, setBusy] = useState(false)
  const [forensics, setForensics] = useState<ReportForensics | null>(null)
  const [reading, setReading] = useState(false)
  const live = caseAlerts(incident, alerts)
  const liveIds = new Set(live.map((a) => a.id))
  const history = useCaseHistory(incident.alert_ids.filter((id) => !liveIds.has(id)))
  const list = [...live, ...history.found.filter((a) => !liveIds.has(a.id))]
  const ttps = techniques(list)
  const author = me.mode === 'users' ? me.name : me.mode === 'token' ? `${me.name} (${dict.v2.settingsView.auDeclared})` : undefined

  async function readForensics(): Promise<ReportForensics> {
    setReading(true)
    try {
      const { read, skipped } = evidenceCandidates(list)
      const results = await Promise.all(read.map(async (a) => ({ alert: a, result: await readForensicBundle(a.id!) })))
      const bundles = await Promise.all(results.flatMap((r) => (r.result.kind === 'bundle' ? [reportEvidence(r.alert, r.result.bundle, lang)] : [])))
      const got: ReportForensics = {
        bundles,
        missing: results.filter((r) => r.result.kind === 'missing').length,
        failed: results.filter((r) => r.result.kind === 'error').length,
        skipped,
        disabled: results.length > 0 && results.every((r) => r.result.kind === 'disabled'),
      }
      setForensics(got)
      return got
    } finally {
      setReading(false)
    }
  }
  const template = plan ? playbookTemplate(plan.templateId) : undefined
  const progress = plan && template ? progressOf(plan, template) : null
  const chronology = [...incident.timeline].sort((a, b) => a.at.localeCompare(b.at)).slice(-10)

  async function exportAs(kind: 'md' | 'html') {
    setBusy(true)
    try {
      const evidence = forensics ?? (await readForensics())
      const input = {
        incident,
        alerts: list,
        gone: history.gone,
        unchecked: history.unknown + history.looking,
        forensics: evidence,
        author,
        graph: buildEntityGraph(list, caseEvents(incident, events)),
        playbook: plan ?? undefined,
        lang,
      }
      if (kind === 'md') download(reportFilename(incident, 'md', lang), buildIncidentMarkdown(input), 'text/markdown;charset=utf-8', `case=${incident.id}`)
      else download(reportFilename(incident, 'html', lang), buildIncidentHtml(input), 'text/html;charset=utf-8', `case=${incident.id}`)
      setDone(kind)
      window.setTimeout(() => setDone((d) => (d === kind ? null : d)), 2500)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="v2-report">
      <div className="v2-actions">
        <button type="button" className="v2-btn v2-btn-primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void exportAs('md')}>
          {done === 'md' ? `✓ ${t.downloaded}` : busy ? t.preparing : t.reportMd}
        </button>
        <button type="button" className="v2-btn" disabled={busy} aria-busy={busy || undefined} onClick={() => void exportAs('html')}>
          {done === 'html' ? `✓ ${t.downloaded}` : busy ? t.preparing : t.reportHtml}
        </button>
        <span className="v2-dim v2-small">{t.reportPrintHint}</span>
      </div>
      <article className="v2-paper">
        <header>
          <h3>{incident.title}</h3>
          <p className="v2-dim v2-small v2-mono">
            {incident.id} · {dict.v2.sev[incident.severity]} · {dict.incidents.statusLabels[incident.status]}
            {incident.owner ? ` · ${incident.owner}` : ''} · {formatDateTime(incident.created_at, lang)}
          </p>
        </header>
        <section style={{ ['--i' as string]: 0 }}>
          <h4>{t.sections.summary}</h4>
          <p className={incident.summary ? undefined : 'v2-dim'}>{incident.summary || t.noSummary}</p>
        </section>
        <section style={{ ['--i' as string]: 1 }}>
          <h4>{t.sections.chronology}</h4>
          <ol>
            {chronology.map((e, i) => (
              <li key={`${e.at}${i}`}>
                <span className="v2-mono v2-dim">{formatDateTime(e.at, lang)}</span> {say(e)}
              </li>
            ))}
          </ol>
        </section>
        <section style={{ ['--i' as string]: 2 }}>
          <h4>{t.sections.techniques}</h4>
          <p className="v2-tags">
            {ttps.length ? ttps.map((id) => <span key={id} className="v2-tag v2-mono">{id}</span>) : <span className="v2-dim">—</span>}
          </p>
        </section>
        <section style={{ ['--i' as string]: 3 }}>
          <h4>{t.sections.hosts}</h4>
          <p className="v2-mono">{incident.hosts.length ? incident.hosts.join(' · ') : '—'}</p>
        </section>
        <section style={{ ['--i' as string]: 4 }}>
          <h4>{t.sections.alerts}</h4>
          <ul>
            {list.slice(0, 6).map((a) => (
              <li key={a.id}>
                {dict.v2.sev[a.severity]} · {a.rule_name} · <span className="v2-mono">{a.host}</span>
              </li>
            ))}
          </ul>
          {list.length > 6 && <p className="v2-dim v2-small">{t.moreAlerts(list.length - 6)}</p>}
          {list.length === 0 && (
            <p className="v2-dim v2-small">{history.looking > 0 ? t.lookingUp(history.looking) : history.gone.length > 0 ? t.orphans(history.gone.length) : '—'}</p>
          )}
        </section>
        <section style={{ ['--i' as string]: 5 }}>
          <h4>{t.sections.evidence}</h4>
          {forensics ? (
            forensics.disabled ? (
              <p className="v2-dim">{t.evidenceOff}</p>
            ) : forensics.bundles.length ? (
              <ul>
                {forensics.bundles.map((b) => (
                  <li key={b.alertId}>
                    {b.rule} · <span className="v2-mono">{b.host}</span> ·{' '}
                    <span className="v2-mono v2-dim" title={b.sha256}>
                      SHA-256 {shortHash(b.sha256)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="v2-dim">{t.evidenceNone}</p>
            )
          ) : (
            <p>
              <button type="button" className="v2-btn" disabled={reading} onClick={() => void readForensics()}>
                {reading ? t.evidenceReading : t.evidenceRead}
              </button>{' '}
              <span className="v2-dim v2-small">{t.evidenceHint}</span>
            </p>
          )}
          {forensics && (forensics.missing > 0 || forensics.failed > 0 || forensics.skipped > 0) && (
            <p className="v2-dim v2-small">{t.evidenceGaps(forensics.missing, forensics.failed, forensics.skipped)}</p>
          )}
        </section>
        <section style={{ ['--i' as string]: 6 }}>
          <h4>{t.sections.plan}</h4>
          <p className={progress ? undefined : 'v2-dim'}>
            {progress && template ? `${template.name} · ${t.planProgress(progress.done, progress.total)}` : t.planNone}
          </p>
        </section>
      </article>
    </div>
  )
}
