'use client'

// Socket.io channel to web/console-service, used ONLY by the AI analyst
// view (ask/step/delta/done/error). Telemetry no longer flows through
// this bus: events, alerts, rules and stats come straight from the
// engine API via use-engine-stream. If console-service is not running
// the rest of the console keeps working; the analyst view shows a real
// offline state. An account limited to host groups gets no hub
// credential (app/api/hub-token): the hub reads every machine, so the
// provider does not connect and the view says why ('scoped').

import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
import type { Socket } from 'socket.io-client'
import { io } from 'socket.io-client'
import { analystSocketOptions } from '@/lib/analyst-channel'

export type AnalystConnStatus = 'connecting' | 'live' | 'down' | 'scoped'

type AnalystState = {
  status: AnalystConnStatus
  // The socket once it exists (it is created after the credential
  // fetch): state, so a consumer mounted before that re-renders and can
  // subscribe. getSocket reads the same socket without subscribing.
  socket: Socket | null
  getSocket: () => Socket | null
}

const Ctx = createContext<AnalystState | null>(null)

// Resolves the console-service endpoint:
//   1. NEXT_PUBLIC_CONSOLE_URL when set (e.g. http://lab-host:3003)
//   2. http://localhost:3003 when developing on this machine
//   3. same origin (reverse proxy in front of console-service, path '/')
function consoleServiceUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_CONSOLE_URL
  if (explicit) return explicit
  if (typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) {
    return 'http://localhost:3003'
  }
  return '/?XTransformPort=3003'
}

export function AnalystProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AnalystConnStatus>('connecting')
  const [liveSocket, setLiveSocket] = useState<Socket | null>(null)
  const socketRef = useRef<Socket | null>(null)

  useEffect(() => {
    let cancelled = false
    let socket: Socket | null = null
    const connect = async () => {
      // The hub credential (when the hub demands one) is a short-lived
      // ticket from the console's own authenticated route, never the
      // hub's secret and never in the bundle. It is fetched again on
      // every connection attempt, so a reconnection after the ticket
      // expired still gets in. A loopback hub without a token answers
      // with an empty string.
      const ticket = async (): Promise<string | 'scoped'> => {
        try {
          const res = await fetch('/api/hub-token', { cache: 'no-store' })
          if (res.ok) return ((await res.json()) as { token?: string }).token ?? ''
          if (res.status === 403 && ((await res.json()) as { error?: string }).error === 'scoped_account') return 'scoped'
        } catch {
          // offline console or older server: connect without credentials
        }
        return ''
      }
      let first: string | null = await ticket()
      if (first === 'scoped') {
        if (!cancelled) setStatus('scoped')
        return
      }
      if (cancelled) return
      socket = io(
        consoleServiceUrl(),
        analystSocketOptions((cb) => {
          // the first attempt uses the ticket just fetched, later ones a new one
          const next = first !== null ? Promise.resolve(first) : ticket()
          first = null
          void next.then((t) => cb(t && t !== 'scoped' ? { token: t } : {}))
        }),
      )
      socketRef.current = socket
      setLiveSocket(socket)
      socket.on('connect', () => setStatus('live'))
      socket.on('disconnect', () => setStatus('down'))
      socket.on('connect_error', () => setStatus('down'))
    }
    void connect()
    return () => {
      cancelled = true
      socket?.disconnect()
      socketRef.current = null
      setLiveSocket(null)
    }
  }, [])

  const getSocket = useCallback(() => socketRef.current, [])

  return <Ctx.Provider value={{ status, socket: liveSocket, getSocket }}>{children}</Ctx.Provider>
}

export function useAnalystChannel(): AnalystState {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAnalystChannel debe usarse dentro de AnalystProvider')
  return ctx
}
