// Captures the command center screenshots used by the root README
// (docs/assets/console-*.png). Two modes:
//
// 1. REAL ENGINE (default). Nothing fabricates data: point it at a
//    console wired to a running engine.
//
//    Lab recipe (loopback only):
//      1. go build -o <lab>/engine ./cmd/engine
//         go build -o <lab>/scenario ./scripts/dev-tests/scenario
//      2. engine run -addr 127.0.0.1:17777 -api 127.0.0.1:17778 -rules rules
//         -sequences sequences -beacons beacons.yaml -thresholds thresholds.yaml
//         -suppressions <file> -store <db> -lifecycle <file> -api-token <t>
//         -allow-kill -respond-operators <v2 file> -respond-audit <file>
//         (relative paths, and the engine started under
//         `unshare -r -u` with `hostname LAB-SOC-01`, so no local path or
//         machine name reaches a screenshot)
//      3. feed it with the scenario in a loop (plus -beacon / -burst rounds)
//         and a few POST /api/respond/kill attempts (executed and denied);
//      4. cd web/console && bun run build && ENGINE_API_URL=http://127.0.0.1:17778
//         SF_API_TOKEN=<t> bun run start
//      5. open a case from the alert queue (select alerts, «Añadir a un
//         incidente»), then run this script.
//
// 2. FIXTURES (`CONSOLE_CAPTURE_FIXTURES=1`, fixtures.mjs). Same route-interception
//    approach as scripts/dev-tests/check_console_browser.mjs: the engine
//    responses are contract-true fixtures (OpenAPI shapes), LAB-* hosts,
//    source=simulate, so the console itself labels the window as demo
//    data. Exists so the capture set stays reproducible on hosts without
//    the Go toolchain.
//
// Scenario events and fixtures carry source=simulate, so the command center
// shows its «demo» badge in the top bar: the captures keep it on purpose.
//
// Env: CONSOLE_URL (default http://127.0.0.1:3000), CONSOLE_TEST_TOOLS
// (directory with playwright, default tools/console-tests),
// CONSOLE_CAPTURE_FIXTURES=1, CONSOLE_CHROMIUM_PATH, CAPTURE_ONLY (comma-
// separated file names without .png, to retake a few), CONSOLE_LOGIN_URL (a
// console with accounts, for the sign-in page; default CONSOLE_URL). The
// fixtures live in fixtures.mjs.

import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { fixtureEngine } from './fixtures.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../..')
const ASSETS = path.resolve(here, '..')
const tooling = process.env.CONSOLE_TEST_TOOLS || path.join(repo, 'tools/console-tests')
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright')
const base = (process.env.CONSOLE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '')
const FIXTURES = process.env.CONSOLE_CAPTURE_FIXTURES === '1'

// ------------------------------------------------------------------ shots
const ONLY = (process.env.CAPTURE_ONLY || '').split(',').filter(Boolean)
const SHOTS = [
  // the sign-in page of a console with personal accounts
  { file: 'console-login.png', path: '/login', login: true },
  { file: 'console-inicio.png', path: '/' },
  { file: 'console-alertas.png', path: '/alertas', openFirst: true },
  { file: 'console-seleccion.png', path: '/alertas', pickRows: 3 },
  { file: 'console-incidentes.png', path: '/incidentes', openFirst: true },
  { file: 'console-equipos.png', path: '/equipos?equipo=LAB-WKS-01&pestana=grafo' },
  { file: 'console-investigar.png', path: '/investigar' },
  { file: 'console-deteccion.png', path: '/deteccion' },
  { file: 'console-cobertura.png', path: '/deteccion?vista=cobertura' },
  { file: 'console-cadenas.png', path: '/deteccion?vista=cadenas' },
  { file: 'console-supresiones.png', path: '/deteccion?vista=supresiones' },
  { file: 'console-respuesta.png', path: '/respuesta' },
  { file: 'console-analitica.png', path: '/analitica' },
  { file: 'console-plataforma.png', path: '/plataforma' },
  { file: 'console-avisos.png', path: '/ajustes?vista=avisos' },
  // the NOC wall on its investigation graph screen
  { file: 'console-noc.png', path: '/noc', key: '2' },
  // the same pages on a 390 x 844 phone
  { file: 'console-movil-inicio.png', path: '/', phone: true },
  { file: 'console-movil-alertas.png', path: '/alertas', phone: true },
  { file: 'console-movil-equipos.png', path: '/equipos', phone: true },
]

// CONSOLE_CHROMIUM_PATH: a Chromium to use instead of playwright's own download
const browser = await chromium.launch({ headless: true, executablePath: process.env.CONSOLE_CHROMIUM_PATH || undefined })
try {
  for (const shot of SHOTS) {
    if (ONLY.length && !ONLY.includes(shot.file.replace(/\.png$/, ''))) continue
    const viewport = shot.phone ? { width: 390, height: 844 } : { width: 1600, height: 1000 }
    const page = await browser.newPage({ viewport, deviceScaleFactor: shot.phone ? 3 : 2, isMobile: !!shot.phone, hasTouch: !!shot.phone, reducedMotion: 'reduce', locale: 'es-ES' })
    if (FIXTURES) await fixtureEngine()(page)
    await page.goto((shot.login ? (process.env.CONSOLE_LOGIN_URL || base).replace(/\/$/, '') : base) + shot.path)
    await page.locator(shot.login ? 'form' : shot.path === '/noc' ? '.v2-noc' : '#v2-content').first().waitFor()
    // let the first poll, the snapshot and the chart layouts land
    await page.waitForTimeout(5000)
    if (shot.openFirst) {
      await page.locator('#v2-content table tbody tr, #v2-content button.v2-case').first().click()
      await page.waitForTimeout(800)
    }
    if (shot.pickRows) {
      const boxes = page.getByRole('checkbox', { name: /^Seleccionar (?!todas)/ })
      for (let i = 0; i < shot.pickRows; i++) await boxes.nth(i).check()
      await page.locator('.v2-bulk').waitFor()
    }
    if (shot.key) {
      await page.keyboard.press(shot.key)
      await page.waitForTimeout(2500)
    }
    await page.screenshot({ path: path.join(ASSETS, shot.file) })
    console.log('shot: ' + shot.file)
    await page.close()
  }
} finally {
  await browser.close()
}
