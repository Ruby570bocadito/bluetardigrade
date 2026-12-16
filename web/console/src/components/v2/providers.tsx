'use client'

// The data every v2 page reads, set up in one place: the language, the
// console account, the engine stream, the machine inventory and the cases.
// The counts on the section rail read these on every page.
import type { ReactNode } from 'react'
import { I18nProvider } from '@/components/providers/i18n-provider'
import { ConsoleUserProvider } from '@/components/providers/user-session'
import { EngineProvider } from '@/components/providers/engine-provider'
import { FleetProvider } from '@/components/providers/fleet-provider'
import { IncidentsProvider } from '@/components/providers/incidents-provider'

export function V2Providers({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <ConsoleUserProvider>
        <EngineProvider>
          <FleetProvider>
            <IncidentsProvider>{children}</IncidentsProvider>
          </FleetProvider>
        </EngineProvider>
      </ConsoleUserProvider>
    </I18nProvider>
  )
}
