import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { NextRequest } from 'next/server'
import { proxy } from './proxy'

// Old console links through the real proxy: redirected where the same
// thing lives now, but only past the access gate, so a link that has to
// sign in first keeps its original destination.
const KEYS = ['CONSOLE_USERS_FILE', 'CONSOLE_ACCESS_TOKEN'] as const
const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
})
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

const BASE = 'http://127.0.0.1:3000'
const page = (path: string, method = 'GET') => new NextRequest(BASE + path, { method, headers: { accept: 'text/html' } })
// the proxy builds absolute locations on the request's own URL (Next names loopback "localhost")
const target = (res: Response) => {
  const url = new URL(res.headers.get('location') ?? '')
  return url.pathname + url.search
}

describe('old console links', () => {
  test('a classic alert link lands on the alert in the command center, permanently', async () => {
    const res = await proxy(page('/?view=alertas&alert=0123456789abcdef'))
    expect(res.status).toBe(308)
    expect(target(res)).toBe('/alertas?alert=0123456789abcdef')
  })

  test('/v2 links and the phone view move to the root', async () => {
    expect(target(await proxy(page('/v2/equipos?equipo=LAB-WKS-01')))).toBe('/equipos?equipo=LAB-WKS-01')
    expect(target(await proxy(page('/movil')))).toBe('/')
    expect((await proxy(page('/v2', 'HEAD'))).status).toBe(308)
  })

  test('the old classic address moves to the root too', async () => {
    expect(target(await proxy(page('/clasica?view=alertas&alert=x')))).toBe('/alertas?alert=x')
    expect(target(await proxy(page('/clasica/movil')))).toBe('/')
  })

  test('the pages and writes pass through', async () => {
    for (const path of ['/', '/alertas?alert=x', '/equipos?vista=alta']) {
      const res = await proxy(page(path))
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
    }
    expect((await proxy(page('/?view=alertas', 'POST'))).headers.get('location')).toBeNull()
  })

  test('without a session the sign-in page keeps the old link as its destination', async () => {
    process.env.CONSOLE_ACCESS_TOKEN = 'token-de-prueba-de-la-consola'
    const res = await proxy(page('/?view=alertas&alert=0123456789abcdef'))
    expect(res.status).toBe(303)
    const location = new URL(res.headers.get('location') ?? '')
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('next')).toBe('/?view=alertas&alert=0123456789abcdef')
  })
})
