'use client'

// bluetardigrade · centro de mando: Inicio, at the root. The sections live
// next to it in this route group; the classic console is parked at
// /clasica until it is deleted, and the proxy redirects the old /?view=
// and /v2 links (lib/legacy-links).
import '@/components/v2/v2.css'
import { useEffect } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { V2Providers } from '@/components/v2/providers'
import { V2Shell } from '@/components/v2/shell'
import { HomeView } from '@/components/v2/home/home-view'

function Home() {
  const { dict } = useI18n()
  useEffect(() => {
    document.title = dict.v2.pageTitle
  }, [dict])
  return (
    <V2Shell current="inicio" title={dict.v2.topbar.title}>
      <HomeView />
    </V2Shell>
  )
}

export default function CommandCenterPage() {
  return (
    <V2Providers>
      <Home />
    </V2Providers>
  )
}
