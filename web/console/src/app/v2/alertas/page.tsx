'use client'

// bluetardigrade v2 · Alertas: the triage queue of the command center,
// with the same providers and live data as Inicio and the classic console.
import '@/components/v2/v2.css'
import { useEffect } from 'react'
import { I18nProvider, useI18n } from '@/components/providers/i18n-provider'
import { ConsoleUserProvider } from '@/components/providers/user-session'
import { EngineProvider } from '@/components/providers/engine-provider'
import { IncidentsProvider } from '@/components/providers/incidents-provider'
import { V2Shell } from '@/components/v2/shell'
import { AlertsView } from '@/components/v2/alerts/alerts-view'

function Alerts() {
  const { dict } = useI18n()
  useEffect(() => {
    document.title = dict.v2.alertsView.pageTitle
  }, [dict])
  return (
    <V2Shell current="alertas" title={dict.v2.alertsView.title}>
      <AlertsView />
    </V2Shell>
  )
}

export default function AlertsPage() {
  return (
    <I18nProvider>
      <ConsoleUserProvider>
        <EngineProvider>
          <IncidentsProvider>
            <Alerts />
          </IncidentsProvider>
        </EngineProvider>
      </ConsoleUserProvider>
    </I18nProvider>
  )
}
