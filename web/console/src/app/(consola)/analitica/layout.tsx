import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// Server-rendered title of Analítica (Spanish, like the rest of the server
// render); the page switches it to the operator's language.
export const metadata: Metadata = { title: 'Analítica · bluetardigrade' }

export default function AnalyticsLayout({ children }: { children: ReactNode }) {
  return children
}
