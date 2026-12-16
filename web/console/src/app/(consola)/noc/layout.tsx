import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// Server-rendered title of the wall (Spanish, like the rest of the server
// render); the page switches it to the operator's language.
export const metadata: Metadata = { title: 'Modo NOC · bluetardigrade' }

export default function NocLayout({ children }: { children: ReactNode }) {
  return children
}
