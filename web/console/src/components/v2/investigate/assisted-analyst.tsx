'use client'

// The console's AI analyst, asked from where the investigation stands
// (boceto 10), or about what another section sent it: one alert, a
// selection of the queue or a whole case, with a question already written
// for it. The evidence is shown before asking; a case travels with its
// title, state, summary, hosts and activity, and the frozen forensic
// bundle of the most severe alert goes along when the engine has one. The
// hub reports its real steps and writes the answer as it goes. Without
// console-service, or for an account limited to host groups, it says why
// and the rest of Investigar keeps working.
import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { Check, CircleNotch, X } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useAnalystChannel } from '@/components/providers/socket-provider'
import { acceptsFrame, ANALYST_MARKDOWN_GUARD } from '@/lib/analyst-channel'
import { alertKey } from '@/lib/engine-client'
import type { Incident } from '@/lib/engine-writes'
import { readForensicBundle } from '@/lib/forensic'
import { buildIncidentAnalysis, digestBundle, pickBundleAlert, selectAlertsForAnalysis, type BundleDigest } from '@/lib/incident-analysis'
import type { AnalystStep, SfAlert } from '@/lib/console-types'
import { v2AlertLink } from '@/lib/v2/alerts-model'
import { Empty, SEV_COLOR } from '../home/parts'

type Frame<T> = T & { requestId?: string }

/** What another section asked about: some alerts, or a case (null while the case list loads, or when it is not there). */
export type AnalystAsk =
  | { kind: 'alerts'; wanted: number }
  | { kind: 'case'; wanted: number; incident: Incident | null; loaded: boolean }

export function AssistedAnalyst({ alerts, ask: sent, onClear }: { alerts: readonly SfAlert[]; ask?: AnalystAsk | null; onClear?: () => void }) {
  const { dict, lang } = useI18n()
  const t = dict.v2.investigateView
  const { status, socket } = useAnalystChannel()
  const [question, setQuestion] = useState(() =>
    !sent ? '' : sent.kind === 'case' ? t.anAskCase : sent.wanted === 1 ? t.anAskAlert : t.anAskSelection,
  )
  const [steps, setSteps] = useState<AnalystStep[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [asked, setAsked] = useState<string | null>(null)
  const active = useRef<string | null>(null)
  const { picked, omitted } = useMemo(() => selectAlertsForAnalysis(alerts), [alerts])

  useEffect(() => {
    if (!socket) return undefined
    const mine = (frame: Frame<object>) => acceptsFrame(active.current, frame)
    const finish = () => {
      active.current = null
      setRunning(false)
    }
    const onStep = (f: Frame<AnalystStep>) => {
      if (!mine(f)) return
      setSteps((prev) => {
        const i = prev.findIndex((s) => s.label === f.label)
        if (i < 0) return [...prev, { label: f.label, state: f.state }]
        const next = [...prev]
        next[i] = { label: f.label, state: f.state }
        return next
      })
    }
    const onDelta = (f: Frame<{ text: string }>) => mine(f) && setText((prev) => prev + f.text)
    const onDone = (f: Frame<{ text: string }>) => {
      if (!mine(f)) return
      setText((prev) => prev || f.text)
      setSteps((prev) => prev.map((s) => ({ ...s, state: 'done' })))
      finish()
    }
    const onError = (f: Frame<{ message: string }>) => {
      if (!mine(f)) return
      setError(f.message)
      finish()
    }
    const onDrop = () => {
      if (!active.current) return
      setError(t.anLost)
      finish()
    }
    socket.on('analyst:step', onStep)
    socket.on('analyst:delta', onDelta)
    socket.on('analyst:done', onDone)
    socket.on('analyst:error', onError)
    socket.on('disconnect', onDrop)
    return () => {
      socket.off('analyst:step', onStep)
      socket.off('analyst:delta', onDelta)
      socket.off('analyst:done', onDone)
      socket.off('analyst:error', onError)
      socket.off('disconnect', onDrop)
    }
  }, [socket, t])

  const caseNotReady = sent?.kind === 'case' && !sent.incident

  const ask = async (q: string) => {
    const clean = q.trim()
    if (!socket || status !== 'live' || running || picked.length === 0 || !clean || caseNotReady) return
    const requestId = crypto.randomUUID()
    active.current = requestId
    setRunning(true)
    setSteps([])
    setText('')
    setError(null)
    setAsked(clean)
    const inc = sent?.kind === 'case' ? sent.incident : null
    const payload = inc
      ? buildIncidentAnalysis({
          source: 'incident',
          incident: { title: inc.title, severity: inc.severity, status: inc.status, summary: inc.summary, hosts: inc.hosts },
          alerts,
          timeline: inc.timeline,
        })
      : buildIncidentAnalysis({ source: 'selection', alerts })
    // the frozen bundle of the most severe alert, when the engine kept one (never pretended)
    let bundle: BundleDigest | undefined
    const top = pickBundleAlert(alerts)
    if (top?.id) {
      const res = await readForensicBundle(top.id)
      if (res.kind === 'bundle') bundle = digestBundle(res.bundle)
    }
    // the channel dropped while the bundle was read: the request is already closed
    if (active.current !== requestId) return
    socket.emit('analyst:ask-incident', { ...payload, ...(bundle ? { bundle } : {}), requestId, lang, question: clean })
  }

  // why it cannot answer, where the answer would go
  const offline =
    status === 'scoped' ? (
      <Empty title={t.anScoped}>{t.anScopedHint}</Empty>
    ) : status === 'down' ? (
      <Empty title={t.anOffline}>{t.anOfflineHint}</Empty>
    ) : status === 'connecting' ? (
      <Empty title={t.anConnecting} />
    ) : null

  return (
    <div className="v2-analyst">
      <section className="v2-analyst-ask">
        <h3>{t.anContext}</h3>
        {sent ? (
          <div className="v2-analyst-sent">
            <p className="v2-small">
              {sent.kind === 'case'
                ? sent.incident
                  ? t.anSentCase(sent.incident.title)
                  : sent.loaded
                    ? t.anSentCaseGone
                    : t.anSentCaseLoading
                : t.anSentAlerts(sent.wanted)}
            </p>
            {sent.wanted > picked.length + omitted && <p className="v2-dim v2-small">{t.anSentMissing(sent.wanted - picked.length - omitted)}</p>}
            {onClear && (
              <button type="button" className="v2-link" onClick={onClear}>
                <X aria-hidden="true" />
                {t.anSentClear}
              </button>
            )}
          </div>
        ) : (
          <p className="v2-dim v2-small">{t.anContextHint}</p>
        )}
        {picked.length === 0 ? (
          sent ? (
            <Empty title={t.anSentNone}>{t.anSentNoneHint}</Empty>
          ) : (
            <Empty title={t.anNoContext}>{t.anNoContextHint}</Empty>
          )
        ) : (
          <ul className="v2-evidence">
            {picked.map((a) => (
              <li key={alertKey(a)}>
                <a href={v2AlertLink(alertKey(a))} className="v2-evidence-chip" style={{ ['--c' as string]: SEV_COLOR[a.severity] }}>
                  <i aria-hidden="true" />
                  <span>{a.rule_name}</span>
                  <span className="v2-mono v2-dim">{a.host}</span>
                </a>
              </li>
            ))}
            {omitted > 0 && <li className="v2-dim v2-small">{t.anOmitted(omitted)}</li>}
          </ul>
        )}
        <form
          className="v2-analyst-form"
          onSubmit={(e) => {
            e.preventDefault()
            void ask(question)
          }}
        >
          <label className="v2-field">
            {t.anQuestion}
            <textarea
              className="v2-input v2-textarea"
              rows={3}
              value={question}
              placeholder={t.anPlaceholder}
              maxLength={1000}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  void ask(question)
                }
              }}
            />
          </label>
          <div className="v2-chips">
            {t.anSuggestions.map((s) => (
              <button key={s} type="button" className="v2-chip-btn" onClick={() => setQuestion(s)}>
                {s}
              </button>
            ))}
          </div>
          <button type="submit" className="v2-btn v2-btn-primary" disabled={status !== 'live' || running || picked.length === 0 || !question.trim() || caseNotReady}>
            {running ? t.anAsking : t.anAsk}
          </button>
        </form>
      </section>

      <section className="v2-analyst-answer" aria-live="polite">
        {asked && <p className="v2-analyst-q">{asked}</p>}
        {steps.length > 0 && (
          <>
            <h3>{t.anSteps}</h3>
            <ol className="v2-an-steps">
              {steps.map((s) => (
                <li key={s.label} data-state={s.state}>
                  {s.state === 'done' ? <Check aria-hidden="true" /> : <CircleNotch aria-hidden="true" className="v2-spin" />}
                  {s.label}
                </li>
              ))}
            </ol>
          </>
        )}
        {(text || running) && (
          <>
            <h3>{t.anAnswer}</h3>
            <div className="v2-an-text" data-streaming={running}>
              <ReactMarkdown {...ANALYST_MARKDOWN_GUARD}>{text}</ReactMarkdown>
            </div>
          </>
        )}
        {error && <p className="v2-error">{t.anError(error)}</p>}
        {(text || error) && (
          <>
            <h3>{t.anEvidence}</h3>
            <ul className="v2-evidence v2-evidence-compact">
              {picked.map((a) => (
                <li key={alertKey(a)}>
                  <a href={v2AlertLink(alertKey(a))} className="v2-evidence-chip" style={{ ['--c' as string]: SEV_COLOR[a.severity] }}>
                    <i aria-hidden="true" />
                    <span>{a.rule_name}</span>
                  </a>
                </li>
              ))}
            </ul>
            <p className="v2-dim v2-small">{t.anNote}</p>
          </>
        )}
        {!asked && (offline ?? <Empty title={t.anTitle}>{t.anContextHint}</Empty>)}
      </section>
    </div>
  )
}
