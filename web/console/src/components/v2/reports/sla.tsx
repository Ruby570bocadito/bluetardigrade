'use client'

// The service levels in the reports: the targets in use (the engine's
// defaults or its -sla file), how many alerts were answered and closed in
// time per severity, which ones are overdue right now (each a link to the
// alert), and how that compares with the period before, only when the
// engine could compare honestly; otherwise it says why. Engines before
// the service levels send none of this and the blocks stay out.
import { useI18n } from '@/components/providers/i18n-provider'
import { formatDateTime, type Severity } from '@/lib/console-types'
import { formatDuration } from '@/lib/fleet'
import type { Dict } from '@/lib/i18n'
import type { ExecutiveReport, ReportPrevious, SlaRow, SlaTarget, SocActivityReport } from '@/lib/reports'
import { v2AlertLink } from '@/lib/v2/alerts-model'
import { pctText, previousFigures, trend, type Trend } from '@/lib/v2/reports-model'
import { SEV_COLOR } from '../home/parts'
import { Figure } from './parts'

type ReportsText = Dict['v2']['reportsView']

/** "▲ 4 puntos frente al periodo anterior", or nothing without a comparison. */
export function trendText(tr: Trend | null, t: ReportsText, format: (abs: number) => string): string | undefined {
  if (!tr) return undefined
  if (tr.delta === 0) return t.trendSame
  return tr.delta > 0 ? t.trendUp(format(Math.abs(tr.delta))) : t.trendDown(format(Math.abs(tr.delta)))
}

export function trendTone(tr: Trend | null): 'ok' | 'warn' | undefined {
  return tr?.better === true ? 'ok' : tr?.better === false ? 'warn' : undefined
}

/** Why there is no comparison, in the console's words when it knows the cause. */
export function PreviousNote({ previous }: { previous?: ReportPrevious<unknown> }) {
  const { dict } = useI18n()
  const t = dict.v2.reportsView
  if (!previous || previous.available) return null
  return <p className="v2-small v2-dim">{t.prevUnavailable(t.prevCause[previous.cause ?? ''] ?? previous.reason ?? '—')}</p>
}

function targetsText(targets: SlaTarget[], sev: Record<string, string>): string {
  return targets.map((x) => `${sev[x.severity] ?? x.severity} ${x.respond} / ${x.close}`).join(' · ')
}

const measuredRespond = (r: SlaRow) => r.responded_in_time + r.responded_late + r.waiting_past_target
const measuredClose = (r: SlaRow) => r.closed_in_time + r.closed_late + r.open_past_target

/** The four headline figures: response and close in time, out of target, overdue now, each against the previous period when there is one. */
function SlaFigures({
  respond,
  close,
  respondOf,
  closeOf,
  breached,
  overdue,
  prev,
  measured,
}: {
  respond: number | null
  close: number | null
  respondOf: [number, number] | null
  closeOf: [number, number] | null
  breached: number
  overdue: number
  prev: { respond: number | null; close: number | null; breached: number } | null
  /** without the in-time counts (the executive summary): how many alerts the shares rest on */
  measured?: number
}) {
  const { dict, lang } = useI18n()
  const t = dict.v2.reportsView
  const n = new Intl.NumberFormat(lang)
  const pts = (d: number) => t.points(new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(d))
  const r = trend(respond, prev?.respond, true)
  const c = trend(close, prev?.close, true)
  const b = trend(breached, prev?.breached, false)
  const share = (of: [number, number] | null) =>
    of ? (of[1] > 0 ? t.slaOf(of[0], of[1]) : t.slaNone) : measured ? t.slaMeasured(measured) : t.slaNone
  return (
    <div className="v2-rep-figs">
      <Figure label={t.slaRespond} value={pctText(respond, lang)} note={trendText(r, t, pts) ?? share(respondOf)} tone={trendTone(r)} />
      <Figure label={t.slaClose} value={pctText(close, lang)} note={trendText(c, t, pts) ?? share(closeOf)} tone={trendTone(c)} />
      <Figure label={t.slaBreached} value={n.format(breached)} note={trendText(b, t, (d) => n.format(d)) ?? t.slaBreachedNote} tone={trendTone(b)} />
      <Figure label={t.slaOverdue} value={n.format(overdue)} note={t.slaOverdueNote} tone={overdue > 0 ? 'warn' : undefined} />
    </div>
  )
}

/** The SOC report's service levels: figures, the table per severity and the overdue alerts. */
export function SocSla({ report }: { report: SocActivityReport }) {
  const { dict, lang } = useI18n()
  const t = dict.v2.reportsView
  const sla = report.sla
  if (!sla) return null
  const n = new Intl.NumberFormat(lang)
  const o = sla.overall
  const prev = previousFigures(report.previous)
  const cols = t.slaCols
  const sev = dict.v2.sev as Record<string, string>
  return (
    <section className="v2-rep-block v2-sla" aria-labelledby="v2-sla-soc">
      <h3 id="v2-sla-soc" className="v2-eyebrow">
        {t.slaTitle}
      </h3>
      <p className="v2-small v2-dim">{t.slaTargets(targetsText(sla.targets, sev), sla.source === 'file')}</p>
      <SlaFigures
        respond={o.respond_compliance_pct}
        close={o.close_compliance_pct}
        respondOf={[o.responded_in_time, measuredRespond(o)]}
        closeOf={[o.closed_in_time, measuredClose(o)]}
        breached={sla.breached}
        overdue={sla.overdue_total}
        prev={prev ? { respond: prev.sla.respond_compliance_pct, close: prev.sla.close_compliance_pct, breached: prev.breached } : null}
      />
      <PreviousNote previous={report.previous} />
      <div className="v2-table-wrap">
        <table className="v2-table v2-sla-table">
          <thead>
            <tr>
              <th scope="col">{cols.severity}</th>
              <th scope="col" className="v2-num">
                {cols.alerts}
              </th>
              <th scope="col" className="v2-num">
                {cols.respondOk}
              </th>
              <th scope="col" className="v2-num">
                {cols.respondLate}
              </th>
              <th scope="col" className="v2-num">
                {cols.waiting}
              </th>
              <th scope="col" className="v2-num">
                {cols.respondPct}
              </th>
              <th scope="col" className="v2-num">
                {cols.closeOk}
              </th>
              <th scope="col" className="v2-num">
                {cols.closeLate}
              </th>
              <th scope="col" className="v2-num">
                {cols.open}
              </th>
              <th scope="col" className="v2-num">
                {cols.closePct}
              </th>
            </tr>
          </thead>
          <tbody>
            {[...sla.by_severity, o].map((row) => (
              <tr key={row.severity} data-all={row.severity === 'all' || undefined}>
                <th scope="row">
                  {row.severity === 'all' ? (
                    t.slaAll
                  ) : (
                    <span className="v2-sev" style={{ ['--c' as string]: SEV_COLOR[row.severity as Severity] }}>
                      {sev[row.severity] ?? row.severity}
                    </span>
                  )}
                </th>
                <td className="v2-num v2-mono">{n.format(row.alerts)}</td>
                <td className="v2-num v2-mono">{n.format(row.responded_in_time)}</td>
                <td className="v2-num v2-mono" data-warn={row.responded_late > 0 || undefined}>
                  {n.format(row.responded_late)}
                </td>
                <td className="v2-num v2-mono" data-warn={row.waiting_past_target > 0 || undefined}>
                  {n.format(row.waiting_past_target)}
                </td>
                <td className="v2-num v2-mono">{pctText(row.respond_compliance_pct, lang)}</td>
                <td className="v2-num v2-mono">{n.format(row.closed_in_time)}</td>
                <td className="v2-num v2-mono" data-warn={row.closed_late > 0 || undefined}>
                  {n.format(row.closed_late)}
                </td>
                <td className="v2-num v2-mono" data-warn={row.open_past_target > 0 || undefined}>
                  {n.format(row.open_past_target)}
                </td>
                <td className="v2-num v2-mono">{pctText(row.close_compliance_pct, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sla.not_measured > 0 && <p className="v2-small v2-dim">{t.slaNotMeasured(sla.not_measured)}</p>}
      {sla.overdue.length > 0 && (
        <>
          <h4 className="v2-eyebrow">{t.slaOverdueTitle}</h4>
          <ul className="v2-sla-overdue">
            {sla.overdue.map((a) => (
              <li key={`${a.id}-${a.target}`}>
                <span className="v2-sev" style={{ ['--c' as string]: SEV_COLOR[a.severity as Severity] }}>
                  {sev[a.severity] ?? a.severity}
                </span>
                <a className="v2-link" href={v2AlertLink(a.id)}>
                  {a.rule_name || a.rule_id}
                </a>
                <span className="v2-mono v2-dim">{a.host}</span>
                <span className="v2-small">{t.slaOverdueLine(a.target, formatDuration(a.over_seconds))}</span>
              </li>
            ))}
          </ul>
          {sla.overdue_total > sla.overdue.length && <p className="v2-small v2-dim">{t.slaOverdueMore(sla.overdue_total - sla.overdue.length)}</p>}
        </>
      )}
      <p className="v2-small v2-dim">{t.slaAsOf(formatDateTime(sla.as_of, lang))}</p>
    </section>
  )
}

/** The executive summary's service levels: the same four figures, against the previous period. */
export function ExecutiveSla({ report }: { report: ExecutiveReport }) {
  const { dict } = useI18n()
  const t = dict.v2.reportsView
  const sla = report.sla
  if (!sla) return null
  const prev = previousFigures(report.previous)
  const sev = dict.v2.sev as Record<string, string>
  return (
    <section className="v2-rep-block v2-sla" aria-labelledby="v2-sla-exec">
      <h3 id="v2-sla-exec" className="v2-eyebrow">
        {t.slaTitle}
      </h3>
      <p className="v2-small v2-dim">{t.slaTargets(targetsText(sla.targets, sev), sla.source === 'file')}</p>
      <SlaFigures
        respond={sla.respond_compliance_pct}
        close={sla.close_compliance_pct}
        respondOf={null}
        closeOf={null}
        breached={sla.breached}
        overdue={sla.overdue_now}
        prev={prev ? { respond: prev.respond_compliance_pct, close: prev.close_compliance_pct, breached: prev.breached } : null}
        measured={sla.measured}
      />
      <PreviousNote previous={report.previous} />
    </section>
  )
}
