'use client'

// Rule tester (engine POST /api/rules/test): write or pick an event,
// see which loaded rules match and on which fields, with no alert, no
// storage and no forwarding. The JSON editor is the source of truth;
// the examples only fill it.

import { useState } from 'react'
import { Flask, MagnifyingGlass, Play, ShieldCheck } from '@phosphor-icons/react'
import { EmptyState, SeverityBadge, MonoTag } from './ui-bits'
import { useI18n } from '@/components/providers/i18n-provider'
import { testRules, type RuleTestResult } from '@/lib/engine-writes'
import { EXAMPLES } from '@/lib/rule-examples'

const pretty = (v: unknown) => JSON.stringify(v, null, 2)

export function RuleTester({ onOpenRule }: { onOpenRule: (id: string) => void }) {
  const { dict } = useI18n()
  const [text, setText] = useState(pretty(EXAMPLES[0].event))
  const [result, setResult] = useState<RuleTestResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function run() {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(text)
    } catch (e) {
      setResult(null)
      return setError(dict.tester.invalidJson(e instanceof Error ? e.message : ''))
    }
    if (!event || typeof event !== 'object' || typeof event.type !== 'string') {
      setResult(null)
      return setError(dict.tester.missingType)
    }
    setBusy(true)
    setError('')
    const res = await testRules(event as { type: string })
    setBusy(false)
    if (!res.ok) {
      setResult(null)
      return setError(res.status === 404 || res.status === 405 ? dict.tester.missingTester : res.error)
    }
    setResult(res.data)
  }

  return (
    <section aria-label={dict.tester.sectionAria} className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="panel flex min-w-0 flex-col">
        <div className="panel-head">
          <Flask size={15} aria-hidden className="text-primary" />
          <h2 className="text-sm font-medium text-zinc-100">{dict.tester.eventHead}</h2>
          <span className="ml-auto text-[11px] text-zinc-500">{dict.tester.eventHint}</span>
        </div>
        <div className="px-4 pt-3">
          <p className="mb-2 text-xs text-zinc-500">{dict.tester.examplesLabel}</p>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((ex, i) => (
              <button key={dict.tester.examples[i]} type="button" onClick={() => { setText(pretty(ex.event)); setResult(null); setError('') }}
                className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:border-primary/40 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {dict.tester.examples[i]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-1 flex-col px-4 py-3">
          <label htmlFor="rule-test-event" className="sr-only">{dict.tester.jsonLabel}</label>
          <textarea
            id="rule-test-event"
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            rows={16}
            className="min-h-[18rem] flex-1 rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 font-mono text-xs leading-relaxed text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="mt-3 flex items-center gap-2">
            <button type="button" onClick={() => void run()} disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-strong px-3.5 py-2 text-xs font-medium text-white hover:bg-primary-tint disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Play size={13} weight="fill" aria-hidden /> {busy ? dict.tester.running : dict.tester.run}
            </button>
            <span className="text-[11px] text-zinc-500">{dict.tester.noAlerts}</span>
          </div>
          {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
        </div>
      </div>

      <div className="panel min-w-0">
        <div className="panel-head">
          <ShieldCheck size={15} aria-hidden className="text-primary" />
          <h2 className="text-sm font-medium text-zinc-100">{dict.tester.resultHead}</h2>
          {result && (
            <span className="ml-auto text-[11px] text-zinc-500">
              {dict.tester.evaluated(result.evaluated, result.event_type)}
            </span>
          )}
        </div>
        {!result ? (
          <EmptyState icon={Flask} title={dict.tester.emptyTitle} hint={dict.tester.emptyHint} />
        ) : result.matches.length === 0 ? (
          <EmptyState icon={MagnifyingGlass} title={dict.tester.noMatchesTitle} hint={dict.tester.noMatchesHint(result.evaluated, result.event_type)} />
        ) : (
          <ul role="status" className="divide-y divide-white/[0.05]">
            {result.matches.map((m) => (
              <li key={m.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={m.severity} />
                  <span className="text-[13px] font-medium text-zinc-100">{m.name}</span>
                  {m.mitre && <MonoTag className="border-primary/20 text-primary-soft">{m.mitre}</MonoTag>}
                  {m.tactic && <span className="text-[11px] text-zinc-500">{m.tactic}</span>}
                  <button type="button" onClick={() => onOpenRule(m.id)}
                    className="ml-auto rounded-sm text-[11px] text-primary-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {dict.tester.openRule}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-500">
                  {dict.tester.matchedOn}{m.matched_on.map((f) => <span key={f} className="mr-1.5 font-mono text-zinc-300">{f}</span>)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
