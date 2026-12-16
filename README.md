<div align="center">

<img src="docs/assets/logo.svg" width="104" alt="bluetardigrade logo" />

# bluetardigrade

**A self-hosted SOC for Windows endpoints: detect, investigate and respond from one console.**

Rust ETW sensor · single-binary Go detection engine · live web console.<br/>
Named after the most resilient animal on Earth.

[![CI](https://github.com/Ruby570bocadito/bluetardigrade/actions/workflows/ci.yml/badge.svg)](https://github.com/Ruby570bocadito/bluetardigrade/actions/workflows/ci.yml)
[![Release](https://img.shields.io/badge/release-v1.0.0--rc1-2f74f0)](CHANGELOG.md)
[![License](https://img.shields.io/badge/license-Apache--2.0-2f74f0.svg)](LICENSE)
[![Go](https://img.shields.io/badge/engine-Go%201.26-00ADD8?logo=go&logoColor=white)](go.mod)
[![Rust](https://img.shields.io/badge/sensor-Rust%20%2B%20ETW-DEA584?logo=rust&logoColor=white)](sensor/)
[![Next.js](https://img.shields.io/badge/console-Next.js-000000?logo=nextdotjs&logoColor=white)](web/console/)
[![ATT&CK](https://img.shields.io/badge/rules-125%20·%20MITRE%20ATT%26CK-d03b3b)](rules/)

[**See it**](#see-it-in-action) · [**Quickstart**](#quickstart) · [Features](#what-you-get) · [Console tour](#console-tour) · [**On your phone**](#on-your-phone) · [Notifications](#notifications) · [Security](#security-model) · [Architecture](#architecture) · [Docs](#documentation) · [**Guía en español**](docs/GUIA-INICIO.md)

</div>

<p align="center">
  <img src="docs/assets/showcase/hero.webp" alt="The bluetardigrade command center: Inicio, with Analítica laid over it" width="100%" />
</p>

A sensor on each Windows machine streams process, network, DNS, registry and
file telemetry to a **single static Go engine**. The engine matches it against
readable YAML rules mapped to **MITRE ATT&CK**, correlates kill chains, scores
host risk and freezes a forensic bundle for every alert. Analysts triage,
investigate and respond from a **live web console**, the command center, in
Spanish or English.

> [!NOTE]
> **Pre-1.0 (`v1.0.0-rc1`): built for labs, research and small SOC teams.**
> Product builds contain no demo telemetry generator: an empty or disconnected
> console stays empty. The screenshots below use the repository's
> contract-true fixtures (LAB-* hosts), and the console labels that window as
> demo data.

---

## See it in action

Every image is the console itself, captured by a script you can replay
([`capture_console.mjs`](docs/assets/src/capture_console.mjs)). The interface
shown is the Spanish one; **EN** in the top bar switches it to English.

### 1 · Sign in

<img src="docs/assets/showcase/login.webp" alt="The sign-in page of a console with personal accounts" width="100%" />

Local accounts with roles (viewer, analyst, administrator), **Active Directory
accounts** whose groups grant the role, optional or per-role **two-step
sign-in** (TOTP + recovery codes) and secure sessions. Every attempt lands in
the audit trail.

### 2 · Start from Inicio

<img src="docs/assets/showcase/inicio.webp" alt="Inicio: the world map of destinations, the state of the SOC, the five numbers, the ATT&CK matrix, live alerts and host health" width="100%" />

One line says what needs attention now and why; the five numbers, the
**ATT&CK matrix** (a square opens its alerts), live alerts and the hosts at
risk sit below it, and the section rail counts open alerts, open cases and
silent sensors on every page.

### 3 · Triage the alert queue

<img src="docs/assets/showcase/alertas.webp" alt="The alert queue with an alert open: its detail, ATT&CK, neighbourhood graph and triage" width="100%" />

The queue filters by severity, lifecycle and owner, live or across the
stored history, and saves its searches. Each alert opens its detail, its
**neighbourhood graph**, triage and owner, and the way on to the analyst,
the case, the write-up and the response.

<img src="docs/assets/showcase/seleccion.webp" alt="Several alerts selected with the bulk bar" width="100%" />

Several alerts can be **acknowledged, closed, assigned, suppressed, exported
or added to a case** in one go, with one shared note.

### 4 · Work a case

<img src="docs/assets/showcase/incidentes.webp" alt="A case with its status, severity, owner, alerts and activity" width="100%" />

Cases group alerts across machines, with status, severity, owner, summary,
a graph and the activity of every change and note — exportable as Markdown
or a printable report.

### 5 · Know every host

<img src="docs/assets/showcase/equipos.webp" alt="A host page on its entity graph tab" width="100%" />

The fleet at a glance (online, silent, idle) from sensor heartbeats, guided
**enrollment** of new machines (by code or by hand), and a page per host:
risk, sensor health, the **process tree**, network, baseline, timeline and
the host's **entity graph**.

### 6 · Engineer detections

<img src="docs/assets/showcase/cobertura.webp" alt="ATT&CK coverage of the loaded rules" width="100%" />

Rules, **ATT&CK coverage**, **kill chains** step by step (with a warning when
a step has no loaded rule), suppressions with a reason and an expiry, a
**rule tester** that dry-runs an event against the live rules, threat-intel
indicators and the **validation battery**, run whole, per tactic or on a
selection.

### 7 · Investigate and watch the platform

<img src="docs/assets/showcase/investigar.webp" alt="Investigar: the live event feed with its query bar" width="100%" />

Investigar queries the live telemetry, draws process trees and network
views, runs read-only **SQL** over the evidence store (administrators) and
hands an alert, a selection or a case to the optional **AI analyst**.
Plataforma shows the health of every stage — engine, ingest, queues, store
and external delivery; a metric the engine does not publish shows `—`,
never a fake zero.

### 8 · Read the trends in Analítica

<img src="docs/assets/showcase/analitica.webp" alt="Analítica: the ATT&CK matrix with validation, the last hour by severity, lifecycle per tactic and the busiest rules" width="100%" />

The charts of the SOC — the last hour by severity, lifecycle per tactic,
the triage flow, the busiest rules, risk over time, hosts × tactic and the
week × hour load — each with its table and an export to CSV, SVG or PNG.

### 9 · Respond, on your terms

<img src="docs/assets/showcase/respuesta.webp" alt="Respuesta: what can be acted on and the audit of executed and denied attempts" width="100%" />

Active response is **off until you arm it**, needs per-operator credentials,
refuses protected processes, and every attempt — executed or denied — is
audited. The frozen forensic bundle of an alert exports as JSON or JSONL.

### 10 · Move fast: keyboard and the NOC wall

<img src="docs/assets/showcase/noc.webp" alt="The NOC wall on its investigation graph screen" width="100%" />

`Ctrl+K` reaches any section, host, alert or action, `g` + a letter jumps
between sections (`?` lists them), deep links survive a refresh, and
**`/noc`** turns a wall monitor into a rotating situation board.

### 11 · Get alerts by mail, chat and on your phone

<img src="docs/assets/showcase/avisos.webp" alt="Ajustes, Avisos externos: the notification channels with their counters" width="100%" />

Email, Telegram, Slack and **ntfy** push channels, each with its minimum
severity, edited in **Ajustes → Avisos externos** and applied without
restarting the engine. **Enviar prueba** asks each channel to answer, and
every message links to its alert. [More below](#notifications).

### 12 · On call from your phone

<img src="docs/assets/showcase/movil.webp" alt="The console on three phones: the hosts, the alert queue and Inicio" width="100%" />

The same console fits a phone — the rail becomes a bottom bar — and it
**installs as an app** that opens on Inicio. Same sign-in, same roles, same
audit trail as the desktop. [How to connect it](#on-your-phone).

---

## Why bluetardigrade

<table>
<tr>
<td width="50%" valign="top">

**🧱 One binary, no runtime dependencies**<br/>
The engine is a static Go executable: ingest, detection, correlation, API,
SQLite history and delivery in one process.

</td>
<td width="50%" valign="top">

**📖 Detections you can read**<br/>
Every rule is YAML mapped to MITRE ATT&CK, hot-reloaded and testable from the
console. Sigma rules can be imported. Nothing is a black box.

</td>
</tr>
<tr>
<td width="50%" valign="top">

**🧾 From alert to evidence**<br/>
Every alert freezes a forensic bundle: the triggering event plus a
five-minute timeline of the host, with its process tree.

</td>
<td width="50%" valign="top">

**🔒 Safe by default**<br/>
Loopback-only listeners, authenticated ingest, append-only evidence, audited
access and active response that stays off until you arm it.

</td>
</tr>
</table>

## What you get

<table>
<tr>
<td width="50%" valign="top">

### 🎯 Detect
- **125 YAML rules** across 13 of the 14 ATT&CK tactics: initial access,
  LOLBAS, privilege escalation, credential access, lateral movement,
  collection, exfiltration, ransomware, hack tools, phishing and Active
  Directory attacks (DCSync, Kerberoasting, privileged groups).
- **13 kill-chain correlations**: 11 within a host, 2 that follow one account
  across machines.
- **YARA** in the sensor: written files, on demand and **process memory**,
  with a rule pack the engine distributes.
- Offline **threat-intel lists**, per-host **process baseline**, **C2
  beaconing**, volumetric **thresholds** and decaying **risk scores**.
- **Sigma import** and 17 rule operators.

</td>
<td width="50%" valign="top">

### 🔎 Investigate
- The **command center**: 12 sections, **Analítica** among them, plus the
  **NOC wall**, command palette, keyboard chords, deep links and **ES/EN**.
- **Forensic bundles** with JSON/JSONL export.
- Paged **history** backed by SQLite, plus a read-only **SQL view** for
  administrators.
- Alert lifecycle, **assignment**, notes and saved searches.
- **Incidents** with graph, timeline and Markdown or printable reports.
- **Active Directory** directory and posture, read-only.
- Works on a **phone** and installs as an app.
- Optional **AI analyst** with your own model.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### ⚡ Respond
- Opt-in **`kill_process`**, armed per engine.
- Per-operator credentials: every action has an owner.
- Every request, executed or denied, in a forensic **audit log**.
- **Host groups** limit what each account sees and touches.

</td>
<td width="50%" valign="top">

### 🔌 Integrate
- **Webhooks**, **Elasticsearch**, **Splunk HEC**, **Slack**, **Telegram**,
  **email** and **ntfy** phone push, the channels edited from the console.
- **REST + SSE** API with an OpenAPI contract checked in CI; **Prometheus**
  metrics.
- Imports **Suricata, Zeek, osquery, Cowrie**, Windows firewall logs,
  offline **EML** mail and DC Security logs over **WEF**.

</td>
</tr>
</table>

## Quickstart

> [!IMPORTANT]
> Use a **normal PowerShell** to install and run, and an **Administrator
> PowerShell** only when a step says so (kernel ETW tracing needs elevation).

**1. Install** (user-level, no admin):

```powershell
irm https://raw.githubusercontent.com/Ruby570bocadito/bluetardigrade/main/install.ps1 | iex
```

To build the Rust ETW sensor too, pass `-WithSensor`:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Ruby570bocadito/bluetardigrade/main/install.ps1))) -WithSensor
```

**2. Open a new terminal** so the `PATH` change applies, and check it:

```powershell
sf-engine version
```

**3. Install a sensor once**: the Rust ETW sensor with `sf-etw -Install` (one
UAC prompt), or Sysmon with `sf-sensor -SetupSysmon`.

**4. Start everything.** The browser opens at <http://localhost:3000> (when
another program holds that port, the console moves to the next free one and
remembers it):

```powershell
sf-start      # engine, console, AI hub and the sensor service
sf-status     # what is running
sf-stop       # stops it all (-KeepSensor keeps the sensor capturing)
```

**5. Verify the pipeline and fire a harmless detection** (the download target
is a closed local port, so nothing is fetched):

```powershell
sf-engine doctor
certutil -urlcache -f http://127.0.0.1:9/prueba.txt "$env:TEMP\prueba.txt"
```

The console raises **"Descarga con certutil o bitsadmin"** (MITRE T1105)
within seconds.

<details>
<summary><b>All commands</b></summary>

| Command | What it does |
|---|---|
| `sf-start` | Starts everything: engine, console and the ETW sensor service |
| `sf-stop` | Stops everything (`-KeepSensor` keeps the sensor capturing) |
| `sf-status` | Shows what is running |
| `sf-engine` | The detection engine (`doctor`, `version`, `report`, `sigma`…) |
| `sf-console` | Engine + console without the sensor; manages console accounts (`-Restart` applies a new one) |
| `sf-etw` | Installs and manages the ETW sensor service |
| `sf-sensor` | Sysmon sensor |
| `sf-collector` | Log and mail importer |
| `sf-update` | Updates the install |
| `sf-uninstall` | Removes it |

</details>

<details>
<summary><b>Pin a release, installer switches, Windows Server</b></summary>

The one-liner and `sf-update` track `main`. From the next release on, each
release attaches its own `install.ps1` with its tag, its commit and the
SHA-256 of its source archive stamped in: it installs exactly that release,
refuses a git checkout on any other commit and an archive with any other
checksum.

```powershell
irm https://github.com/Ruby570bocadito/bluetardigrade/releases/latest/download/install.ps1 | iex
# or one release in particular
$tag = 'vX.Y.Z'   # a published release you reviewed
irm "https://github.com/Ruby570bocadito/bluetardigrade/releases/download/$tag/install.ps1" | iex
```

Releases published before that (such as `v1.0.0-rc1`) carry no installer of
their own: pin them with the tag in both the URL and `-Branch`:

```powershell
$tag = 'v1.0.0-rc1'   # a published release tag you reviewed
& ([scriptblock]::Create((irm "https://raw.githubusercontent.com/Ruby570bocadito/bluetardigrade/$tag/install.ps1"))) -Branch $tag
```

| Switch | What it does |
|---|---|
| `-WithSensor` | Also builds the Rust ETW sensor |
| `-AutoStart` | Starts the engine at logon |
| `-Firewall` | Opens TCP 7777 to remote sensors, generating an ingest token when none is set |
| `-IngestToken <t>` | Sets the ingest authentication token; prefer `$env:SF_INGEST_TOKEN`, since a typed value stays in the PowerShell history |
| `-Server` | Installs boot tasks under ProgramData (admin) |

- The installer verifies every toolchain download by SHA-256.
- **Release provenance:** binaries carry a Sigstore build attestation
  (`gh attestation verify <file> --repo Ruby570bocadito/bluetardigrade`).
- **Windows Server** without an interactive session:
  [server deployment](docs/WINDOWS-SERVER.md).
- **Smart App Control blocks a binary:**
  [application-control diagnosis](docs/SMART-APP-CONTROL.md).

</details>

<details>
<summary><b>Linux, macOS or Docker (engine + collectors)</b></summary>

The source path needs **Go 1.26.12 or newer** (<https://go.dev/dl/>) and
**make**; Docker needs neither.

```bash
git clone https://github.com/Ruby570bocadito/bluetardigrade.git
cd bluetardigrade
make build
./bin/engine run -i                       # interactive terminal workspace
./bin/collector -source suricata -observer IDS-01 -file /path/to/eve.json
```

```bash
docker build -t bluetardigrade .
docker run --rm -p 127.0.0.1:7777:7777 -p 127.0.0.1:7778:7778 \
  -e SF_API_TOKEN -e SF_INGEST_TOKEN bluetardigrade
```

| Component | Default endpoint |
|---|---|
| Sensor ingest | `127.0.0.1:7777`: NDJSON over TCP, optional TLS + AUTH |
| Engine API | `http://127.0.0.1:7778`: REST, SSE and Prometheus |
| Web console | `http://localhost:3000` |
| AI analyst hub (optional) | `http://127.0.0.1:3003` |

</details>

## Telemetry sources

| Source | What it collects | Notes |
|---|---|---|
| **Rust ETW sensor** (`sensor/`) | Process creation (command line, parent, owner SID, image path and SHA-256), TCP connections with the resolved domain, DNS queries, registry writes the detections read (Run, IFEO, Defender, LSA, services…), YARA matches on files and process memory | Bounded queue plus an on-disk spool: an engine restart loses no events. Runs as a Windows service |
| **Sysmon** (`sf-sensor`) | Process, network, registry, file and image-load events | Ships a tuned config; `sf-sensor -SetupSysmon` installs it |
| **Collector** (`sf-collector`) | Suricata EVE, Zeek conn, osquery differential, Cowrie, Windows firewall logs, EML mail | Offline import; never runs provider commands or visits mail URLs |
| **Windows Event Forwarding** | Security and System logs of domain controllers and servers | Nothing installed on the DCs: [subscription guide](docs/AD-WEF-SUSCRIPCION.md) |

## Console tour

A Next.js console, the command center. Everything reaches the engine
through its same-origin proxy, so the API token never reaches the browser.

<table>
<tr>
<td width="50%"><img src="docs/assets/showcase/alertas.webp" alt="The alert queue with an alert open" /></td>
<td width="50%"><img src="docs/assets/showcase/seleccion.webp" alt="Several alerts selected with the bulk bar" /></td>
</tr>
<tr>
<td><b>Alertas</b> · live queue or stored history; detail with graph, triage, owner and the way to the case, analyst and response</td>
<td><b>Bulk actions</b> · triage, assign, suppress, export or open a case for a whole selection</td>
</tr>
<tr>
<td><img src="docs/assets/showcase/incidentes.webp" alt="A case with alerts and activity" /></td>
<td><img src="docs/assets/showcase/equipos.webp" alt="A host page on its entity graph tab" /></td>
</tr>
<tr>
<td><b>Incidentes</b> · cases with owner, affected hosts, graph and activity</td>
<td><b>Equipos</b> · fleet status, enrollment and a page per host</td>
</tr>
<tr>
<td><img src="docs/assets/showcase/deteccion.webp" alt="The rule catalogue" /></td>
<td><img src="docs/assets/showcase/cadenas.webp" alt="Kill chains step by step" /></td>
</tr>
<tr>
<td><b>Detección</b> · the loaded rules, coverage, chains, tester, suppressions and validation</td>
<td><b>Cadenas</b> · kill chains step by step, with their last completion</td>
</tr>
<tr>
<td><img src="docs/assets/showcase/investigar.webp" alt="Investigar: the live feed" /></td>
<td><img src="docs/assets/showcase/plataforma.webp" alt="Plataforma: runtime counters per stage" /></td>
</tr>
<tr>
<td><b>Investigar</b> · feed, process trees, network, SQL and the AI analyst</td>
<td><b>Plataforma</b> · runtime counters of every stage of the pipeline</td>
</tr>
<tr>
<td><img src="docs/assets/showcase/respuesta.webp" alt="Respuesta" /></td>
<td><img src="docs/assets/showcase/analitica.webp" alt="Analítica" /></td>
</tr>
<tr>
<td><b>Respuesta</b> · arming state, decisions, denial codes and forensic evidence</td>
<td><b>Analítica</b> · the SOC's charts, each with its table and export</td>
</tr>
</table>

<details>
<summary><b>Every section</b></summary>

| Section | What the analyst does there |
|---|---|
| **Inicio** | The state of the SOC in one line, the five numbers, ATT&CK matrix, live alerts, host health, sensors, event log and telemetry |
| **Alertas** | Live queue or stored history; saved searches; bulk triage, assignment, cases, suppressions and exports; per-alert detail and graph |
| **Incidentes** | Cases that group alerts: status, severity, owner, hosts, graph and activity |
| **Investigar** | The live feed with queries, process trees, network views, read-only SQL (administrators, audited) and the optional AI analyst |
| **Equipos** | Fleet status from heartbeats, risk map, silent hosts, groups, relations, enrollment and a page per host |
| **Directorio** | Read-only Active Directory snapshot and domain posture: findings, objects and sensor coverage |
| **Detección** | Rules, ATT&CK coverage, kill chains, tester, noise, suppressions, validation battery, indicators and rule drafts |
| **Respuesta** | What can be acted on, the response audit, denials, containment plans and forensic evidence |
| **Informes** | The engine's report catalogue, the analyst write-up and the library, with downloads and a printable view |
| **Analítica** | The SOC's charts, each with its table and its CSV/SVG/PNG export |
| **Plataforma** | Engine health: runtime counters per stage |
| **Ajustes** | Accounts, my account, notification channels, the AD connector, host groups, ingest, integrations, the console audit and first run |
| **NOC** (`/noc`) | A read-only rotation for a wall monitor: situation, investigation graph, coverage and hosts |

The classic console's old links (`/?view=…`, `/v2/…`, `/movil`, `/clasica`)
redirect to the same place in the command center.

</details>

There is also a keyboard-driven **terminal workspace**: `engine run -i` (see
the [operations guide](docs/OPERATIONS.md)). To run the console from source:
[web/console/README.md](web/console/README.md).

## Notifications

<p align="center">
  <img src="docs/assets/showcase/avisos.webp" alt="Ajustes, Avisos externos: an ntfy, an email and a Telegram channel with their counters" width="100%" />
</p>

Every alert that passes a channel's minimum severity reaches that channel,
without ever slowing detection down (one bounded queue per channel, three
attempts, every outcome counted on `/api/stats` and `/metrics`).

| Channel | What arrives | You need |
|---|---|---|
| **ntfy** | A push on the phone: `[CRITICAL] rule @ host` as the title, the severity as the priority (critical rings through *do not disturb*), a tap opens the alert | The ntfy app and a topic on [ntfy.sh](https://ntfy.sh) or on your own server |
| **Email** | The alert line, its link and the full alert as JSON (the mailbox doubles as a record) | An SMTP relay (StartTLS by default) |
| **Telegram** | The alert line and its link | A bot from BotFather and the chat id |
| **Slack** | The alert line and its link | An incoming webhook |

**From the console** (administrators, engine started with `-api-write` —
`sf-start` does both): **Ajustes → Avisos externos**, add a channel, choose
its minimum severity, fill in the console address so every message links to
its alert, **Guardar avisos**, then **Enviar prueba**. Secrets are
write-only: the console shows «guardado» and never reads them back.

**Phone push in three steps:**

1. Install **ntfy** on the phone (Android or iPhone) and subscribe to a
   hard-to-guess topic, e.g. `soc-acme-7f3k`.
2. In **Ajustes → Avisos externos**, add an **ntfy** channel with the
   server (`https://ntfy.sh`, or yours) and that topic, minimum severity
   **Alta**.
3. **Enviar prueba**: the phone rings. From now on, so does every high or
   critical alert.

**Or as a file** — `tools\config\notify.yaml`, the same one the console
writes ([full example](notify.example.yaml)):

```yaml
console_url: https://soc.acme.local          # every message links to its alert
channels:
  - type: ntfy
    name: guardia-movil
    min_severity: high
    url: https://ntfy.acme.local             # or https://ntfy.sh
    topic: soc-acme-7f3k
    token_env: SF_NTFY_TOKEN                 # only if the server has access control
  - type: email
    name: soc-correo
    min_severity: medium
    server: smtp.acme.local:587
    from: bluetardigrade@acme.local
    to: [soc@acme.local]
    username_env: SF_SMTP_USER
    password_env: SF_SMTP_PASSWORD
  - type: telegram
    name: guardia-telegram
    min_severity: critical
    token_env: SF_TELEGRAM_TOKEN
    chat_id: "-1001234567890"
```

Details: [External notifications](docs/OPERATIONS.md#external-notifications-slack-telegram-email-ntfy).

## On your phone

<p align="center">
  <img src="docs/assets/showcase/movil.webp" alt="The console on three phones: the hosts, the alert queue and Inicio" width="100%" />
</p>

The command center fits a phone: the section rail becomes a bottom bar, the
alert queue turns into cards you can swipe to acknowledge or close, and the
console **installs as an app** (home-screen icon, full screen) that opens on
Inicio. A viewer sees the cards without the actions; every decision is signed
with the session's account, exactly as on the desktop.

### Connecting a phone

A phone reaches the console over the network, and browsers only install apps
from **HTTPS**. Publish it **inside the company network or its VPN — never to
the internet**:

1. **Accounts with two-step sign-in** for everyone who will use a phone:

   ```powershell
   sf-console -AddUser ana -Role analyst
   sf-console -RequireMfa admin,analyst
   ```

2. **Let the console answer to the name the phones use, and only from the
   VPN.** Add it to the console's allowed hosts and open the port in the
   server firewall to the VPN range only (no port forwarding on the router):

   ```powershell
   # then sf-stop and sf-start from a new terminal
   [Environment]::SetEnvironmentVariable('CONSOLE_ALLOWED_HOSTS', 'soc.acme.local', 'User')
   New-NetFirewallRule -DisplayName 'bluetardigrade console (VPN)' -Direction Inbound `
     -Protocol TCP -LocalPort 443 -RemoteAddress 10.8.0.0/16 -Action Allow
   ```

3. **Put HTTPS in front** with a certificate the phones trust (your company
   CA). For example with [Caddy](https://caddyserver.com) on the same server:

   ```caddyfile
   soc.acme.local {
       tls C:/certs/soc.acme.local.crt C:/certs/soc.acme.local.key
       reverse_proxy 127.0.0.1:3000
   }
   ```

   Caddy sends `X-Forwarded-Proto: https`, so the console marks its session
   cookie `Secure` and sends HSTS. IIS with URL Rewrite or nginx work the same
   way.

4. **On the phone** (connected to the VPN), open `https://soc.acme.local/`
   and sign in. Then:
   - **Android (Chrome):** menu ⋮ → **Instalar aplicación**.
   - **iPhone (Safari):** Share → **Añadir a pantalla de inicio**.

Sessions on the phone follow the desktop rules: they expire when idle and
after 12 hours, end on sign-out, and end on the server when the account
changes. Pairing a phone by QR code with per-device sessions is on the
roadmap. Details: [The console on a phone](docs/OPERATIONS.md#the-console-on-a-phone).

## Security model

| Layer | Control |
|---|---|
| Ingest | Shared token or **per-sensor identities** bound to their hosts; events for other hosts are refused and counted |
| Transport | Native TLS on both listeners; the sensor trusts only the CA you give it |
| API | Bearer token; listens on loopback by default |
| Console | Sign-in page and expiring sessions; **per-analyst accounts** (viewer / analyst / admin) or **Active Directory accounts** by group; optional or per-role **TOTP**; **host groups** that limit what an account sees; every write and sign-in audited |
| AI hub | `HUB_ACCESS_TOKEN` per socket, Origin allowlist and shared rate limits |
| Response | `kill_process` needs an arm flag, a response token and **per-operator credentials**; protected processes are refused; every attempt audited |
| Evidence | Stored events are **append-only**: a second copy of an event id cannot rewrite the first |
| Privacy | Reads of a user's directory record are audited; personal audit tables expire with the store retention |
| Supply chain | SHA-pinned GitHub Actions, minimal permissions, Sigstore release attestations |

Report vulnerabilities privately: [SECURITY.md](SECURITY.md).

## Architecture

```mermaid
flowchart LR
    subgraph Endpoints
      E["Rust ETW sensor<br/>(+ YARA)"]
      S["Sysmon"]
    end
    W["DCs and servers<br/>(WEF)"] --> I
    L["Suricata · Zeek · osquery<br/>Cowrie · firewall · EML"] --> C["Collector"]
    E -->|NDJSON / TLS| I
    S -->|NDJSON / TLS| I
    C --> I
    subgraph Engine["Go engine (single binary)"]
      I["Ingest + auth"] --> D["Rules · kill chains<br/>beaconing · thresholds"]
      D --> A["Alerts · risk · lifecycle<br/>forensic bundles"]
    end
    A --> API["REST · SSE · Prometheus"]
    A --> DB[("SQLite history")]
    A --> OUT["Webhook · Elastic · Splunk<br/>Slack · Telegram · email"]
    API --> UI["SOC console"]
    API --> T["Terminal workspace"]
```

`pkg/model` defines the event contract every sensor emits. Package
responsibilities and data flow: [ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Performance**, from loopback lab measurements (not deployment guarantees):

| Measurement | Before | Now |
|---|---|---|
| Throughput with `-store` (SQLite on), using batched transactions | ~8.3k events/s | **~23.6k events/s** |
| Rule field resolution | 8.0 µs per event | **1.7 µs per event** |

Ingest→alert p99 latency was about 0.4 ms. Reproduce it with
`scripts/dev-tests/bench`, following the
[method](docs/OPERATIONS.md#measured-performance).

<details>
<summary><b>Repository layout</b></summary>

```text
cmd/engine/          Go engine, interactive CLI, doctor, reports
cmd/collector/       observed-log and offline mail importer
internal/            detection, correlation, store, API, delivery, response
pkg/model/           event wire contract
sensor/              Rust Windows ETW sensor (+ YARA)
rules/  sequences/   YAML detection content and kill chains
web/console/         Next.js SOC console
web/console-service/ Bun + socket.io AI analyst hub
website/             project landing page
scripts/             Windows tooling, dev tests and verification harnesses
tools/               browser-test tooling for the console
changelog.d/         one changelog fragment per change, consolidated on release
docs/                guides, architecture, API reference and README media
```

</details>

## Documentation

| Document | Use it for |
|---|---|
| [Guía de inicio](docs/GUIA-INICIO.md) | First run, operation and troubleshooting (Spanish) |
| [Operations](docs/OPERATIONS.md) | Flags, environment, API, storage, integrations, accounts, response, CLI |
| [Architecture](docs/ARCHITECTURE.md) | System design, event contract, feature inventory |
| [Remote fleet](docs/FLOTA-REMOTA.md) | Enrolling remote machines: identities, TLS, firewall, silent-sensor alerts (Spanish) |
| [AD over WEF](docs/AD-WEF-SUSCRIPCION.md) | Forwarding DC and server logs without installing anything on them (Spanish) |
| [Deployment doctor](docs/DOCTOR.md) | Diagnosing rules, tokens, TLS, SQLite, sensors and console |
| [False-positive control](docs/false-positive-control.md) | Dedup, suppressions and noise tuning |
| [File detections and evidence](docs/DETECCION-Y-EVIDENCIA.md) | Artifact alarms and forensic evidence |
| [SOC integrations and reports](docs/SOC-INTEGRACIONES-E-INFORMES.md) | Collector formats, investigation workflow, reports |
| [Email phishing](docs/PHISHING.md) | Explainable indicators in imported EML |
| [Windows Server](docs/WINDOWS-SERVER.md) | Boot tasks and persisted credentials |
| [Startup fixes](docs/STARTUP-FIXES.md) | Windows startup: hub origin, console CSP, inherited credentials |
| [Smart App Control](docs/SMART-APP-CONTROL.md) | Execution blocks and signing |
| [Threat model](docs/MODELO-DE-AMENAZAS.md) | What the platform defends against, and how (Spanish) |
| [Pending tests](docs/PRUEBAS-PENDIENTES.md) | What still needs a real Windows host (Spanish) |
| [OpenAPI](docs/api/openapi.yaml) | API integration |
| [Roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md) | What's next, and what shipped |

## Development

```bash
make test        # Go tests
make ci          # everything CI runs (prerequisites in the Makefile)

cd web/console && bun test && bun run typecheck && bun run build
make console-browser   # Chromium checks of the built console, desktop + mobile
make console-a11y      # axe (WCAG 2.1 AA) over every section and tab
```

CI runs Go formatting, vet, staticcheck and race tests; console and hub tests,
type checks and a production build; DOM, Chromium, accessibility, CSP and
motion checks of the console; the OpenAPI drift guard; Rust checks on Linux and
Windows; and a native Windows response smoke test — on SHA-pinned actions with
minimal permissions. Releases are gated on SemVer and the changelog.

<details>
<summary><b>Regenerating the README media</b></summary>

Screenshots and framed images are scripted from the console build and the
repository's fixtures (details in [docs/assets/README.md](docs/assets/README.md)):

```bash
CONSOLE_CAPTURE_FIXTURES=1 node docs/assets/src/capture_console.mjs   # console-*.png
node docs/assets/src/frame_shots.mjs                                  # showcase/*.webp
```

</details>

## Roadmap

- **Before 1.0:** a 24–48 h soak test with the sensor as a service, laptop
  suspend, long engine outages and a week of CPU and memory on real Windows
  hosts ([checklist](docs/PRUEBAS-PENDIENTES.md)).
- **Next:**
  - extended response, opt-in at install: isolate a host, quarantine a file,
    signed and audited orders to the sensor, one- or two-person approval;
  - pairing a phone by QR code, with per-device sessions revocable from the
    console;
  - a reviewed SigmaHQ pack, a rule editor and YARA management in the console;
  - continuous anti-phishing (IMAP mailbox, SPF/DKIM/DMARC, look-alike domains,
    QR codes).
- **Later:** `lite` and `full` editions, a signed plugin catalogue, explainable
  ML triage, and many engines under one master for large fleets.

The full plan is in [docs/ROADMAP.md](docs/ROADMAP.md) and [TODO.md](TODO.md).

## Contributing

Open an issue, or a focused PR that states the problem, the resulting behavior
and how you verified it. Detection changes should include the modeled TTP, lab
events that trigger it and the observed false-positive profile.

> The project was renamed from `security-framework`. GitHub redirects the old
> URLs, and the Windows shims keep their `sf-*` names so existing installs
> keep updating.

## License

[Apache License 2.0](LICENSE)
