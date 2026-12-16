'use client'

// /clasica/movil: the classic console's phone view (components/console/
// mobile-console.tsx), parked with the rest of the classic console; the
// installable app now opens the command center at the root. Same access
// gate: a phone without a session is sent to /login first.

import { EngineProvider } from '@/components/providers/engine-provider'
import { IncidentsProvider } from '@/components/providers/incidents-provider'
import { FleetProvider } from '@/components/providers/fleet-provider'
import { ConsoleUserProvider } from '@/components/providers/user-session'
import { I18nProvider } from '@/components/providers/i18n-provider'
import { MobileConsole } from '@/components/console/mobile-console'

export default function MobilePage() {
  return (
    <I18nProvider>
      <ConsoleUserProvider>
        <EngineProvider>
          <IncidentsProvider>
            <FleetProvider>
              <MobileConsole />
            </FleetProvider>
          </IncidentsProvider>
        </EngineProvider>
      </ConsoleUserProvider>
    </I18nProvider>
  )
}
