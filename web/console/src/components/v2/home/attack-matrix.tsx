'use client'

// The MITRE ATT&CK matrix of the console: one column per tactic, in the
// order an attack moves; one square per technique the rules detect. Grey
// squares are covered and quiet; amber ones carry alerts, brighter with
// more. A column without squares is a tactic no rule covers yet. A square
// with alerts opens them in the queue, and with `validation` each column
// says how many lab scenarios validate it, linked to the battery.
import { useI18n } from '@/components/providers/i18n-provider'
import type { AttackMatrix as Matrix } from '@/lib/v2/home-model'
import type { TacticSlug } from '@/lib/soc-metrics'
import { attackQueueLink, tacticBatteryLink } from '@/lib/v2/analytics-model'
import { Panel } from './parts'

export function AttackMatrix({ matrix, validation, id = 'v2-matrix-title' }: { matrix: Matrix; validation?: ReadonlyMap<TacticSlug, number> | null; id?: string }) {
  const { dict } = useI18n()
  const t = dict.v2.matrix
  const covered = matrix.columns.filter((c) => c.cells.length > 0).length
  const hot = matrix.columns.reduce((s, c) => s + c.cells.filter((cell) => cell.alerts > 0).length, 0)

  return (
    <Panel
      labelledBy={id}
      title={t.title}
      subtitle={t.subtitle}
      className="v2-matrix-panel"
      action={
        <div className="v2-legend" aria-hidden="true">
          <span>
            <i data-kind="quiet" />
            {t.legendQuiet}
          </span>
          <span>
            <i data-kind="hot" />
            {t.legendHot}
          </span>
        </div>
      }
    >
      <p className="v2-matrix-summary">
        {t.summary(matrix.techniques, covered, hot)}
        {matrix.untagged > 0 && ` · ${t.untagged(matrix.untagged)}`}
      </p>
      <div className="v2-matrix-scroll">
        <div className="v2-matrix">
          {matrix.columns.map((column) => {
            const name = dict.rules.tactics[column.slug]
            return (
              <div key={column.slug} className="v2-matrix-col" role="group" aria-label={t.columnAria(name, column.cells.length, column.alerts)}>
                {column.alerts > 0 ? (
                  <a className="v2-matrix-head" href={attackQueueLink(`attack.${column.slug}`)} title={dict.charts.matrix.openAlerts}>
                    {dict.rules.tacticsShort[column.slug]}
                  </a>
                ) : (
                  <span className="v2-matrix-head" title={name} aria-hidden="true">
                    {dict.rules.tacticsShort[column.slug]}
                  </span>
                )}
                {validation && (validation.get(column.slug) ?? 0) > 0 && (
                  <a className="v2-matrix-valid" href={tacticBatteryLink(column.slug)} title={dict.charts.matrix.openValidated}>
                    {dict.charts.matrix.validBadge(validation.get(column.slug) ?? 0)}
                  </a>
                )}
                <div className="v2-matrix-cells">
                  {column.cells.length === 0 ? (
                    <span className="v2-matrix-none" title={t.uncovered}>
                      —
                    </span>
                  ) : (
                    column.cells.map((cell) => {
                      const ratio = matrix.max > 0 ? cell.alerts / matrix.max : 0
                      const label = t.cellAria(cell.id, cell.rules, cell.alerts)
                      const style = cell.alerts > 0 ? { ['--heat' as string]: `${Math.round(35 + 65 * ratio)}%` } : undefined
                      // a square with alerts opens them in the queue
                      return cell.alerts > 0 ? (
                        <a key={cell.id} className="v2-matrix-cell" data-hot="true" href={attackQueueLink(cell.id)} title={label} aria-label={label} style={style} />
                      ) : (
                        <span key={cell.id} className="v2-matrix-cell" data-hot="false" title={label} aria-label={label} role="img" />
                      )
                    })
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Panel>
  )
}
