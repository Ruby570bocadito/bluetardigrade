# bluetardigrade console (SOC)

The browser console of the framework, the **command center**: Inicio with
the state of the SOC in one line, the alert queue (live or stored history),
cases, investigation over the live telemetry, the fleet and each host,
the Active Directory snapshot, detection engineering, response, reports,
Analítica, the engine's health, the settings and a NOC wall, with an
optional AI analyst using the configured provider. Spanish by default,
English with **EN** in the top bar. Dark, one amber accent, severity colors
that encode data and nothing that glows.

## Data flow and demo boundaries

```
Go engine (internal/api, 127.0.0.1:7778)
  ├─ GET /api/stream   SSE  ->  use-engine-stream (events, alerts live)
  ├─ GET /api/stats    poll 2s (uptime, counters, severity breakdown)
  ├─ GET /api/events | /api/alerts   initial/reconnect/manual snapshot
  ├─ GET /api/rules   initial sync + polling (hot reload)
  └─ GET /api/{alerts,events}/export?format=jsonl|csv   downloads
        ▲
        └── same-origin proxy route: web/console/src/app/api/engine/[...path]
              (the engine needs no CORS headers; GET plus the guarded alert-triage POST)

console-service (Bun, socket.io :3003)   ->  AI analyst only
```

The hub keeps its own engine-fed copy of recent alerts, events and rules
so the analyst works on the engine's record of an alert, not the
browser's. It sends sockets analyst frames only (`analyst:step`, `:delta`,
`:done`, `:error`, each tagged with the `requestId` of the request it
answers); no telemetry is pushed to a socket. A console that disconnects
cancels its analyses.

Telemetry comes straight from the engine API; the hub
(`console-service/`) is only used for the AI analyst. If the engine is
unreachable the console says so (`Motor offline`) and clears stale telemetry
without manufacturing replacement events;
when the hub is down only the analyst view is affected.

Product installs contain no demo generator. The engine receives sensor/provider records; older stored `source=simulate` records remain explicitly labeled. The top bar shows a **demo** badge while the received window
holds simulator or benchmark events, also on a phone.
`source` is sender-declared, not an attestation. Tests use isolated fixtures.
Archived screenshots use historical generated inputs; they are not proof of a Windows endpoint deployment.

The provider uses bounded requests and serial polling. Snapshots merge with
incoming frames, SSE replay preserves triage decisions, and optional response
state clears on a real 404. Inicio says what needs attention now; Plataforma
shows the pipeline's counters and reads the engine again on demand.
API reachability and live-channel connectivity are tracked separately.
Unavailable metrics show —. The rolling chart ages out during sensor inactivity
and describes a buffer sample, not complete historical retention.

## Sections

Every section is a page of its own at the root (`src/app/(consola)`), built
from `src/components/v2` and the pure models in `src/lib/v2`. They all read
the same data providers (`components/v2/providers.tsx`: language, console
account, engine stream, fleet and cases).

| Section | Path | What it shows |
|---------|------|---------------|
| Inicio | `/` | The state of the SOC in one line, the five numbers, ATT&CK matrix, live alerts, host health, sensors, event log and telemetry; the first-run offer on a fresh install |
| Alertas | `/alertas` | The queue (list, board or focus), live or stored history, saved searches, bulk actions, and the open alert's detail, graph, triage and owner |
| Incidentes | `/incidentes` | Cases: status, severity, owner, alerts, graph, response plan and report |
| Investigar | `/investigar` | The feed with its query bar, process trees, network, saved queries, read-only SQL (`?modo=sql`) and the AI analyst (`?modo=analista`) |
| Equipos | `/equipos` | Inventory, risk map, silent hosts, groups, relations, enrollment and a page per host (`?equipo=`) |
| Directorio | `/directorio` | Active Directory posture, findings, objects and sensor coverage |
| Detección | `/deteccion` | Rules, ATT&CK coverage, chains, tester, noise, suppressions, validation battery (`?vista=validacion&sc=`), indicators and rule drafts |
| Respuesta | `/respuesta` | What can be acted on, the audit, denials, containment, crisis room, plans, metrics and an alert's response with its forensic evidence |
| Informes | `/informes` | The report catalogue, executive and SOC reports, fleet coverage, cases, the analyst write-up, the library and data exports |
| Analítica | `/analitica` | The SOC's charts with their tables and exports |
| Plataforma | `/plataforma` | The engine's runtime counters per stage: ingest, detection, correlator, beacons, thresholds, webhook and store |
| Ajustes | `/ajustes` | Accounts, my account, notification channels, AD, host groups, ingest, integrations, the console audit and first run |
| NOC | `/noc` | A read-only rotation for a wall monitor |

The top bar holds the palette (**Ctrl+K**), the live state with its demo
badge, the clock (local time or UTC) and the language. **g** and a letter
open a section (`?` lists them; **g m** is the NOC wall).

**Old links.** `src/proxy.ts` answers the classic console's links with a
permanent redirect to the same place (`src/lib/legacy-links.ts`, tested):
`/?view=…` with its keys, `/v2/…`, `/movil` and `/clasica…`. Engine
notifications link to `/alertas?alert=<id>`.

**Saved searches** of the alert queue are kept in this browser
(`bluetardigrade.v2.alert-searches.v1`, up to 20). The classic console's
saved searches are carried over once per browser. A store that cannot be
read is reported and never overwritten. Query text is persisted, so avoid
credentials in it.
[Operator guide and verification limits](../../docs/INVESTIGACIONES-GUARDADAS-Y-ANALISTA.md).

## Quickstart

Requirements: [bun](https://bun.sh). Run each terminal from the repository root.

```bash
# terminal 1 - the real engine (rules + API on :7778)
go run ./cmd/engine

# terminal 2 (optional) - AI analyst hub (socket.io on :3003)
cd web/console-service && bun install --frozen-lockfile && bun run dev

# terminal 3 - console (Next.js on :3000)
cd web/console && bun install --frozen-lockfile && bun run dev
```

Open http://localhost:3000. Without the engine the console renders its
honest empty/offline states; without console-service everything works
except the analyst view.

If the engine starts with `-api-token`, give the same secret to the
console's server side or the proxy rides into 401s: set `SF_API_TOKEN`
in `web/console/.env` (copy `web/console/.env.example`) before
`bun run dev`. See [Configuration](#configuration) below.

## Lockfile policy

The analyst hub's HTTP and WebSocket origins are included in the production
CSP from `NEXT_PUBLIC_CONSOLE_URL` (default `http://localhost:3003`). Changing
this public URL requires rebuilding the console. The hub independently
validates browser origins for polling and WebSocket handshakes; extend
`CONSOLE_CORS_ORIGIN` when serving the console at another origin. Analyst
concurrency and the request budget also apply across all hub connections.

## Content security policy

The CSP is minted per request by the access proxy (`src/proxy.ts`): in
production `script-src` is `self` + a fresh `nonce` + `strict-dynamic` —
never `unsafe-inline`. The proxy publishes the policy on the request
headers so Next.js signs its own bootstrap scripts with the same nonce,
and `app/layout.tsx` reads `x-nonce` to sign the inline language boot (the
only hand-written script in the tree). Dev keeps the inline/eval
allowances the React refresh runtime needs. `style-src` stays
`unsafe-inline` (Tailwind and component inline styles). Because two CSP headers intersect, the policy lives only in
the proxy — `next.config.ts` keeps the static headers (frame options,
nosniff, referrer, permissions). `scripts/dev-tests/check_console_csp.mjs`
regresses the whole pipeline against the production build: nonce present,
rotating per request, every script tag signed, no inline fallback.

`bun.lock` is the only lockfile in this package: bun is the toolchain
the docs and the installer rely on, and keeping a second `package-lock.json`
in parallel produced real drift (the two files resolved different
`@types/node` versions). npm users can reproduce a resolution at any
time with `npm install --package-lock-only` if they need one locally,
but it is not committed. The optional browser-test tooling outside this
package (`tools/console-tests`) follows the same policy: exact versions
and a committed `bun.lock`, `node_modules` local only.

## Look and tokens

The command center is dark: neutral near-black surfaces, one amber accent
for what is active or primary, the severity colors for what carries meaning,
flat panels and nothing that glows. Every rule lives under `.v2` in
`src/components/v2/v2.css`, with its tokens on `.v2` (`--v2-bg`, `--v2-panel`,
`--v2-text*`, `--v2-accent`, `--v2-sev-*`, and the chart series
`--v2-series-*`, without violet). The quiet text reads at 4.5:1 or more on
every surface; `scripts/dev-tests/check_console_a11y.mjs` (axe, WCAG 2.1 AA)
sweeps every section and tab — `make console-a11y`.

`src/app/globals.css` still carries the base the root layout loads
(Tailwind and the palette `scripts/dev-tests/check_console_theme.py`
validates); the sign-in pages are server-rendered on their own.

Type: Geist Sans for the interface, Geist Mono for ids, timestamps, IPs and
numbers.

### Motion and reduced motion

Motion only marks a state change: a drawer sliding in, a row that just
arrived, the NOC wall changing screens. `motion/react` runs under
`<MotionConfig reducedMotion="user">`, and `v2.css` stills every animation and
transition under `prefers-reduced-motion: reduce`.
`scripts/dev-tests/check_console_motion.mjs` loads Inicio and the NOC wall
with the preference emulated and asserts nothing runs, then requires the
NOC rotation bar to animate without it — a positive control.

## Configuration

- `ENGINE_API_URL` (console, server side): engine API base the proxy
  route forwards to, default `http://127.0.0.1:7778`.
- `SF_API_TOKEN` (console, server side): bearer the proxy rides on
  every forwarded request, the same env var the engine (`-api-token`
  falls back to it) and the console-service bridge honor — a
  token-protected engine needs exactly this one entry on the console
  side; without it the console would sit in 401s.
- `CONSOLE_ALLOWED_HOSTS` (console, server side): comma-separated
  hostnames the proxy serves besides loopback (`localhost`,
  `127.0.0.1`, `::1` are always served). The dev server binds beyond
  loopback, and the proxy is the one listener that bridges a browser
  to engine telemetry, so any other Host gets a 403 that names this
  var — the console posture mirrors the engine's: loopback
  friction-free, beyond loopback loud and explicit.
- Same-origin requests: nothing is forwarded, reads included, when the
  request shows a cross-site browser context (mismatched `Origin` or
  `Sec-Fetch-Site: cross-site`), so a hostile page can neither drive-by
  close alerts nor make the console query the engine on its behalf (a
  reputation lookup spends provider quota); headerless clients (curl,
  the dev-tests smokes), the console's own requests and a typed address
  keep working. Covered by `bun test` (`route.test.ts`) alongside the
  live-fire matrix of the role report.
- Administration reads: with accounts, `GET` of `/api/settings/*`,
  `/api/enroll`, `/api/respond/audit` and `/metrics` needs an
  administrator, like their writes. Every other read stays open to any
  account. The Respuesta activa view tells the other roles that the
  audit is an administrator's read.
- `NEXT_PUBLIC_ENGINE_API` (console, client side): bypass the proxy and
  talk to the engine directly (only useful when the engine serves CORS).
- `NEXT_PUBLIC_CONSOLE_URL` (console): point the analyst socket at a
  remote hub, e.g. `NEXT_PUBLIC_CONSOLE_URL=http://lab-host:3003`. On
  localhost it defaults to `http://localhost:3003`; behind a reverse
  proxy it falls back to the same origin.
- `PORT` / `CONSOLE_HOST` / `CONSOLE_CORS_ORIGIN` (console-service):
  hub bind and CORS allowlist; see `console-service/`.
- Access control. `bun run dev` / `bun run start` bind `127.0.0.1`.
  Host pinning stops DNS rebinding but not a non-browser client, which
  can send `Host: localhost` from anywhere it can reach the port; so a
  console served to other machines needs `CONSOLE_ACCESS_TOKEN` or
  per-analyst accounts (`CONSOLE_USERS_FILE`): browsers sign in at
  `/login` and get a session cookie (accounts may add a TOTP second
  step), scripts send HTTP Basic (any user name, the token as password);
  put TLS in front. Accounts, sessions and
  their limits: `docs/OPERATIONS.md`, "Console accounts, roles and
  audit". Extra hosts without it are refused unless
  `CONSOLE_ALLOW_UNAUTHENTICATED=1` declares an authenticating front
  end. With `CONSOLE_ACCESS_TOKEN` alone, wrong tokens are limited per
  client address and overall (ten per address, two hundred in total,
  per five minutes), at the sign-in form and for HTTP Basic. The
  address comes from `X-Forwarded-For` only through the reverse proxies
  declared in `CONSOLE_TRUSTED_PROXY_HOPS`; without them every attempt
  shares the ten. The analyst
  hub accepts sockets only with `HUB_ACCESS_TOKEN` when
  it is set (mandatory when the hub binds beyond loopback). The browser
  never holds that secret: the authenticated `/api/hub-token` route hands
  it a ticket signed with it that opens a socket for two minutes, fetched
  again on every reconnection. With the token set, the hub's status page and the detail
  of `GET /health` need it too (`Authorization: Bearer`); without it
  `/health` answers `{service, status}` only.
- Analyst triage (console-service): `ANALYST_BASE_URL`,
  `ANALYST_API_KEY` and `ANALYST_MODEL` for any OpenAI-compatible
  endpoint. Without configuration the analyst panel reports it clearly
  and the rest of the console keeps working.

The analyst performs an actual HTTP request; it no longer animates an
already-completed response as token streaming. Local ATT&CK context is a
static note lookup. Alert/event/rule JSON and operator questions are bounded;
all endpoint evidence is treated as untrusted. No model is called by tests.

The interface is in Spanish by default (the primary audience of the
project) and in English with **EN** in the top bar.

## Alert history and lifecycle lenses

The alert queue has **En vivo** and **Histórico** modes. The latter
uses `GET /api/alerts/search` through the existing read-only proxy. It
searches SQLite when enabled and labels the 256-alert memory window otherwise.
It has 25-row pages, lifecycle/severity/text filters and pinned cursors;
manual refresh starts a new search and includes later arrivals. Source and
lifecycle filters use `historial=1` and `estado=open|new|acknowledged|closed`
in the URL. Page positions are local to the view; a refresh starts at page one.

Queries are debounced, bounded and canceled when obsolete or unmounted.
Lifecycle updates and successful POST acknowledgements patch historical rows
outside the live buffer, so triage does not require a working SSE channel.
An old lifecycle timestamp cannot revert a newer close or reopen.

The engine must include the search endpoint. Older engines produce an
explicit capability error, with the live view still available. See
[OPERATIONS.md](../../docs/OPERATIONS.md) for the scan, retention, cursor
and validation limits.

## Informes SOC

En Alertas, el detalle conserva fuente declarada, atributos y flujo del motor.
**Informes › Informe de analista** recoge el análisis humano de una alerta y
congela su snapshot: no ejecuta una respuesta ni cambia el triaje. Los
informes se guardan explícitamente en este navegador/origen; la biblioteca
permite reabrirlos, exportarlos (Markdown o JSON) y borrarlos, también los de
alertas fuera de retención. Las revisiones detectan pestañas desactualizadas;
localStorage no es una transacción multiusuario. Errores de cuota y registro
corrupto son visibles y el registro corrupto no se sobrescribe.
[Operación completa y límites](../../docs/SOC-INTEGRACIONES-E-INFORMES.md).
