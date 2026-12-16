'use client'

// bluetardigrade · the classic console, parked at /clasica while the
// command center holds the root; it goes away once the new console has
// been used for real. Its views still live in ?view= on this page.
// Telemetry (events, alerts, rules, stats) comes straight from the Go
// engine API over SSE via use-engine-stream; the AI analyst rides the
// console-service socket.

import { EngineProvider } from '@/components/providers/engine-provider'
import { AnalystProvider } from '@/components/providers/socket-provider'
import { ConsoleShell } from '@/components/console/shell'
import { IncidentsProvider } from '@/components/providers/incidents-provider'
import { FleetProvider } from '@/components/providers/fleet-provider'
import { ConsoleUserProvider } from '@/components/providers/user-session'
import { I18nProvider } from '@/components/providers/i18n-provider'

export default function ConsolePage() {
  return (
    <I18nProvider>
      <ConsoleUserProvider>
        <EngineProvider>
          <AnalystProvider>
            <IncidentsProvider>
              <FleetProvider>
                <ConsoleShell />
              </FleetProvider>
            </IncidentsProvider>
          </AnalystProvider>
        </EngineProvider>
      </ConsoleUserProvider>
    </I18nProvider>
  )
}
