'use client'

// When the triggering event happened on its host, under the detection
// time: the two clocks are told apart (the host's, the engine's), with the
// delay between them when it matters, or a note when the host clock runs
// ahead. Engines that do not send the event's own time show nothing here.
import { useI18n } from '@/components/providers/i18n-provider'
import { formatDateTime, type SfAlert } from '@/lib/console-types'
import { formatDuration } from '@/lib/fleet'
import { eventLag } from '@/lib/v2/alerts-model'

/** Gaps under this read as the same moment. */
const SAME_MOMENT_MS = 2000

export function EventMoment({ alert }: { alert: Pick<SfAlert, 'timestamp' | 'event_time'> }) {
  const { dict, lang } = useI18n()
  const t = dict.v2.alertsView
  const lag = eventLag(alert)
  if (lag === null || !alert.event_time) return null
  const note = Math.abs(lag) < SAME_MOMENT_MS ? '' : lag > 0 ? t.lagAfter(formatDuration(lag / 1000)) : t.clockAhead(formatDuration(-lag / 1000))
  return (
    <p className="v2-dim v2-small" data-skew={lag < -SAME_MOMENT_MS || undefined}>
      {t.happened(formatDateTime(alert.event_time, lang), note)}
    </p>
  )
}
