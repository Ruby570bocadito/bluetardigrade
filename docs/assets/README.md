# assets

Visual assets referenced from the documentation. Rendered outputs live
in this directory; their editable sources live in `src/` so the
rendered files stay uncluttered at the top level while everything
remains regenerable.

| File                          | Kind    | What it is                                            |
|-------------------------------|---------|-------------------------------------------------------|
| `logo.svg`                    | source  | bluetardigrade mark (README header, console rail and favicon) |
| `console-login.png`           | output  | the sign-in page of a console with personal accounts |
| `console-inicio.png`          | output  | Inicio: the world map of destinations, the state of the SOC, the five numbers, the ATT&CK matrix, live alerts and host health |
| `console-alertas.png`         | output  | the alert queue with an alert open: its detail, ATT&CK, neighbourhood graph and triage |
| `console-seleccion.png`       | output  | the alert queue with several alerts selected and the bulk bar |
| `console-incidentes.png`      | output  | a case: status, severity, owner, alerts and activity |
| `console-equipos.png`         | output  | a host page on its entity graph tab |
| `console-investigar.png`      | output  | Investigar: the live event feed with its query bar |
| `console-deteccion.png`       | output  | the rule catalogue |
| `console-cobertura.png`       | output  | ATT&CK coverage of the loaded rules |
| `console-cadenas.png`         | output  | kill chains step by step, with their last completion |
| `console-supresiones.png`     | output  | operator suppressions: scope, reason and expiry |
| `console-respuesta.png`       | output  | Respuesta: what can be acted on, the audit of executed and denied attempts |
| `console-analitica.png`       | output  | Analítica: the ATT&CK matrix with validation, the last hour by severity, lifecycle per tactic and the busiest rules |
| `console-plataforma.png`      | output  | Plataforma: the engine's runtime counters per stage |
| `console-avisos.png`          | output  | Ajustes → Avisos externos: the notification channels |
| `console-noc.png`             | output  | the NOC wall on its investigation graph screen |
| `console-movil-*.png`         | output  | Inicio, the alert queue and the hosts on a 390 × 844 phone |
| `src/capture_console.mjs`     | source  | Playwright script that captures every `console-*.png`: real-engine lab by default, `CONSOLE_CAPTURE_FIXTURES=1` for contract-true fixtures without a Go toolchain (lab recipe in its header) |
| `src/fixtures.mjs`            | source  | contract-true engine fixtures (OpenAPI shapes, LAB-* hosts, `source=simulate`) for the capture script |
| `showcase/*.webp`             | output  | the README's framed images: each capture in a browser window over the sign-in page's navy, `hero.webp` with Analítica over Inicio, and `movil.webp` with three phones |
| `src/frame_shots.mjs`         | source  | renders `showcase/*.webp` from the `console-*.png` captures (WebP through ffmpeg, or Chromium's own encoder where ffmpeg is not installed) |

To retake the set: build the console, start it, then

```bash
CONSOLE_URL=http://127.0.0.1:3000 CONSOLE_CAPTURE_FIXTURES=1 node docs/assets/src/capture_console.mjs
node docs/assets/src/frame_shots.mjs
```

(`CONSOLE_LOGIN_URL` points the sign-in capture at a console with
`CONSOLE_USERS_FILE`, since an open console has no sign-in page.)

The animated clips of the README's earlier tour showed the classic console,
which is gone; they are not part of this set until a recorder for the
command center exists.

## Diagrams

The architecture diagrams are Mermaid blocks inside
[`../ARCHITECTURE.md`](../ARCHITECTURE.md): GitHub renders them from the
text, so they are edited in place and never drift from a stale image.
