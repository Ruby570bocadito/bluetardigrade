'use client'

// Inicio · puesta en marcha: on a genuinely fresh installation (the engine
// live, nothing in the inventory and no active host, all of it read from
// the engine; lib/onboarding decides) Inicio offers the four first steps of
// Ajustes by itself, until the operator says not to offer them again in
// this browser. Ajustes keeps the steps reachable whatever is chosen here.
import { useEffect, useMemo, useState } from 'react'
import { ListChecks } from '@phosphor-icons/react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEngine } from '@/components/providers/engine-provider'
import { useFleet } from '@/components/providers/fleet-provider'
import { readDismissed, shouldAutoOpen, writeDismissed } from '@/lib/onboarding'
import { v2SettingsLink } from '@/lib/v2/settings-model'
import { onboardingFacts } from '../settings/settings-map'

export function FirstRunOffer() {
  const { dict } = useI18n()
  const t = dict.v2.firstRunOffer
  const { status } = useEngine()
  const { enroll, fleet, loaded } = useFleet()
  // read after mount (the server render has no browser storage); until then
  // it counts as dismissed, so the card never flashes where it was turned down
  const [dismissed, setDismissed] = useState(true)
  useEffect(() => setDismissed(readDismissed(window.localStorage)), [])
  const facts = useMemo(() => onboardingFacts(status, loaded, enroll, fleet), [status, loaded, enroll, fleet])
  if (!shouldAutoOpen(facts, dismissed)) return null

  return (
    <section className="v2-panel v2-firstrun-offer" aria-labelledby="v2-firstrun-offer">
      <ListChecks className="v2-firstrun-icon" aria-hidden="true" />
      <div>
        <h2 id="v2-firstrun-offer">{t.title}</h2>
        <p className="v2-small v2-dim">{t.hint}</p>
      </div>
      <div className="v2-actions">
        <a className="v2-btn v2-btn-primary" href={v2SettingsLink('puesta-en-marcha')}>
          {t.open}
        </a>
        <button
          type="button"
          className="v2-btn"
          onClick={() => {
            writeDismissed(window.localStorage, new Date())
            setDismissed(true)
          }}
        >
          {t.dismiss}
        </button>
      </div>
    </section>
  )
}
