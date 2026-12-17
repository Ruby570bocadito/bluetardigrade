'use client'

// The queue as a table: one row per alert (severity, what was detected on
// which host, its state and owner, when), a checkbox for bulk actions and,
// when asked, folded rows: repeats of the same alert in one row that opens
// on its alerts, or one folding header per host. A row that just arrived
// slides in with a soft amber highlight; a group that opens lays its rows
// out one after another. A row opens its alert beside the queue.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { CaretRight } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { alertKey } from '@/lib/engine-client'
import { SEVERITIES } from '@/lib/soc-metrics'
import { formatTime, formatWhen, sameDay, type SfAlert, type SfAlertStatus } from '@/lib/console-types'
import { groupByHost, groupRepeats, statusOf, techniqueIds, type QueueGrouping, type RepeatGroup } from '@/lib/v2/alerts-model'
import { SEV_COLOR } from '../home/parts'
import { StatusChip } from './status-chip'

/** Keys that appeared since the first render, for a few seconds. */
export function useFreshKeys(keys: string[]): Set<string> {
  const known = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const joined = keys.join('\n')
  useEffect(() => {
    const current = joined ? joined.split('\n') : []
    if (known.current === null) {
      known.current = new Set(current)
      return undefined
    }
    const arrived = current.filter((k) => !known.current!.has(k))
    current.forEach((k) => known.current!.add(k))
    if (arrived.length === 0) return undefined
    setFresh(new Set(arrived))
    const id = window.setTimeout(() => setFresh(new Set()), 3000)
    return () => window.clearTimeout(id)
  }, [joined])
  return fresh
}

/** A checkbox that can also say "some of them". */
function GroupCheck({ checked, mixed, onChange, label }: { checked: boolean; mixed: boolean; onChange: () => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed
  }, [mixed])
  return <input ref={ref} type="checkbox" checked={checked} onChange={onChange} aria-label={label} />
}

/** The state a folded row shows: the most urgent one among its alerts. */
function groupState(g: RepeatGroup): SfAlertStatus {
  const states = g.alerts.map(statusOf)
  return states.includes('new') ? 'new' : states.includes('acknowledged') ? 'acknowledged' : 'closed'
}

type Props = {
  alerts: SfAlert[]
  selectedKey: string | null
  onSelect: (key: string) => void
  picked: Set<string>
  onPick: (key: string) => void
  onPickMany: (keys: string[], on: boolean) => void
  onPickAll: () => void
  grouping: QueueGrouping
}

export function QueueTable({ alerts, selectedKey, onSelect, picked, onPick, onPickMany, onPickAll, grouping }: Props) {
  const { dict, lang } = useI18n()
  const t = dict.v2.alertsView
  const keys = alerts.map(alertKey)
  const fresh = useFreshKeys(keys)
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set())
  const [openRepeats, setOpenRepeats] = useState<Set<string>>(new Set())
  const allPicked = keys.length > 0 && keys.every((k) => picked.has(k))
  const repeats = useMemo(() => (grouping === 'repetidas' ? groupRepeats(alerts) : []), [grouping, alerts])

  // An alert opened from elsewhere (a link, focus mode) shows its row: the
  // folded group that holds it opens once, when it becomes the open alert.
  const lastSelected = useRef<string | null>(null)
  useEffect(() => {
    if (selectedKey === lastSelected.current) return
    lastSelected.current = selectedKey
    if (selectedKey === null) return
    const holder = repeats.find((g) => g.alerts.length > 1 && g.alerts.some((a) => alertKey(a) === selectedKey))
    if (holder) setOpenRepeats((prev) => (prev.has(holder.key) ? prev : new Set(prev).add(holder.key)))
  }, [selectedKey, repeats])

  const toggle = (set: (fn: (prev: Set<string>) => Set<string>) => void, key: string) =>
    set((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const row = (a: SfAlert, index: number, member = false) => {
    const key = alertKey(a)
    const when = formatWhen(a.timestamp, lang)
    const technique = techniqueIds(a.tags)[0]
    const cascade = grouping !== 'ninguno'
    return (
      <tr
        key={key}
        data-selected={key === selectedKey}
        data-picked={picked.has(key)}
        data-fresh={fresh.has(key)}
        data-closed={statusOf(a) === 'closed'}
        data-member={member || undefined}
        data-cascade={cascade || undefined}
        style={cascade ? { ['--i' as string]: index } : undefined}
        onClick={() => onSelect(key)}
      >
        <td className="v2-pick" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={picked.has(key)} onChange={() => onPick(key)} aria-label={t.selectRow(a.rule_name)} />
        </td>
        <td>
          <span className="v2-sev" style={{ ['--c' as string]: SEV_COLOR[a.severity] }}>
            {dict.v2.sev[a.severity]}
          </span>
        </td>
        <td className="v2-q-main">
          <button
            type="button"
            className="v2-q-open"
            aria-label={t.rowAria(dict.v2.sev[a.severity], a.rule_name, a.host, when)}
            aria-pressed={key === selectedKey}
          >
            {a.rule_name}
          </button>
          <span className="v2-q-sub">
            <span className="v2-mono">{a.host}</span>
            {a.user && <span> · {a.user}</span>}
            {technique && <span className="v2-mono"> · {technique}</span>}
          </span>
        </td>
        <td>
          <StatusChip status={statusOf(a)} />
          <span className="v2-q-owner">{a.assignee ?? t.unassigned}</span>
        </td>
        <td className="v2-num v2-mono v2-dim">{when}</td>
      </tr>
    )
  }

  const repeatRow = (g: RepeatGroup) => {
    if (g.alerts.length === 1) return row(g.alerts[0], 0)
    const open = openRepeats.has(g.key)
    const groupKeys = g.alerts.map(alertKey)
    const pickedCount = groupKeys.filter((k) => picked.has(k)).length
    const head = g.alerts[0]
    const technique = techniqueIds(head.tags)[0]
    const since = sameDay(g.first, g.last) ? formatTime(g.first, lang) : formatWhen(g.first, lang)
    return (
      <Fragment key={g.key}>
        <tr
          className="v2-repeat-row"
          data-open={open}
          data-selected={!open && selectedKey !== null && groupKeys.includes(selectedKey)}
          data-picked={pickedCount === groupKeys.length}
          data-fresh={groupKeys.some((k) => fresh.has(k))}
          data-closed={g.open === 0}
          onClick={() => toggle(setOpenRepeats, g.key)}
        >
          <td className="v2-pick" onClick={(e) => e.stopPropagation()}>
            <GroupCheck
              checked={pickedCount === groupKeys.length}
              mixed={pickedCount > 0 && pickedCount < groupKeys.length}
              onChange={() => onPickMany(groupKeys, pickedCount !== groupKeys.length)}
              label={t.selectGroup(head.rule_name, groupKeys.length)}
            />
          </td>
          <td>
            <span className="v2-sev" style={{ ['--c' as string]: SEV_COLOR[g.worst] }}>
              {dict.v2.sev[g.worst]}
            </span>
          </td>
          <td className="v2-q-main">
            <button
              type="button"
              className="v2-q-open v2-repeat-btn"
              aria-expanded={open}
              aria-label={t.repeatToggle(head.rule_name, head.host, groupKeys.length, open)}
            >
              <CaretRight aria-hidden="true" />
              {head.rule_name}
              <span className="v2-repeat-count">{t.repeatCount(groupKeys.length)}</span>
            </button>
            <span className="v2-q-sub">
              <span className="v2-mono">{head.host}</span>
              {technique && <span className="v2-mono"> · {technique}</span>}
            </span>
          </td>
          <td>
            <StatusChip status={groupState(g)} />
            <span className="v2-q-owner">{t.repeatOpen(g.open, groupKeys.length)}</span>
          </td>
          <td className="v2-num v2-mono v2-dim">
            {formatWhen(g.last, lang)}
            <span className="v2-q-sub">{t.repeatSince(since)}</span>
          </td>
        </tr>
        {open && g.alerts.map((a, i) => row(a, i, true))}
      </Fragment>
    )
  }

  let body: React.ReactNode
  if (grouping === 'repetidas') {
    body = repeats.map(repeatRow)
  } else if (grouping === 'equipo') {
    body = groupByHost(alerts).map((g) => {
      const open = !closedGroups.has(g.host)
      return (
        <Fragment key={g.host}>
          <tr className="v2-group-row" data-open={open}>
            <td colSpan={5}>
              <button
                type="button"
                className="v2-group-btn"
                aria-expanded={open}
                aria-label={t.groupToggle(g.host, open)}
                onClick={() => toggle(setClosedGroups, g.host)}
              >
                <CaretRight aria-hidden="true" />
                <strong className="v2-mono">{g.host}</strong>
                <span className="v2-dim">{t.groupCount(g.alerts.length)}</span>
                <span className="v2-group-bar" aria-hidden="true">
                  {SEVERITIES.map((s) => (g.counts[s] ? <span key={s} style={{ flexGrow: g.counts[s], background: SEV_COLOR[s] }} /> : null))}
                </span>
              </button>
            </td>
          </tr>
          {open && g.alerts.map((a, i) => row(a, i))}
        </Fragment>
      )
    })
  } else {
    body = alerts.map((a, i) => row(a, i))
  }

  return (
    <div className="v2-table-wrap">
      <table className="v2-table v2-queue-table">
        <caption className="v2-sr-only">{dict.alerts.tableCaption}</caption>
        <thead>
          <tr>
            <th scope="col" className="v2-pick">
              <input type="checkbox" checked={allPicked} onChange={onPickAll} aria-label={t.selectAll} />
            </th>
            <th scope="col">{dict.alerts.thSev}</th>
            <th scope="col">{dict.alerts.thAlert}</th>
            <th scope="col">{t.stateLabel}</th>
            <th scope="col" className="v2-num">
              {dict.alerts.thTime}
            </th>
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  )
}
