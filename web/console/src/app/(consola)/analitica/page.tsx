'use client'

// bluetardigrade v2 · Analítica: the charts of the classic panel (ATT&CK
// coverage with validation, the alert timeline, triage flow, risk over
// time, the week × hour grid…), each with its table and its export.
import '@/components/v2/v2.css'
import { useEffect } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { V2Providers } from '@/components/v2/providers'
import { V2Shell } from '@/components/v2/shell'
import { AnalyticsView } from '@/components/v2/analytics/analytics-view'

function Analytics() {
  const { dict } = useI18n()
  useEffect(() => {
    document.title = dict.v2.analytics.pageTitle
  }, [dict])
  return (
    <V2Shell current="analitica" title={dict.v2.analytics.title}>
      <AnalyticsView />
    </V2Shell>
  )
}

export default function AnalyticsPage() {
  return (
    <V2Providers>
      <Analytics />
    </V2Providers>
  )
}
