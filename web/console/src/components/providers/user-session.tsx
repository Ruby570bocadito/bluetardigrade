'use client'

// Who is using the console (GET /api/console/me). The role only shapes
// the UI; the engine proxy enforces it on every write.

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { DEFAULT_ME, PENDING_ME, fetchMe, type ConsoleMe } from '@/lib/console-user'

const Ctx = createContext<ConsoleMe>(DEFAULT_ME)

export function ConsoleUserProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<ConsoleMe>(PENDING_ME)
  useEffect(() => {
    let alive = true
    void fetchMe().then((next) => { if (alive) setMe(next ?? DEFAULT_ME) })
    return () => { alive = false }
  }, [])
  return <Ctx.Provider value={me}>{children}</Ctx.Provider>
}

export function useConsoleUser(): ConsoleMe {
  return useContext(Ctx)
}
