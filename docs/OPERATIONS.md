# Operations guide

Everything needed to install, configure and operate the framework: the one-command Windows install, Docker and source builds, the full configuration surface, the HTTP API and Prometheus metrics, storage, ingest authentication, alert delivery (webhook, SIEM sinks, chat/mail), alert-noise control, triage, the detection content and the CLI reference. The project overview lives in the [README](README.md); the architecture deep-dive in [ARCHITECTURE.md](ARCHITECTURE.md).

## Contents

**[Part 1: Installation and builds](#part-1-installation-and-builds)**

- [One-command install (Windows)](#one-command-install-windows)
- [Real telemetry with Sysmon (recommended)](#real-telemetry-with-sysmon-recommended)
- [Docker](#docker)
- [Build from source](#build-from-source)
- [Building the real sensor (Windows)](#building-the-real-sensor-windows)

**[Part 2: Configuration, API and storage](#part-2-configuration-api-and-storage)**

- [Configuration reference](#configuration-reference)
- [Local HTTP API](#local-http-api)
- [Prometheus metrics](#prometheus-metrics)
- [Per-team memory quotas (noisy-host protection)](#per-team-memory-quotas-noisy-host-protection)
- [Persistent storage (SQLite, opt-in)](#persistent-storage-sqlite-opt-in)

**[Part 3: Ingest security and fleet](#part-3-ingest-security-and-fleet)**

- [Ingest authentication (shared token)](#ingest-authentication-shared-token)
- [Machine inventory and sensor heartbeats](#machine-inventory-and-sensor-heartbeats)
- [Per-sensor ingest identities](#per-sensor-ingest-identities)
- [Sensor enrollment (tokens and approval)](#sensor-enrollment-tokens-and-approval)
- [Ingest TLS (encryption in transit)](#ingest-tls-encryption-in-transit)

**[Part 4: Alert delivery](#part-4-alert-delivery)**

- [Alert webhook (SIEM/SOAR connector)](#alert-webhook-siemsoar-connector)
- [SIEM sinks (Elasticsearch / Splunk)](#siem-sinks-elasticsearch--splunk)
- [External notifications (Slack, Telegram, email, ntfy)](#external-notifications-slack-telegram-email-ntfy)

**[Part 5: Noise control, triage and reports](#part-5-noise-control-triage-and-reports)**

- [Alert suppressions (operator allowlist)](#alert-suppressions-operator-allowlist)
- [Alert triage (lifecycle)](#alert-triage-lifecycle)
- [Incidents (cases)](#incidents-cases)
- [SOC reports and noise (REP-1)](#soc-reports-and-noise-rep-1)
- [SLA targets and compliance](#sla-targets-and-compliance)
- [Scheduled reports (REP-2)](#scheduled-reports-rep-2)
- [Console accounts, roles and audit](#console-accounts-roles-and-audit)
- [Host groups](#host-groups)

**[Part 6: Detection content](#part-6-detection-content)**

- [Rule tester](#rule-tester)
- [Detection validation (synthetic scenarios)](#detection-validation-synthetic-scenarios)
- [Active Directory connector (read-only)](#active-directory-connector-read-only)
- [Reputation lookups (opt-in)](#reputation-lookups-opt-in)
- [Offline threat intelligence](#offline-threat-intelligence)
- [Per-host process baseline](#per-host-process-baseline)
- [Known software (§2.2, `-known-software`)](#known-software-22--known-software)
- [Host risk scoring (hot hosts)](#host-risk-scoring-hot-hosts)
- [Beaconing detection (C2 call-home)](#beaconing-detection-c2-call-home)
- [Active response (kill_process, opt-in)](#active-response-kill_process-opt-in)
- [Detection rules](#detection-rules)

**[Part 7: CLI reference](#part-7-cli-reference)**

- [Engine CLI reference](#engine-cli-reference)

**[Part 8: Development, CI and performance](#part-8-development-ci-and-performance)**

- [Development & CI](#development--ci)
- [Measured performance](#measured-performance)
- [SOC imports and analyst reports](#soc-imports-and-analyst-reports)

---

## Part 1: Installation and builds

### One-command install (Windows)

Installer fixes, update preservation, recovery and current SOC limitations: [INSTALACION-Y-ESTADO-SOC.md](INSTALACION-Y-ESTADO-SOC.md).

Diagnose an existing deployment with `sf-engine doctor`: [checks, JSON,
credentials and TLS](DOCTOR.md). Server deployments and application-control
requirements are described in [Windows Server](WINDOWS-SERVER.md) and
[Smart App Control](SMART-APP-CONTROL.md).

From any PowerShell window, no admin account and no prior download required:

```powershell
irm https://raw.githubusercontent.com/Ruby570bocadito/bluetardigrade/main/install.ps1 | iex
```

That copy follows `main`. From the next release on, each release also
attaches a pinned `install.ps1` (`releases/latest/download/install.ps1`, or
`releases/download/<tag>/install.ps1`): the release workflow stamps the tag,
the commit and the SHA-256 of the release's source archive into it, and it
refuses a git checkout on another commit or an archive with another checksum.

The installer downloads the repository, provisions portable Go, Node and Bun under your user profile, builds the engine and the web console, and puts its commands on your PATH (the everyday ones below):

| Command         | What it does                                   |
|-----------------|------------------------------------------------|
| `sf-start`      | starts engine, console, hub and the ETW sensor service; `sf-stop` stops them (sensor first, so it delivers its queue), `sf-stop -KeepSensor` keeps it capturing, `sf-status` shows the state |
| `sf-engine`     | detection engine, prints alerts live           |
| `sf-sensor`     | streams REAL host telemetry through the engine via Sysmon (`-SetupSysmon` installs it in one command) |
| `sf-collector`  | imports observed IDS/NDR/osquery/honeypot/firewall logs and offline EML |
| `sf-console`    | starts engine, hub and web console (no sensor) and opens the browser; a port another program holds moves the console to the next free one, remembered for `sf-start` and `sf-status` (`-ConsolePort` picks it), and `-Restart` restarts the console so a new account applies |
| `sf-update`     | updates the code and rebuilds                  |
| `sf-uninstall`  | removes everything                             |

### Real telemetry with Sysmon (recommended)


Product installs contain no demo generator. Set up Sysmon to observe actual host activity; its installation asks for elevation:

```powershell
sf-sensor -SetupSysmon
```

That installs Sysmon via winget (or finds an existing copy) and applies the bundled `sysmon-config.xml`. Manual equivalent, in an admin terminal:

```powershell
winget install Sysinternals.Sysmon
sysmon -accepteula -i "$env:LOCALAPPDATA\bluetardigrade\scripts\sysmon-config.xml"
```

The shipped `sysmon-config.xml` is tuned to the detection pack and filters classic noise sources (ShimCache, UserAssist, MUICache, CDN DNS...). Then run `sf-sensor` (normal user; elevation or membership in the local `Event Log Readers` group is only needed to read the Sysmon log) and open `sf-console`: the alerts you see now correspond to real host activity - process creation, network and DNS, registry writes, file drops, and LSASS access (credential-dump detection).

Optional switches (parameterized form):

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Ruby570bocadito/bluetardigrade/main/install.ps1))) -WithSensor -AutoStart -Firewall
```

`-WithSensor` also builds the Rust ETW sensor (needs Rust + MSVC Build Tools), `-AutoStart` registers engine and console as logon entries (HKCU Run, no admin required), `-Firewall` opens inbound TCP 7777 for remote sensors (domain and private network profiles only) and asks for elevation via UAC when needed; it only matters when the engine listens beyond loopback, which the launcher does on its own with ingest identities or an ingest certificate. To start it by hand with the shared token, hand it the token first, since the engine refuses to listen beyond loopback without authentication: `$env:SF_INGEST_TOKEN = Get-Content <InstallDir>\tools\config\ingest.token`, then `sf-engine -addr 0.0.0.0:7777`. `-WebhookUrl http://siem.internal:8080/ingest` persists the alert webhook so the engine autostart POSTs every alert there as JSON (re-run with `-WebhookUrl ''` to clear it). Install location defaults to `%LOCALAPPDATA%\bluetardigrade` and can be changed with `-InstallDir <path>`.

To uninstall:

```powershell
sf-uninstall
```

or, from a machine where it is not installed (or the PATH is gone):

```powershell
irm https://raw.githubusercontent.com/Ruby570bocadito/bluetardigrade/main/uninstall.ps1 | iex
```

The uninstaller stops the processes, removes the logon entries (HKCU Run and any legacy scheduled tasks), the firewall rule, the PATH entry and the whole install folder, including the portable toolchains it created. Toolchains you had before are left alone.

### Docker


```bash
make docker-build
docker build -t bluetardigrade-engine . && docker run --rm -p 127.0.0.1:7777:7777 -p 127.0.0.1:7778:7778 \
  -e SF_API_TOKEN -e SF_INGEST_TOKEN bluetardigrade-engine
```

The image is built from the repo `Dockerfile` (Go builder pinned in the Dockerfile, alpine
runtime, non-root user) and exposes TCP 7777 (NDJSON ingest) and 7778
(HTTP API, bound to `0.0.0.0` inside the container so a console on the
host can reach it). Connect actual sensors or import provider logs using
`collector`; see [SOC integrations](SOC-INTEGRACIONES-E-INFORMES.md).

Inside the container both listeners bind every interface, so the engine
refuses to start without `SF_INGEST_TOKEN` and `SF_API_TOKEN` in the
environment (export them before `docker run`; `-e NAME` passes them
through without putting them on the command line). Publish the ports
deliberately: see [Ingest authentication](#ingest-authentication-shared-token).

### Build from source


```bash
make build          # produces bin/engine and bin/collector
./bin/engine run -i # interactive engine
./bin/collector -source suricata -observer IDS-01 -file /path/to/eve.json
```

Other Makefile targets: `make test` (Go unit tests), `make vet`,
`make fmt`, `make build-sensor` / `make build-sensor-windows` (Rust
sensor), `make docker-build`, `make console-install`,
`make console-service` and `make console`.

### Building the real sensor (Windows)


Requirements: Rust stable with the `x86_64-pc-windows-msvc` target. Use **1.85 or newer**: the committed `Cargo.lock` resolves `time-core 0.1.9`, which needs the edition-2024 Cargo feature — older toolchains fail to parse that dependency's manifest even though this crate itself is edition 2021.

```bash
make build-sensor-windows
./sensor/target/x86_64-pc-windows-msvc/release/security-sensor.exe --addr 127.0.0.1:7777
```

The sensor has no simulated mode: it runs only where real telemetry exists (Windows ETW) and refuses to start anywhere else.

**As a Windows service (recommended).** Kernel ETW needs administrator rights, but only once:

```powershell
sf-etw -Install        # one UAC prompt; then it starts with Windows
sf-etw                 # status: service state and what the engine sees
sf-etw -Stop | -Start | -Restart
sf-etw -Uninstall      # -Purge also removes its data
```

- The service is `bluetardigrade-sensor`. It runs as SYSTEM, starts automatically, and Windows restarts it if it fails (after 5 s, 10 s, then every minute).
- `-Install` copies the binary to `Program Files\bluetardigrade\sensor`: a SYSTEM service must not run a file the user can replace, and the per-user install under `%LOCALAPPDATA%` is user-writable.
- Its data lives in `ProgramData\bluetardigrade-sensor` (`ProgramData\bluetardigrade\sensor` before; the next `sf-etw -Install` moves it), created restricted to SYSTEM and Administrators and refused if it already exists with another owner or with an entry for another account: the spool, the log (`sensor.log`, rotated past 8 MiB) and the ingest token, read with `--token-file` so it never shows in the service's command line.
- `-Install` again updates the binary and the settings. `-Addr`, `-Token` and `-TlsCa` point it at a remote engine.
- A sensor started by hand refuses to run while the service is up, because both would use the same ETW sessions.
- The heartbeat reports `run_mode` (`service` or `console`), and **Equipos** shows it on the host page.
- `sf-update` rebuilds `bin\security-sensor.exe`; when the service exists it says so, and `sf-etw -Install` puts the new build in place.
- The uninstaller refuses to run while the service is installed, so it is never left pointing at a deleted file. Remove it first with `sf-etw -Uninstall`.

The binary itself takes `--service` (only for the service manager), `--log <file>` and `--token-file <file>`.

What it captures, in two real-time ETW sessions:

| Event | Source | Notes |
|---|---|---|
| `process.create` | kernel process provider | Full command line, parent PID, the new process owner's SID, the full image path (queried from the live process, not argv[0]; for a process that exits before it can be queried, from Microsoft-Windows-Kernel-Process event 1, mapped from the NT device path to the drive letter) and its SHA-256. The name comes from the image path (the kernel's own is cut at 14 characters); the path is kept only when it matches the kernel's name, so a PID reused by another process is never mislabeled |
| `network.connect` | Microsoft-Windows-Kernel-Network, events 12/28 | TCP connection attempts (IPv4 and IPv6) with the process name. Loopback destinations are skipped. When the address came from a recent DNS answer, `network.domain` names it |
| `network.connect` (`protocol: dns`) | Microsoft-Windows-DNS-Client, event 3008 | DNS queries with the process that asked, the name, the first answer as `destination_ip` and `dns_status` / `dns_query_type` attributes. Windows reports some queries first with status 87 and no answer, then with the result: the first report is ignored, and a repeat that brings the first answer is always forwarded. Other repeats of the same name by the same process are dropped while they keep arriving less than a minute apart (a sliding window, so a fast poller never becomes an artificial 60-second cadence for the beacon detector), and reverse lookups (`.arpa`) are skipped |
| `registry.set` | Microsoft-Windows-Kernel-Registry, event 5 | Value writes to the keys detections read: Run keys, IFEO, SilentProcessExit, Winlogon, Defender, PowerShell logging policy, Terminal Server, LSA/WDigest, shell `open`/`runas` handlers, user shell folders, `AppInit_DLLs`, service `ImagePath`/`ServiceDll` and `UserInitMprLogonScript` |

- Event ids are filtered inside the kernel, and registry writes are then limited to that key list, because SetValueKey fires thousands of times per second on a busy host.
- Registry keys: the write event (SetValueKey) names its key only by a kernel object on current Windows, so the sensor names it from the same provider's OpenKey/CreateKey events (and CloseKey for a handle opened before the sensor started). A key opened relative to a base handle the sensor never saw opened (the HKCU/HKLM handles a long-running process opened before the sensor started) keeps its known part under an unknown root, e.g. `?\Software\Microsoft\Windows\CurrentVersion\Run`: rules read the end of the path, and the `?` says the hive could not be resolved. Processes started after the sensor get full paths. `--debug-registry <fragment>` prints how keys containing the fragment are named.
- Registry paths use the Sysmon hive names (`HKLM\...`, `HKU\<SID>\...`, with the per-user classes hive shown as `HKU\<SID>\Software\Classes\...`), and values use Sysmon's rendering (`DWORD (0x00000001)`). The same rules therefore match both sensors.
- Network and registry events carry only a PID; the sensor names it from the process starts and the start-up rundown it has seen.
- Image hashes are computed on a separate thread with a cache keyed by path, size and modification time, so the ETW consumers never wait for a file read; files over 100 MiB are not hashed (the path is still reported). When the hashing thread falls behind, process starts go out without the hash rather than wait. The engine matches the hash against the [threat-intel lists](#offline-threat-intelligence) and the console offers a VirusTotal lookup for it.
- DNS answers are remembered for ten minutes, so the TCP connection that follows a lookup carries the domain it was for: the field rules and intel lists read on Sysmon telemetry too.
- Flags:
  - `--no-network`, `--no-dns` and `--no-registry` turn each capture off.
  - `--no-hash` skips image hashing (the path is still reported).
  - `--registry-all` forwards every value write (noisy, for lab work).
  - `--debug-registry <fragment>` prints the key-name resolution for keys containing the fragment (diagnostics).
- If the network/DNS/registry session cannot start with the DNS provider, it is retried without DNS (one failing provider aborts the whole session start); if it still cannot start, the sensor logs a warning and keeps streaming process events.

Delivery never runs on the ETW thread. Events wait in a bounded in-memory queue (`--queue`, default 50000) while the engine is unreachable, so an engine restart or a network cut no longer stalls the trace consumer (which made Windows discard events from the real-time buffers). For outages longer than the queue, `--spool <file>` (or `SF_SENSOR_SPOOL`) adds an on-disk overflow capped by `--spool-max-mb` (default 256); it survives a sensor restart and is replayed in order once the engine is back. Replays can repeat events already delivered, which the engine absorbs (stored evidence is first-write-wins by event id). Past both limits events are dropped and the count is reported on stderr. Put the spool in a directory only the sensor's account can read: it holds command lines.

With `--tls-ca` the engine's certificate must chain to that bundle and nothing else: the system trust store is disabled, so a certificate issued for the engine's name by a public or enterprise CA is refused.

---

## Part 2: Configuration, API and storage

### Configuration reference


Everything the engine does is a flag with a safe default; everything secret can also come from the environment. This is the full surface — there are no other knobs:

**Engine flags (`sf-engine`):**

| Flag | Default | Purpose |
|------|---------|---------|
| `-addr` | `127.0.0.1:7777` | NDJSON ingest listener (loopback unless you decide otherwise; beyond loopback it needs `-token`, `-ingest-identities` or `-enroll`, or the engine refuses to start) |
| `-api` | `127.0.0.1:7778` | local API — read endpoints + the alert triage write (`0` disables it; beyond loopback it needs `-api-token`, or the engine refuses to start) |
| `-allow-unauthenticated` | off | start anyway when a listener is beyond loopback without authentication (prints a warning per listener); only for an isolated network |
| `-ad` | — | YAML config for the read-only Active Directory connector (LDAPS or explicit StartTLS with a configured CA, a least-privilege service account whose password lives in its own file, RFC 2696 paging and an object cap; requires `-store`); empty disables — see [Active Directory connector](#active-directory-connector-read-only) |
| `-rules` | `./rules` | YAML rules directory (hot-reload aware) |
| `-sequences` | `./sequences` | kill-chain sequences directory (correlator) |
| `-beacons` | `./beacons.yaml` | beacon detector profiles (C2 call-home over `network.connect`; empty disables) |
| `-thresholds` | `./thresholds.yaml` | volumetric threshold definitions (A2: brute force, mass deletion, sprays); empty disables |
| `-intel` | `./intel` | offline threat-intel lists (`*.txt`/`*.list`: IPs, CIDRs, domains, URLs, hashes) matched against every event and re-read on change; nothing is downloaded; empty disables |
| `-baseline-learn` | `24h` | per-host learning period before a never-seen process raises a low alert (falls back to `SF_BASELINE_LEARN`); `0` disables |
| `-suppressions` | `./suppressions.yaml` | operator allowlist (hot-reload aware) |
| `-known-software` | `./known-software.yaml` | known-software list (§2.2: `enrichment.known_software`, baseline/noise effects; hot-reload aware) |
| `-host-groups` | empty (off) | host groups file (see "Host groups"): `GET /api/groups`, and `PUT /api/settings/groups` with `-api-write`; a missing file is an empty list, a malformed one is fatal at startup |
| `-lifecycle` | `./alert-lifecycle.json` | alert triage state file (acknowledged/closed + notes; empty keeps statuses in memory only) |
| `-incidents` | `./incidents.json` | incidents file (cases grouping alerts, with status, owner and timeline; empty keeps them in memory only) |
| `-report-schedule` / `-report-dir` | `off` / `data/reports` | write the executive report on a schedule — `daily@HH:MM` or `weekly@DAY@HH:MM`, 24-hour local time — as Markdown and JSON into the directory, audited in `reports-audit.jsonl` and announced on the `-notify` channels (see [Scheduled reports](#scheduled-reports-rep-2)); a malformed value is fatal at startup |
| `-sla` | empty (defaults) | triage service levels per severity — time to first response and to close, measured from detection (see [SLA targets and compliance](#sla-targets-and-compliance)); empty keeps critical 15m/4h, high 1h/24h, medium 4h/72h, low 24h/168h, info not measured; a malformed or missing file is fatal at startup |
| `-reload-every` | `15s` | hot-reload cadence for rules/sequences/suppressions (`0` disables) |
| `-token` / `-token-previous` | — | ingest shared token / previous token during a rotation window |
| `-ingest-identities` | — | per-sensor ingest identities (own token + bound hosts); see [Per-sensor ingest identities](#per-sensor-ingest-identities) |
| `-ingest-cert` / `-ingest-key` | — | TLS certificate (PEM) / private key for the ingest listener (both or neither; min TLS 1.2; sensors connect with `-tls -ca`) |
| `-api-cert` / `-api-key` | — | TLS certificate (PEM) / private key for the HTTP API listener (both or neither; hot-rotated on file mtime change; empty keeps plain HTTP) — see [Local HTTP API](#local-http-api) |
| `-api-token` | — | Bearer required on every `/api/*` route and on `/metrics` (`/api/health` stays open) |
| `-api-write` | off | arm `POST`/`DELETE /api/suppressions` (writes land on the `-suppressions` file; refused beyond loopback without `-api-token`) |
| `-allow-kill` | off | arm `POST /api/respond/kill` (active response, SIGKILL fixed; REQUIRES `-api-token` even on loopback + open `-respond-audit`; falls back to `SF_ALLOW_KILL=1`) |
| `-respond-operators` | `./respond-operators.yaml` | allowlist of operators who may run active response (`{version: 1, names: [...]}`, or `{version: 2, operators: [{name, token_sha256}]}` with per-operator credentials sent as `X-SF-Operator-Token`; missing = empty = everything denied; malformed = fatal; hot-reloaded) |
| `-respond-protected` | — | optional extra protected process names merged with the platform defaults (hot-reloaded) |
| `-respond-audit` | `./respond-audit.jsonl` | append-only JSONL audit, one line per attempt, fsync per line, 64 MiB ceiling |
| `-webhook` / `-webhook-token` | — | SIEM/SOAR connector URL / outbound Bearer token |
| `-notify` | — | YAML config with external notification channels (slack, telegram, email, ntfy); an existing file loads fail-loud at startup, a missing one starts with no channels; edited live from the console (Ajustes → Avisos externos, needs `-api-write`); empty disables — see [External notifications](#external-notifications-slack-telegram-email-ntfy) |
| `-elastic` / `-elastic-index` / `-elastic-api-key` | — / `sf-alerts` / — | Elasticsearch bulk indexing (daily `-YYYY.MM.DD` index, deterministic `_id`) / index prefix / API key (falls back to `SF_ELASTIC_API_KEY`) |
| `-splunk` / `-splunk-token` | — | Splunk HEC collector base URL (events POSTed to `/services/collector/event`) / HEC token (falls back to `SF_SPLUNK_TOKEN`) |
| `-store` / `-store-retention` | off / `72h` | SQLite persistence / pruning window (`0` keeps everything) |
| `-forensic` / `-forensic-dir` | on / `./forensics` (working directory; `<engine dir>/../forensics` when only that one exists) | freeze an evidence bundle (alert + 5m host timeline) for every high/critical alert, served at `GET /api/alerts/{id}/forensics`; directory capped at 256 bundles, oldest-first eviction |
| `-scenarios` | — | directory with the detection-validation scenario library (arms `GET`/`POST /api/scenarios*` to replay the inert pack against the live rules and keep the run history; replayed hosts are tagged `simulation`); empty disables — see [Detection validation](#detection-validation-synthetic-scenarios) |
| `-v` | off | print every event received |
| `-pidfile` | — | write the engine PID to a file |
| `-i`, `--interactive` | off | interactive TUI over the running engine (degrades to the classic flat run without a TTY) — see [Engine CLI reference](#engine-cli-reference) |

**Environment variables:**

| Variable | Component | Purpose |
|----------|-----------|---------|
| `SF_INGEST_TOKEN` | engine + every bundled sensor | ingest shared token (the flag wins when both are set) |
| `SF_INGEST_CA` | Rust sensor | CA bundle (PEM) the engine's TLS certificate is verified against (same as `--tls-ca`; the flag wins when both are set) |
| `SF_INGEST_TOKEN_PREVIOUS` | engine | second accepted token during a rotation window |
| `SF_API_TOKEN` | engine + console-service + web console | one entry protects the API, the bridge and the console proxy (same-origin writes, loopback-only hosts by default) |
| `SF_API_WRITE` | engine | set to `1` to arm the suppression write API (same as `-api-write`; the flag wins) |
| `SF_ALLOW_KILL` | engine | set to `1` to arm active response (same as `-allow-kill`; the flag wins; the token + audit layers still apply) |
| `SF_WEBHOOK_TOKEN` | engine | Bearer on outbound alert deliveries |
| `NO_COLOR` | engine CLI + alert rendering | any non-empty value strips ANSI color from the CLI tables/banner and from rendered alert output; the standard `no-color.org` switch (a non-TTY stdout already strips it) |
| `NEXT_PUBLIC_CONSOLE_URL` | web console | point the UI at a remote hub |
| `NEXT_PUBLIC_ENGINE_API` | web console | direct engine API base for polling (default same-origin proxy `/api/engine`) |
| `CONSOLE_ALLOWED_HOSTS` | web console | comma-separated hostnames the console proxy serves besides loopback (`localhost`/`127.0.0.1`/`::1` are always served); any other `Host` gets a `403` naming this var — the console posture mirrors the engine's: loopback friction-free, beyond loopback loud and explicit |
| `CONSOLE_ACCESS_TOKEN` | web console | console credential: every page, asset and proxied API call requires HTTP Basic auth (any user name, this token as the password). Required when `CONSOLE_ALLOWED_HOSTS` lists a non-loopback host and the console has no per-analyst accounts (`CONSOLE_USERS_FILE`, which are a credential of their own) — host pinning only stops browsers, any other client can send `Host: localhost` |
| `CONSOLE_TRUSTED_PROXY_HOPS` | web console | how many reverse proxies in front of the console append to `X-Forwarded-For` (`0` to `8`, default `0`). Only through them does the header name the client for the shared token's per-address limit; without them every wrong-token attempt counts against one shared limit, since a client that reaches the console directly can write any address there |
| `CONSOLE_ALLOW_UNAUTHENTICATED` | web console | `1` declares that a front end (reverse proxy, SSO) already authenticates operators, so extra hosts are served without `CONSOLE_ACCESS_TOKEN` |
| `HUB_ACCESS_TOKEN` | console-service + web console | secret every analyst socket must prove; the browser never sees it: the console's authenticated `/api/hub-token` route hands it a ticket signed with it that opens a socket for two minutes, and it asks for a new one on every reconnection (servers and scripts may still present the secret itself). With it set, the hub's `/` status needs `Authorization: Bearer <token>` and `/health` answers only `{service, status}` without it. Set it whenever console accounts are limited to host groups: without a token any socket from an allowed origin may ask for the analysis of an alert of any host. Required when the hub binds beyond loopback (`CONSOLE_HOST`), otherwise the hub refuses to start |
| `HUB_ALLOW_UNAUTHENTICATED` | console-service | `1` lets a non-loopback hub start without `HUB_ACCESS_TOKEN` (an authenticating front end is in place) |
| `ANALYST_BASE_URL` / `ANALYST_API_KEY` / `ANALYST_MODEL` | console-service | OpenAI-compatible endpoint for the AI triage analyst |
| `PORT` / `CONSOLE_SERVICE_PORT`, `CONSOLE_HOST`, `CONSOLE_CORS_ORIGIN` | console-service | hub networking and allowed origins |

The AI analyst is optional: without the three `ANALYST_*` variables the
analyst panel says so clearly and the rest of the console keeps working.
Details in [`web/console/README.md`](../web/console/README.md).

### Local HTTP API


The engine serves a small read-only API used by the web console and handy for SIEM taps. Both the ingest port and the API bind to `127.0.0.1` by default: the feed carries sensitive host data (users, command lines) and the NDJSON ingest must stay unauthenticated only on loopback, so nothing should be reachable from other machines unless you decide so. To accept sensors running on different hosts, start the engine with `-addr 0.0.0.0:7777` (and `-api 0.0.0.0:7778` if the console is remote too), enable the shared-token auth ([next section](#ingest-authentication-shared-token)), open the port with the installer's `-Firewall` switch, and plan a network-level restriction to the sensor segment. The API can be disabled entirely with `-api 0`:

| Endpoint | Returns |
|----------|---------|
| `GET /api/health` | liveness + mode |
| `GET /metrics` | the same counters as `/api/stats` in the Prometheus text exposition format (`sf_*` families, `text/plain; version=0.0.4`) — scrapers read the credential from their `authorization` config; see [Prometheus](#prometheus-metrics) |
| `GET /api/stats` | uptime, counters, per-severity totals, rule count, ingest auth rejections, webhook delivery counters, per-platform SIEM sink counters (`elastic_*` / `splunk_*`), per-channel external notification counters (`notify_channels`), active suppressions, known-software entries, kill-chain correlator observability (`correlator_states` / `correlator_sequences` / `correlator_cap`), store counters (`store_enabled` / `store_events` / `store_alerts`), platform status (`version`, `alert_latency` p50/p95/max, `store_size_bytes`, `certificates` expiry of both listeners) |
| `GET /api/events?limit=200` | recent events, newest first |
| `GET /api/alerts?limit=100` | recent alerts, newest first |
| `GET /api/suppressions` | operator allowlist currently active (entries with `when` conditions included); `POST`/`DELETE` (only with `-api-write`) edit the same file atomically — see [Alert suppressions](#alert-suppressions-operator-allowlist) |
| `POST /api/respond/kill` | active response (C3, opt-in): kill one verified local process, operator-invoked; exists only with `-allow-kill` + API token + open audit (otherwise a real `404`) — see [Active response](#active-response-kill_process-opt-in) |
| `GET /api/respond/state` | armed state of the active-response surface: live allowlist/protected counts, the paths armed at startup and the audit file size against its 64 MiB ceiling; same real-`404` contract as the kill route |
| `GET /api/respond/audit?limit=100` | tail of the `-respond-audit` JSONL (executed AND denied attempts, newest first) with honest scan bookkeeping (`skipped`/`truncated`); hard cap 500; same real-`404` contract |
| `GET /api/sequences` | kill-chain sequences loaded by the correlator (read-only view; empty = correlator off) |
| `GET /api/events/export?format=jsonl\|csv` | bulk download of the event history — in-memory ring, or the full SQLite history with `-store` (JSON Lines or CSV) |
| `GET /api/alerts/export?format=ndjson\|csv&limit=256` | downloadable alert feed for SIEM/SOAR handoff, chronological order |
| `GET /api/alerts/{id}/forensics` | frozen alert + host timeline; `404` missing, `501` capture disabled, `500` unreadable evidence; protected by the API bearer gate |
| `GET /api/rules` | live rule set (hot-reload aware) |
| `GET /api/ad/status` | read-only Active Directory connector state (last sync, next sync, object counts, truncation and warnings); `501` with an arming hint while the engine runs without `-ad` — see [Active Directory connector](#active-directory-connector-read-only) |
| `GET /api/ad/objects/{kind}?q=&limit=&offset=` | one page of the local directory snapshot (`kind` = `user`/`group`/`computer`/`ou`); the free-text `q` runs against the SQLite snapshot, never against LDAP |
| `GET /api/ad/posture` | domain posture analysis (AD-2): severity-sorted findings with affected objects and remediation, plus the 0-100 score; `ready=false` until the first sync completes |
| `GET /api/ad/posture/history?limit=` | past posture scores, one point per completed sync (oldest first) |
| `GET /api/stream` | Server-Sent Events with live events + alerts |
| `GET /api/reports` | the REP-1 report catalog: the kinds this engine can compute today (executive, incident, fleet coverage, SOC activity) with their parameters and formats; static per engine version, so a console renders its report picker from it — see [SOC reports and noise](#soc-reports-and-noise-rep-1) |
| `GET /api/reports/{kind}?window=7d&format=json` | one report on demand, JSON or CSV; the `incident` kind takes `?id=` (16-hex case id) instead of a window — see [SOC reports and noise](#soc-reports-and-noise-rep-1) |
| `GET /api/noise?window=24h&host=&limit=10` | the noise report: processes, DNS domains and rules that most generate events or alerts, each with its triage overlay; JSON only, fleet-wide by default, `host=` narrows to one machine — see [SOC reports and noise](#soc-reports-and-noise-rep-1) |

<!-- BEGIN API REFERENCE -->
Complete operation index generated from `api/openapi.yaml` (POL-5): **55 routes, 61 operations**. The guard `scripts/dev-tests/check_api_reference.py` fails CI when the spec and this index drift; regenerate in the same round as the spec change with `python3 scripts/dev-tests/check_api_reference.py --write`.

| Method | Route | Summary | Tags |
|--------|-------|---------|------|
| GET | /api/ad/objects/{kind} | One page of the directory snapshot (users, groups, computers or OUs) | ad |
| GET | /api/ad/posture | Domain posture analysis with the 0-100 score (AD-2) | ad |
| GET | /api/ad/posture/history | Past posture scores, one point per completed sync (AD-2 trend) | ad |
| GET | /api/ad/status | Read-only Active Directory connector state (AD-1) | ad |
| POST | /api/ad/test | Probar conexión — one bounded, read-only probe of a candidate configuration (AD-6) | ad |
| GET | /api/alerts | Recent alerts (newest first) with triage status | telemetry |
| POST | /api/alerts/assign-batch | Assign (or unassign) a list of alerts in one request (TEAM-3) | telemetry |
| GET | /api/alerts/export | Bulk download of the alert ring | export |
| GET | /api/alerts/search | Stable pages of alert history with lifecycle filters | telemetry |
| POST | /api/alerts/{id}/assign | Assign (or unassign) the operator who owns one alert's triage (TEAM-3) | telemetry |
| GET | /api/alerts/{id}/forensics | Frozen evidence bundle of one alert (timeline + summary) | telemetry |
| POST | /api/alerts/{id}/status | Record the operator triage decision for one alert | telemetry |
| POST | /api/auth/domain | Verify domain credentials and resolve the console role (AD-7, -domain-auth) | status |
| GET | /api/baseline | What the per-host process baseline knows about one machine (read-only) | status |
| POST | /api/db/query | Read-only SQL over the evidence database (M-4) | telemetry |
| GET | /api/enroll | Sensor enrollment state - tokens and enrolled hosts (read-only) | status |
| POST | /api/enroll/hosts/{name}/{action} | Approve, reject or revoke an enrolled host | status |
| POST | /api/enroll/tokens | Create an enrollment token (the secret is returned once) | status |
| POST | /api/enroll/tokens/{id}/revoke | Stop a token from enrolling more hosts | status |
| GET | /api/events | Recent events (newest first) | telemetry |
| GET | /api/events/export | Bulk download of the event ring | export |
| GET | /api/fleet | Inventory of the machines reporting to the engine (read-only) | status |
| GET | /api/groups | Host groups, their criteria and the inventory machines in each (read-only) | status |
| GET | /api/health | Liveness probe | status |
| GET | /api/incidents | Investigation cases, most recently updated first | incidents |
| POST | /api/incidents | Open an incident | incidents |
| GET | /api/incidents/{id} | One incident with its timeline | incidents |
| PATCH | /api/incidents/{id} | Change status, severity, owner, title or summary | incidents |
| POST | /api/incidents/{id}/alerts | Link alerts to an incident | incidents |
| POST | /api/incidents/{id}/notes | Append an analyst note to the timeline | incidents |
| GET | /api/intel | Offline threat-intel lists and per-host baseline state (read-only) | status |
| GET | /api/noise | Processes, DNS domains and rules that most generate events or alerts (§2.4) | noise |
| POST | /api/notify/test | Send a test message to one channel or to every channel (F3) | notify |
| GET | /api/reports | REP-1 report catalog (kinds, parameters, formats) | reports |
| GET | /api/reports/scheduled | Scheduled executive reports (REP-2) with the schedule and its next run | reports |
| GET | /api/reports/scheduled/{name} | Download one scheduled report file, with its sha256 | reports |
| GET | /api/reports/{kind} | One report of the catalog (JSON or CSV) | reports |
| GET | /api/reputation | Configured providers, or one indicator's reputation | reputation |
| GET | /api/respond/audit | Most recent active-response attempts from the audit JSONL (newest first) | respond |
| POST | /api/respond/kill | Kill one verified local process (-allow-kill, operator-invoked) | respond |
| GET | /api/respond/state | Armed state of the active-response surface (flags, live counters, audit file health) | respond |
| GET | /api/rules | Live rule set | rules |
| POST | /api/rules/test | Dry-run one event against the loaded rules | rules |
| GET | /api/scenarios | Loaded detection-validation scenario library (SIM-4) | scenarios |
| POST | /api/scenarios/run | Launch the detection-validation battery (202, asynchronous) | scenarios |
| GET | /api/scenarios/runs | Run history, newest first (trend source for the console) | scenarios |
| GET | /api/scenarios/runs/{id} | One battery run with its per-scenario results | scenarios |
| GET | /api/sequences | Loaded kill-chain sequences (read-only view) | status |
| GET | /api/settings/ad | Effective Active Directory connector configuration (AD-6) | ad |
| PUT | /api/settings/ad | Validate, commit and hot-reload the AD connector settings (AD-6) | ad |
| PUT | /api/settings/groups | Replace every host group (console editor) | status |
| GET | /api/settings/notify | The notification channels as the console edits them (F3) | notify |
| PUT | /api/settings/notify | Validate, commit and swap in the notification channels (F3) | notify |
| GET | /api/stats | Runtime counters | status |
| GET | /api/stream | Server-Sent Events feed of live events and alerts | stream |
| GET | /api/suppressions | Operator allowlist | status |
| POST | /api/suppressions | Add (or update) one suppression entry (-api-write) | status |
| DELETE | /api/suppressions | Remove entries matching the exact (rule_id, host) pair (-api-write) | status |
| GET | /api/yara | The YARA rule pack served to the sensors (read-only) | status |
| GET | /api/yara/bundle | The rule pack as a zip to drop next to the sensor's rules | status |
| GET | /metrics | Prometheus scrape endpoint (text exposition 0.0.4) | status |
<!-- END API REFERENCE -->

All four telemetry endpoints (`/api/events`, `/api/alerts` and both `/export` variants) accept the same filter parameters, applied BEFORE `limit`: `host=<name>` (exact, case-insensitive), `since=`/`until=` (RFC 3339 timestamp or positive duration like `90m`/`24h`), `q=<free text>` (case-insensitive across ids, summaries, tags and context), plus `severity=a,b` and `rule_id=` on the alert endpoints and `type=` on the event ones. Invalid values answer 400 with an actionable message. When `-store` is attached, all four read the full stored history — not just the in-memory rings — subject to the configured retention (what that mode changes in [Persistent storage](#persistent-storage-sqlite-opt-in)). Examples: `/api/alerts/export?host=lab-wks-01&since=24h` for "that box, today", `/api/events?type=network.connect&q=suspicious.tld` to chase one domain.

Exports are for SIEM import, offline analysis and the forensic store: JSONL round-trips the full records, CSV flattens them to stable columns and neutralizes spreadsheet formula injection on attacker-controlled fields. When `-webhook` is set, `/api/stats` additionally reports `webhook_sent` / `webhook_failed` / `webhook_dropped` so the delivery pipeline can be sized from the outside; the same delivery triple is reported per SIEM platform when its sink is configured (`elastic_*` via `-elastic`, `splunk_*` via `-splunk`, semantics in [SIEM sinks](#siem-sinks-elasticsearch--splunk)); when `-notify` is set, one `notify_channels` row per configured channel reports the same four-state accounting (sent / failed / dropped / filtered) with the channel name and type; with ingest auth active (`-token`), `ingest_rejected` counts connections rejected by the shared-token handshake; when a `sequences/` directory is loaded, `correlator_states` / `correlator_sequences` / `correlator_cap` expose the kill-chain correlator's in-flight (sequence, host) chains against its hard cap (what the numbers mean and how the console surfaces them in [Kill-chain correlation](#kill-chain-correlation)); and with `-store` attached, `store_enabled` / `store_events` / `store_alerts` report the persisted history size (semantics in [Persistent storage](#persistent-storage-sqlite-opt-in)); `risk_hosts_tracked` / `hot_hosts` always report the per-host risk surface (semantics in [Host risk scoring](#host-risk-scoring-hot-hosts)), and `beacons_tracked` / `beacons_cap` / `beacons_fired` the beaconing detector's live signal (semantics in [Beaconing detection](#beaconing-detection-c2-call-home)). The machine-readable contract for the whole surface lives in OpenAPI 3.0 at [`api/openapi.yaml`](api/openapi.yaml).

The API can demand a bearer token: start the engine with `-api-token '...'` (or `SF_API_TOKEN`) and every `/api/*` route — stats, events, alerts, rules, sequences, suppressions, stream, exports — answers `401` without a valid `Authorization: Bearer <token>` header, with a loud log line per rejected request. `/metrics` is gated by the same credential, and `/api/health` stays open on purpose: it is the liveness probe the engine, the console bridge and uptime checks rely on, and it reveals nothing but `{"mode":"engine","status":"ok"}`. The console-service bridge honors the same `SF_API_TOKEN` variable, so a token-protected console stack needs exactly one extra environment entry. This follows the same standard as the ingest auth: loopback stays friction-free by default, but a listener reachable beyond loopback must never serve telemetry without an explicit credential.

For an encrypted API listener — the same posture the ingest listener has had since the beginning — pass `-api-cert` and `-api-key` (PEM pair, both or neither): the listener is wrapped in TLS and the pair is hot-rotated on file mtime change, mirroring `-ingest-cert`/`-ingest-key` (see [Ingest TLS](#ingest-tls-encryption-in-transit)). A wrong path or a mismatched pair fails loudly at startup so a half-encrypted API never serves traffic. Typical deployment: `sf-engine -api 0.0.0.0:7778 -api-cert c.pem -api-key k.pem -api-token ...` so the bearer token, the telemetry the read routes hand out and the kill_process request body all travel encrypted. When TLS termination happens elsewhere (reverse proxy), document it — otherwise the bearer token crosses the network in clear text.

Native API writes also reject foreign or malformed browser `Origin` headers and `Sec-Fetch-Site: cross-site` with `403`, including when a bearer token is valid. CLI clients without these browser headers remain supported. Reverse proxies must preserve a consistent public Host/scheme or route console writes through the existing console proxy; forwarded headers are not used to relax this boundary.

### Prometheus metrics


`GET /metrics` serves the same counters as `/api/stats` in the Prometheus text exposition format (`text/plain; version=0.0.4`), one `sf_*` family per numeric stats field — engine lifetime and throughput (`sf_uptime_seconds`, `sf_events_total`, `sf_events_dropped_total`, `sf_events_per_minute`, `sf_events_buffered`), ingest auth (`sf_ingest_rejected_total`, `sf_ingest_identities`, `sf_ingest_identity_violations_total`), detection content (`sf_rules`), alerts (`sf_alerts_total` plus the labeled `sf_alerts_by_severity{severity=...}`), delivery sinks (`sf_webhook_*_total`, `sf_elastic_*_total`, `sf_splunk_*_total`, and `sf_notify_{sent,failed,dropped,filtered}_total{channel=...}` for external notifications, emitted only when at least one channel is configured), noise control and storage (`sf_suppressions_active`; `sf_store_enabled` always reports 0/1, `sf_store_events`, `sf_store_alerts` and `sf_store_id_conflicts_total` appear only when the store is attached, and `sf_store_write_failures_total` is always present), kill-chain correlation (`sf_correlator_states`, `sf_correlator_sequences`, `sf_correlator_cap`), the behavioral detectors (`sf_beacon_keys_tracked` / `sf_beacon_cap` / `sf_beacons_fired_total`, `sf_threshold_rules` / `sf_threshold_keys_tracked` / `sf_thresholds_fired_total` — note the plural in that last name, `sf_threshold_*` globs do not match it —, `sf_intel_indicators` / `sf_intel_lists` / `sf_intel_hits_total`, `sf_baseline_hosts` / `sf_baseline_hosts_learning` / `sf_baseline_novelties_total`) and host risk (`sf_risk_hosts_tracked` plus the labeled `sf_host_risk_score{host=...}`, top-5 host risk; both label families are sorted and escaped like the severity series). It is rendered from the same snapshot struct the JSON endpoint serves (a parity test pins both views together), so it reveals nothing `/api/stats` does not, and the non-numeric fields (`rules_types`, `mode`) are deliberately omitted to keep series cardinality out of operator-file control. Scraping a token-protected engine works with the standard `authorization` scrape option:

```yaml
scrape_configs:
  - job_name: bluetardigrade
    metrics_path: /metrics
    authorization:
      credentials: <SF_API_TOKEN>
    static_configs:
      - targets: ['127.0.0.1:7778']
```

Worth alerting on: `sf_ingest_rejected_total` climbing (a probe against the ingest port), `sf_webhook_failed_total` climbing (a down SIEM connector), `sf_elastic_failed_total` / `sf_splunk_failed_total` climbing (a misconfigured or saturated SIEM sink), `sf_notify_failed_total` climbing (a dead chat or mail channel — the alert still fires, the operator just stops seeing it), `sf_store_write_failures_total` climbing (event or alert writes to SQLite are failing — affected records may exist only in memory and are lost on restart), and `sf_correlator_states` reaching `sf_correlator_cap` (a feed problem flooding the kill-chain tracker — see [Kill-chain correlation](#kill-chain-correlation)).

### Per-team memory quotas (noisy-host protection)


Every bounded in-memory structure the detectors share is partitioned per host with an admission ceiling of 25% of the table (v1.1 "cuotas por equipo"): a noisy machine — a scanner, a misbehaving agent, a hostile feed — cannot fill the shared tables and wash out the evidence the other hosts are accumulating.

- **Threshold keys** (`thresholds.yaml`): at most 2048 keys per host (the same ceiling the per-rule quota sets). Existing keys of a saturated host keep counting and firing; only NEW keys are refused, and dead evidence (2x window without signal) is purged before the refusal, so a host whose keys all expired recovers itself without waiting for the global cap to fill.
- **Beacon keys** (`beacons.yaml`): at most 2048 destination keys per host, same admission-ceiling semantics. Existing beacons of the saturated host keep accumulating evidence and firing; stale keys are reclaimed before a refusal. With more than one profile loaded, a single profile holds at most half of a host's share (1024 keys): keys live for twice their profile's window, so the slow profile (4 h window) would otherwise take the whole share and leave the short-window profiles without room on a busy host.
- **View rings** (`/api/events`, `/api/alerts`, SSE): the rings trim oldest-first by design; a host filling the ring rotates the others' recent records out. That rotation is counted per host and served in `/api/stats` (`ring_dropped_events`, `ring_dropped_alerts`), so the loss is visible, never silent. With `-store` attached the full history stays in SQLite regardless of the rings.
- **Kill-chain correlator**: no extra per-host quota is needed — one host can hold at most one state per sequence, and the sequence ceiling (512) already bounds any host's share to a quarter of the tracking cap (8192).

All refusals are honest counters, never silent drops: `/api/stats` serves the totals (`beacon_quota_rejected`, `threshold_quota_rejected`) and a bounded top-8 `quota_top_hosts` list that merges ring rotation and per-host refusals; `/metrics` serves the same totals as `sf_beacon_quota_rejected_total` / `sf_threshold_quota_rejected_total` / `sf_ring_dropped_events_total` / `sf_ring_dropped_alerts_total` (no host labels — series cardinality must not depend on telemetry). If one of these counters climbs, look at what that host is doing before considering caps: the quota doing its job is the symptom of a noisy machine, not a tuning bug.

### Persistent storage (SQLite, opt-in)


By default the engine keeps recent telemetry in bounded in-memory rings (1000 events / 256 alerts) and that is all the API serves. Start it with `-store` to persist every event and alert to a SQLite database (pure-Go driver, WAL journalling — the Docker image and every CI job stay cgo-free):

```bash
sf-engine -store ./sf-store.db                     # retention defaults to 72h
sf-engine -store ./sf-store.db -store-retention 0  # keep everything, prune nothing
```

While the store is attached:

- The telemetry lists (`/api/events`, `/api/alerts`) and both `/export` endpoints read the **full stored history** (same filters, same wire format, subject to the configured retention) instead of the rings, so `since=24h` reaches beyond the 1000-event window. The SSE stream and the console keep their live behavior unchanged.
- `/api/stats` reports `store_enabled`, `store_events` and `store_alerts` — the counts survive a restart, because the history does: kill the engine, start it again on the same file, and the API serves everything it persisted. `store_write_failures` counts failed event/alert writes since the current API process started; Prometheus exposes `sf_store_write_failures_total`. A nonzero count appears in the SOC operations summary and `doctor`. Those records may have reached live memory/SSE without being saved. The cumulative counter does not certify a current database fault or recover lost records.
- Rows older than `-store-retention` (default 72h; `0` keeps everything) are pruned on a 5-minute ticker, loudly when something is removed.
- On first open, a legacy database's derived search columns are rebuilt in a transaction to include current identity/evidence fields. Original JSON, timestamps and retained rows are preserved. A version marker prevents repeating the rebuild on every start; invalid evidence aborts the migration rather than leaving a partially indexed history. Back up large databases before upgrades and allow time for this first scan.
- The database (and its WAL side files) is created `0600` — full telemetry (users, command lines, file paths) must not be readable by other local users. A file that already exists keeps its mode (no surprise permission changes; tighten it yourself if it predates this change).
- A store that cannot be opened is a FATAL startup error, by the same standard as a malformed suppressions file: persistence you believe is armed must not silently stay off. Write failures at runtime are logged with a throttle and never stop detection.

---

## Part 3: Ingest security and fleet

### Ingest authentication (shared token)


The NDJSON ingest supports a shared-token handshake for deployments where sensors connect over the network. Start the engine with `-token` or the `SF_INGEST_TOKEN` environment variable (flag wins):

```bash
sf-engine -addr 0.0.0.0:7777 -token 'pick-a-long-random-secret'
# or:  export SF_INGEST_TOKEN=...  and just run sf-engine
```

Every connection must then send `AUTH <token>` as its FIRST line (before any event) and receive `{"ack":"ok"}`. All bundled sensors honor it:

| Sensor | How to pass the token |
|--------|-----------------------|
| `sf-engine` | `-token <t>` flag or `SF_INGEST_TOKEN` env |
| `collector` | `SF_INGEST_TOKEN` env |
| `sf-sensor` (PowerShell Sysmon) | `-Token <t>` or `SF_INGEST_TOKEN` env |
| `security-sensor.exe` (Rust) | `--token <t>` or `SF_INGEST_TOKEN` env |

Mismatch behavior is loud on purpose: a sensor with a stale token is closed with a clear `{"ack":"error",...}` message, a sensor sending `AUTH` to a token-less engine is closed too, and a silent client that never authenticates is dropped after 10 seconds. The comparison is constant-time. Loopback-only deployments without a token keep working exactly as before (auth disabled); a non-loopback bind without a token prints a startup warning, because any host that reaches the port could then inject events.

**Rotating the token without downtime.** The token is static per process, so rotation uses a two-token window: restart the engine once with BOTH tokens, redeploy the sensors with the new one, then restart the engine a final time with only the new token:

```bash
# 1) open the rotation window: current AND previous token both accepted
sf-engine -token 'the-new-secret' -token-previous 'the-old-secret'
# or:  SF_INGEST_TOKEN_PREVIOUS=the-old-secret  (flag wins)

# 2) redeploy sensors with the new token (any order, zero downtime:
#    sensors still on the old token keep streaming during the window)

# 3) close the window: restart the engine without -token-previous
sf-engine -token 'the-new-secret'
```

During the window the startup banner says `rotation window OPEN` so an operator can see at a glance when a migration is still in progress. Both comparisons are constant-time and combined without branching on the content, so the window does not leak which token matched.

On Windows the installer persists the token for you, stored under `tools\config\ingest.token`: from `$env:SF_INGEST_TOKEN` when it is set before the installer runs (the way that keeps the value out of the PowerShell history), or from `-IngestToken '...'` (an empty value clears it). The autostart entry, `sf-console` and `sf-sensor` then all start the engine with that token enforced. The installer's `-Firewall` switch never opens TCP 7777 without a token, because a reachable ingest without one is an open event-injection channel for the whole network segment: when none is configured it generates a random one and says where it is stored, without printing it (`Get-Content` on that file reads it for the sensors).

### Machine inventory and sensor heartbeats

The engine keeps an inventory of every machine that reports to it
(`GET /api/fleet`, console **Equipos**). Each record holds:

- first and last seen, and events in the last five minutes;
- telemetry sources and the addresses of the sensor connections;
- the ingest identity used, and the sensor's last health report.

Sensors send a `sensor.heartbeat` event every 60 s: the Rust sensor and
`sf-sensor` both do. It carries the sensor kind and version, the
Windows version, what it captures, uptime and its queue spool/drop
counters. The ingest consumes heartbeats into the inventory and never
forwards them to rules, rings or storage.

A host whose sensor sent heartbeats and then stops for longer than
3 x its interval (at least 3 minutes) becomes `silent`, and the engine
raises one `fleet-sensor-silent` alert per outage (high, ATT&CK
T1562.001). The alert goes through the suppression gate, so planned
maintenance can be silenced per host. Hosts without heartbeats (log
imports, older sensors) are `online` while they send data and `idle`
afterwards; they never alert. The inventory retires hosts unseen for
seven days.

With `-store` the inventory survives restarts: it is saved to the SQLite
file every 30 s (`fleet_hosts` table) and restored at startup. Sensors
that were healthy when the engine stopped get a full grace period from
the restart before they can be declared silent, so an engine upgrade
does not raise a wave of "sensor sin señal" alerts. A sensor already
reported silent before the restart shows as silent at once and is not
reported again until it comes back and goes quiet anew. Hosts without
heartbeats show their own state (no grace: they never alert). Without `-store` the inventory starts
empty on every run.

On Windows the launcher opens the ingest to the network
(`-addr 0.0.0.0:7777`) only when `tools\config\ingest-identities.yaml`
exists, so every remote sensor authenticates with its own identity. A
`tools\config\ingest-cert.pem` / `ingest-key.pem` pair next to it
enables ingest TLS. The full enrollment walkthrough, in Spanish, is in
[FLOTA-REMOTA.md](FLOTA-REMOTA.md).

### Per-sensor ingest identities

The shared token proves "some sensor of this deployment": every endpoint holds the same secret, so one compromised host can report events in the name of any other machine — fabricate alerts for it, inflate its risk score, feed its kill chains. `-ingest-identities <file>` (or `SF_INGEST_IDENTITIES`) gives each sensor its own credential, bound to the hosts it may report for:

```bash
# generate one entry per sensor (random 256-bit token, shown once, + its SHA-256)
sf-engine ingest-identity --name wks-01 --host WKS-01
sf-engine ingest-identity --name ids-01 --any-host        # collectors that report many hosts

# collect the entries in a file (see ingest-identities.example.yaml) and start the engine with it
sf-engine -addr 0.0.0.0:7777 -ingest-identities ./ingest-identities.yaml -ingest-cert c.pem -ingest-key k.pem
```

Each sensor sends its own token in the usual `AUTH <token>` handshake. The engine stores only digests, compares them in constant time and, for every accepted event, sets `attributes.ingest_identity` to the identity name (a feed-supplied value is overwritten), so stored evidence records which credential delivered it. An event whose `host` is outside the sender's binding is refused with an ack error and counted as `ingest_identity_violations` in `/api/stats` (`sf_ingest_identity_violations_total` in `/metrics`); the console lists it as a pipeline issue. The shared `-token` keeps working alongside identities while a fleet migrates (its events are stamped `shared-token`); drop it once every sensor has its own identity. The file is validated strictly (version 1, unknown fields rejected, one token per identity, `["*"]` only on its own) and hot-reloaded on the `-reload-every` cadence: a malformed edit keeps the previous set and is logged.

While the handshake is pending the first line is capped at 4 KiB: an unauthenticated connection can no longer make the engine buffer up to 1 MiB before presenting a credential.

### Sensor enrollment (tokens and approval)

`-enroll <file>` (or `SF_ENROLL`) lets a new sensor join without a hand-made identity. The Windows launcher turns it on together with ingest TLS, when `tools\config\ingest-cert.pem` and `ingest-key.pem` exist; the state goes to `data\enrollment.json`.

1. **Token.** An administrator creates an enrollment token in the console (Equipos → Añadir equipos), or with `POST /api/enroll/tokens`:
   - single use by default, up to 10,000 uses;
   - valid from 1 hour to 30 days;
   - optionally a hostname pattern that is approved without a human.
2. **Credential.** On its first start, the sensor (`--enroll-token` or `--enroll-token-file`, plus `--token-file`) sends `ENROLL <token> <host>` instead of `AUTH`. The engine answers with a credential of the sensor's own, bound to that host, and closes the connection:

   ```
   {"ack":"enrolled","identity":"enr-<host>-<id>","credential":"btsensor_…","state":"pending"}
   ```

   The sensor stores the credential in `--token-file` and deletes the enrollment token file.
3. **Pending.** From then on the sensor connects with `AUTH <credential>`. While the host waits for approval, the engine answers `{"ack":"pending"}` and closes before any event. The sensor treats that like an engine that is not reachable yet: capture runs, events wait in its queue and spool, and it keeps retrying.
4. **Decision.** An administrator approves or rejects the host (`POST /api/enroll/hosts/{name}/approve|reject`). Revoking it later (`…/revoke`) withdraws the credential and closes its open connections at once.

Rules:
- **Transport.** `ENROLL` is only accepted over TLS or from loopback: the credential it returns must not cross the network in clear.
- **Authentication.** With enrollment on, every ingest connection must authenticate (shared token, identities file or enrolled credential).
- **Approval.** A host that another live identity already reports as (enrolled, or in the identities file) is never approved by a token pattern: that is a reinstall or impersonation, and the console flags it.
- **Storage.** The engine keeps only SHA-256 digests of tokens and credentials, in a JSON file written atomically on every change. A malformed file stops the engine at startup.
- **Caps.** 1,000 tokens, 10,000 hosts, 1,000 hosts pending at once.
- **API.** `GET /api/enroll` returns tokens (never their secret) and hosts. The write routes need an API token even on loopback. Every write is logged as `[API] WRITE enroll …` with the `by` the console attributes, and enrollments as `[ENROLL] …`.

### Ingest TLS (encryption in transit)

The shared token authenticates the sender but does not encrypt the channel: with `-addr 0.0.0.0:7777` the feed travels in clear text and carries sensitive host data (users, command lines). For remote-sensor deployments the ingest speaks native TLS — standard library only, no extra dependencies:

```bash
# engine: wrap the NDJSON listener in TLS (both flags together or neither)
sf-engine -addr 0.0.0.0:7777 -ingest-cert /etc/sf/ingest.pem -ingest-key /etc/sf/ingest-key.pem -token 'pick-a-long-random-secret'

# sensor: verify the engine against your CA and stream over the encrypted channel
collector -source suricata -observer IDS-01 -file /path/to/eve.json -addr engine.example:7777 -tls-ca /etc/sf/ingest-ca.pem # SF_INGEST_TOKEN in env
security-sensor.exe --addr engine.example:7777 --tls-ca /etc/sf/ingest-ca.pem --token 'pick-a-long-random-secret' # Rust binary
```

The installed `sf-sensor` launcher invokes the PowerShell Sysmon path; it does not accept Rust TLS flags. Use that path on loopback. Remote TLS collection uses the Rust binary or the SOC collector.

Behavior and failure modes:

- The certificate/key pair is loaded **at startup, before the bind**: a wrong path, a missing file or a mismatched pair aborts the engine with an error naming the file — a half-encrypted feed never serves traffic. Passing only one of the two flags is a startup error too (`pass both or neither`).
- TLS 1.2 is the minimum negotiated version.
- `collector -tls` verifies the engine's certificate chain against the `-tls-ca` PEM file (self-signed lab deployments pass their own CA; production deployments can use a system-trusted CA by omitting `-tls-ca`). There is deliberately **no skip-verification mode**: an encrypted channel to an unauthenticated endpoint would protect the feed from nobody. The certificate must match the hostname/IP the sensor dials (e.g. a self-signed cert needs `subjectAltName=IP:127.0.0.1` for loopback tests).
- A plain-TCP sensor dialing a TLS port fails loudly and ingests nothing, and a TLS sensor dialing a plain port fails the handshake the same way — mismatched deployments are visible, not silent.
- TLS composes with the shared-token AUTH handshake (the token travels encrypted). For untrusted networks use both layers: TLS encrypts the channel, the token authenticates the sender. The startup banner reports `ingest TLS: ENABLED (cert ...)` so the state is visible at a glance.

A lab-grade certificate (self-signed, valid for the loopback IP, usable directly as its own trust anchor):

```bash
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 \
  -keyout ingest-key.pem -out ingest.pem -days 30 -nodes -subj "/CN=ingest-lab" \
  -addext "subjectAltName=IP:127.0.0.1" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,digitalSignature,keyCertSign" \
  -addext "extendedKeyUsage=serverAuth"
```

**Rotating certificates without downtime.** The engine re-reads the `-ingest-cert`/`-ingest-key` pair whenever the modification time of either file changes — no restart, no signal (the product is Windows-first and SIGHUP does not exist there). Replace the PEM files in place and the NEXT connection is wrapped with the new certificate; connections already established keep the handshake they were born with. Failure semantics are asymmetric on purpose: the first load at startup is fail-loud, but a failed REload (truncated file caught mid-copy, mismatched pair) keeps the current certificate serving and reports through the log line `ingest TLS: reload failed: keeping current certificate (reloads=N, reload_errors=N)` — a broken rotation can never degrade an encrypted channel, it just leaves it on the previous cert until the files are fixed. mtime is the change signal: a replacement that preserves the original timestamps is not detected (touch the files to force it). Sensors that pin the OLD CA in `-ca` are rejected after the rotation — redeploy them with the new CA, the same way the shared token uses its two-token rotation window.

The scripted path covering all of the above lives in `scripts/dev-tests/smoke_ingest_tls.sh` (seven scenarios: round trip, plain-vs-TLS rejection, wrong-CA rejection, TLS+token, half-set flags, missing cert, hot rotation). The Rust sensor (`sf-sensor`) speaks the same scheme with `--tls-ca <ca.pem>` (or the `SF_INGEST_CA` environment variable): every (re)connection is upgraded to TLS and the engine's certificate must chain to the given bundle — pinned CA only, no skip-verification mode, and no relay needed anymore. The host part of `--addr` is the server name the certificate is validated against (IP-SAN certificates work; the handshake phase is bounded by the same 10 s deadline as AUTH). After an engine certificate rotation a sensor pinned to the old CA is rejected exactly like its Go siblings — redeploy it with the new CA bundle.

---

## Part 4: Alert delivery

### Alert webhook (SIEM/SOAR connector)


The engine can push every raised alert as JSON to an external HTTP collector — a SIEM, a SOAR playbook, a chat-ops relay:

```bash
bin/engine -webhook http://siem.internal:8080/ingest
```

Delivery is asynchronous and bounded: alerts queue up to 512 frames, a single worker POSTs them with up to three attempts (transport errors, 429 and 5xx retry; other 4xx fail fast) and a slow or down receiver never blocks detection — saturated deliveries are counted as dropped instead. The payload is the same structured alert the console and the JSON log line carry, so receivers speak one format. When the connector is active, the console header shows a delivery chip (`webhook N / err / desc`) fed by the same counters `/api/stats` exposes, so a silently down SIEM is visible at a glance.

**Outbound auth.** In shared networks the receiver should be able to verify who is POSTing — and a leaked URL alone must not be enough to inject alerts into your SIEM. Add a Bearer token, sent on every delivery (retries included):

```bash
bin/engine -webhook http://siem.internal:8080/ingest \
           -webhook-token 'pick-another-long-secret'
# or:  export SF_WEBHOOK_TOKEN=...  (flag wins)
```

The receiver then validates the `Authorization: Bearer` header, so a receiver reachable from more than the engine's host can reject unauthenticated or spoofed posts instead of ingesting fake alerts into the SIEM. Per-rule `actions.webhook` entries keep their own independent `secret` config (see [Rule actions](#rule-actions)); when both are set the per-action secret applies to that action only and the global token to the engine-level connector. A webhook running without any token prints a startup reminder listing the flag and the env var.

### SIEM sinks (Elasticsearch / Splunk)


For teams that run their detections straight into a SIEM platform — no relay endpoint of their own to build — the engine ships native sinks for Elasticsearch and Splunk:

```bash
# Elasticsearch: alerts bulk-indexed into a daily index
bin/engine -elastic http://elastic.internal:9200 \
           -elastic-api-key 'base64-of-your-api-key'      # or SF_ELASTIC_API_KEY

# Splunk: alerts POSTed as HEC events to the collector
bin/engine -splunk https://splunk.internal:8088 \
           -splunk-token 'your-hec-ingestion-token'       # or SF_SPLUNK_TOKEN
```

Both sinks run in parallel with the webhook and share its delivery discipline: a bounded 512-alert queue, a single worker, three attempts with linear backoff, transport errors / 429 / 5xx retried and everything else failed fast — a slow platform never stalls detection, and every sent / failed / dropped alert is counted per platform in `/api/stats` (`elastic_sent` / `elastic_failed` / `elastic_dropped`, `splunk_*`) and as `sf_elastic_*_total` / `sf_splunk_*_total` in `/metrics`. The example endpoints spell their scheme on purpose: both credentials travel in headers (`Authorization: ApiKey`, `Authorization: Splunk`), so an `http://` endpoint leaks no secret — but the alert bodies themselves cross the wire in the clear, which is fine for a trusted lab LAN and is exactly why anything routed over a network you do not control should be `https://`.

The Elasticsearch sink speaks the real Bulk API: NDJSON meta/doc pairs, `application/x-ndjson`, `Authorization: ApiKey`, one request per batch (up to 64 alerts or one flush window). Documents land in `<index>-YYYY.MM.DD` (UTC, `-elastic-index` to change the prefix, default `sf-alerts`) so retention follows the operator's index lifecycle instead of a single ever-growing index — and each document carries the alert ID as its `_id`, which makes retries idempotent: an ambiguous transport failure re-indexes the same document instead of duplicating it. The bulk answer is always parsed, because a 200 can still carry per-item rejections (mapping errors count as failed immediately, 429/5xx items are retried alone).

The Splunk sink speaks the HTTP Event Collector: one event per POST to `/services/collector/event` with `Authorization: Splunk <token>`, the full alert as the event body, and the alert's `time` (epoch seconds), `host`, `source` and `sourcetype` (`sf:alert`) at HEC level; `rule_id`, `severity`, `host` and `user` also travel as indexed `fields` so Splunk admins can search and alert on them without parsing the payload. Success requires both an HTTP 2xx AND a zero ack code — HEC reports rejected events as 200-with-code, and those are permanent failures, not retries.

Delivery semantics are at-least-once on both paths (the Elasticsearch `_id` makes them effectively deduplicated; HEC has no client-side event key, so downstream dedup can key on the alert `id` every event carries). The end-to-end delivery contract — wire shapes, auth enforcement, negative control and wrong-credential visibility — is pinned by `scripts/dev-tests/e2e_siem.sh` with its labeled lab receivers.

### External notifications (Slack, Telegram, email, ntfy)


The webhook speaks JSON to machines; `-notify` speaks human to the on-call. One YAML config file arms any combination of chat and mail channels, and every raised alert — the same stream the webhook and the console see — fans out to each channel without ever blocking detection:

```bash
bin/engine -notify /etc/bluetardigrade/notify.yaml
```

On a Windows install the launchers arm it for you: `sf-start`, `sf-console` and `start-engine` always pass `-notify tools\config\notify.yaml` to the engine. A file that does not exist yet means no channels: create them from the console (**Ajustes → Avisos externos**) or copy `notify.example.yaml` from the repository root and fill it in. `sf-engine doctor` validates the file — with the same fail-loud loader the engine uses, without sending anything and without disclosing secrets — so a wrong channel is named before the engine ever refuses to start on it.

```yaml
console_url: https://soc.corp.example   # optional: every message links to its alert in the console
channels:
  - type: slack
    name: soc-slack              # label for stats/metrics; defaults to the type
    url: https://hooks.slack.com/services/T000/B000/XXXX
    min_severity: high           # optional floor: info < low < medium < high < critical
  - type: telegram
    token_env: SF_TG_BOT_TOKEN   # secrets resolve from the environment (literal token also accepted)
    chat_id: "-100123456789"
  - type: email
    server: smtp.internal:587
    from: sf-alerts@corp.example
    to: ["soc@corp.example", "oncall@corp.example"]
    username_env: SF_SMTP_USER
    password_env: SF_SMTP_PASS
    starttls: true               # the default: the engine refuses to downgrade to cleartext
  - type: ntfy                   # phone push through an ntfy server (https://ntfy.sh or self-hosted)
    url: https://ntfy.corp.example
    topic: soc-alerts            # the phone's ntfy app subscribes to it
    token_env: SF_NTFY_TOKEN     # optional access token (Authorization: Bearer)
```

**Editing from the console.** With `-api-write`, administrators manage the channels in **Ajustes → Avisos externos**: add, edit and remove channels, set each minimum severity and the console address, and save — the engine validates the list with the loader's own rules, commits the file atomically (0600) and swaps the running channels in without a restart (the old ones drain what they had queued). **Enviar prueba** sends a message plainly marked as a test to one channel or to all and shows each channel's answer. Secrets are write-only: a Slack hook URL, a Telegram or ntfy token and an SMTP password are never read back (the console shows «guardado»); an empty field keeps the stored value of the channel with the same name, and a value in `*_env` replaces it. A file edited by hand after the engine started refuses console saves with 409 until the engine is restarted. API: `GET`/`PUT /api/settings/notify` and `POST /api/notify/test`.

**ntfy** publishes JSON to the server root: the title is `[SEVERITY] rule @ host`, the priority follows the severity (critical 5 — rings through do-not-disturb profiles that honour urgent — down to info 1), and with `console_url` a tap on the notification opens the alert. With `console_url`, Slack, Telegram and email messages also end with the alert's link (`<console_url>/alertas?alert=<id>`; links delivered before in the `/?view=alertas&alert=<id>` form still open the alert, through the console's redirect).

Delivery follows the same discipline as the SIEM webhook: one bounded queue (256) and worker per channel, three attempts with linear backoff (transport errors, 429 and 5xx retry; definitive 4xx fail fast), and a dead channel never touches detection — its frames are counted instead. Every channel reports `sent` / `failed` / `dropped` / `filtered` on `/api/stats` (`notify_channels`) and as the labeled families `sf_notify_*_total{channel=...}` on `/metrics`; `filtered` is the operator-configured silence of a `min_severity` floor, reported as data rather than hidden.

Email transport is deliberate about plaintext: STARTTLS defaults to **on** and a relay that does not offer it is a loud startup-and-delivery refusal, not a silent downgrade; AUTH PLAIN never sends credentials over an unencrypted connection (the net/smtp loopback exception is what makes local relays testable). Chat message bodies carry the rendered human line `[SEVERITY] rule @ host — summary`; email additionally carries the full structured alert in the body so the mailbox doubles as a forensic record. The config loader is fail-loud at startup (unknown channel type, missing endpoint, unresolved secret env var, duplicate names, more than 8 channels, file above 4 MiB all stop the engine; an explicit `channels: []` is accepted — it is what the console writes when the last channel goes), because a notification channel that silently never fires is a silent control. The same deliberateness has a boundary the operator should know: the loader accepts `http://` for Slack and Telegram endpoints (self-hosted relays and lab LANs are legitimate), but a Slack hook URL *is* the credential and the Telegram token travels inside the request path — on any network you do not control, keep both on `https://` (their public defaults already are) so the secret never crosses the wire in cleartext.

---

## Part 5: Noise control, triage and reports

### Alert suppressions (operator allowlist)


Maintenance windows and accepted exceptions happen: sometimes an alert is correct and still unwanted. `suppressions.yaml` (see `suppressions.example.yaml` for the annotated format) silences a rule, a host, or a rule+host pair, with optional RFC 3339 expiration. The full operator guide to alert noise — dedup semantics, suppression recipes, correlation volume, receiver-side filtering and the pipeline's abuse-resistance caps — lives in [`false-positive-control.md`](false-positive-control.md):

```yaml
- rule_id: vss-delete
  host: LAB-WKS-01
  reason: "approved change window INC-1234 (backup migration)"
  expires: 2026-10-05T06:00:00Z
```

Point the engine at it with `-suppressions <path>` (default `./suppressions.yaml`, falling back to the install root like the rules directory). The file hot-reloads on the same 15 s ticker as rules and sequences: editing it is enough, no restart. Semantics worth knowing:

- A suppressed hit raises NO alert, does NOT reach the webhook, and does NOT feed the kill-chain correlator — a host with a silenced rule is treated as being in an accepted state. Each suppressed hit is logged as `[SUPPRESS] rule=<id> host=<host>`, never silently.
- An entry without `expires` stays active until you remove it; expired entries stop matching on their own.
- A malformed file is FATAL at startup (a typo must not disable a control you believe is armed) and rejected — keeping the previous set — on hot reload, loudly.
- The live set is observable at `GET /api/suppressions` and counted in `/api/stats` (`suppressions_active`).
- **API writes are opt-in**: an engine started with `-api-write` (or `SF_API_WRITE=1`) also answers `POST /api/suppressions` (add/update one entry, keyed by the rule_id+host pair) and `DELETE /api/suppressions?rule_id=…&host=…` (exact-pair removal, `404` when nothing matched). Writes go through the same validation as the YAML loader, land on the file atomically (temp + rename, preserving its mode) and are loaded back immediately — the file stays the single source of truth, so hand edits and API edits never diverge. Without the flag both routes answer `403` naming it; beyond loopback, arming is refused at startup unless `-api-token` is set. Every write logs an audit line (`WRITE suppressions add rule=… host=… by=api`) with control characters %XX-escaped, so a hostile request cannot forge engine-log lines. Hard caps shared by the API and the YAML loader bound one hostile or careless request: fields (`rule_id` 128, `host` 253, `reason` 2000 characters), 8 KiB per request body and 1000 entries per file (hand edits of the file are not capped — you already hold the pen). Contract details: [`api/openapi.yaml`](api/openapi.yaml).
- **Conditional entries (`when`, §2.3)** narrow a suppression to events whose fields match EVERY condition — the "suppress this exactly" case: one noisy invocation of an otherwise useful rule. Conditions use the SAME operators the rule engine evaluates (`eq`, `neq`, `contains`, `contains_any`, `startswith`, `endswith`, `regex`, `in`, `not_in`, `gt`, `lt` and the case-insensitive `i*` variants), so what a condition means is defined in exactly one place:

  ```yaml
  - rule_id: f0de8115-78c7-4ebd-add3-a1ac994d6a1c   # clipboard read
    host: DESKTOP-1T9I3SH
    when:
      - field: process.command_line
        operator: eq
        value: 'powershell.exe -NoProfile -NonInteractive -Command "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw"'
    reason: asistente de desarrollo que lee el portapapeles
  ```

  A different `Get-Clipboard` command line keeps firing. Caps: 8 conditions per entry, field 128 and value 2000 characters, value lists up to 16 items; an unknown operator or a bad regex fails the load LOUDLY (the same standard as a rule). An event without the field never matches a condition on it. **Where conditions apply:** they are evaluated where the triggering event exists — rule hits, threat-intel matches and baseline novelties. Aggregated alerts (kill-chain completions, beaconing, volumetric) carry no single event, so a conditional entry never silences one; the failure direction is an alert you still see, never a lost signal. Unconditional entries keep silencing aggregates exactly as before.

### Alert triage (lifecycle)


Detecting is only half of the job — the other half is working the queue. Every alert carries a unique engine-assigned `id`, and the operator triage state travels with it:

```bash
# acknowledge an alert, with an optional note
curl -X POST http://127.0.0.1:7778/api/alerts/<id>/status \
  -H 'Content-Type: application/json' \
  -d '{"status":"acknowledged","note":"visto, investigando","by":"ana"}'

# close it, reopen it ("new"), same endpoint — statuses: new, acknowledged, closed

# record the verdict with the close: WHAT the alert was
curl -X POST http://127.0.0.1:7778/api/alerts/<id>/status \
  -H 'Content-Type: application/json' \
  -d '{"status":"closed","decision":"false_positive","note":"tarea programada","by":"ana"}'
```

The `decision` field is the operator's verdict: `false_positive` (benign — the rule fired on activity it does not exist to catch), `authorized_activity` (real but sanctioned: a pentest window, a change ticket) or `confirmed_incident`. It is optional and carries no workflow coupling — it may be recorded on any status, before or with the close. The POST body is the FULL triage record, never a partial patch: omitting `decision` (or `note`, or `by`) clears it. The verdict feeds the triage flow's «falso positivo» state in the console and the `false_positive_pct` of the [noise report](#soc-reports-and-noise-rep-1) — the real per-rule false-positive rate, no longer a proxy.

Besides the record the request sends, the store keeps the two moments the [SLA](#sla-targets-and-compliance) measures: `first_response_at`, the first time the alert left `new` (acknowledged or closed), which never moves again — not even across a reopen — and `closed_at`, the moment it was closed, which stays put while the alert remains closed (a new note or verdict on a closed alert is not a second close) and is cleared by a reopen. Neither comes from the request body. A file written by an engine that did not keep them loads with both derived from the status and its `at`: an acknowledged or closed record takes `at` as its first response, a closed one as its close too. An alert acknowledged and later closed under the old engine therefore shows its close as its first response — a response time that can only be overstated, never flattered.

`GET /api/alerts` merges the current status into every alert (`status`, `decision`, `status_note`, `status_by`, `status_at`, `first_response_at`, `closed_at`), a `alert_lifecycle` SSE frame announces each decision live with the whole record, and the web console renders the status chips plus the reconocer/cerrar/reabrir actions in the alert panel (the write goes console → same-origin Next.js proxy → engine; the API token stays on the server). The API token gates the write endpoint exactly like every read endpoint.

Statuses persist across engine restarts with `-lifecycle <file>` (default `./alert-lifecycle.json`, falling back to the install root; `-lifecycle ""` keeps them in memory only). The file is written atomically on every decision and is FATAL to load if malformed — the same fail-loud standard as suppressions: triage work silently resetting to "new" would be a lie. One honest note on restarts: without `-store` the alert ring is in-memory, so after a restart the file preserves the audit record while the alerts it refers to are gone. With the SQLite store attached, alerts are served from the persisted history after a restart (see [Persistent storage](#persistent-storage-sqlite-opt-in)), so alert and lifecycle persist together and the triage status stays visible end to end.

### Incidents (cases)

An incident groups related alerts into one case with a title, severity,
status (`open`, `investigating`, `contained`, `closed`), an owner, the
affected hosts and a timeline. Every change (creation, status, severity,
owner, alerts added, analyst notes) is appended to the timeline, so the
case carries its own audit trail.

- API: `GET/POST /api/incidents`, `GET/PATCH /api/incidents/{id}`,
  `POST /api/incidents/{id}/alerts`, `POST /api/incidents/{id}/notes`.
  Each change is broadcast as an `incident` SSE frame.
- Persistence: `-incidents ./incidents.json` (the default, resolved like
  `-lifecycle`), written atomically on every change; empty keeps cases in
  memory. A malformed file stops the engine at startup instead of
  silently dropping cases.
- Like alert triage, incidents are operator workflow and do not need
  `-api-write`; they sit behind the same bearer token and same-origin
  write guard.
- Report export: the incident page downloads the case as Markdown (for
  a ticket or a wiki) or as a self-contained printable HTML page with
  the metadata, summary, ATT&CK techniques, case alerts, entity graph
  and timeline (open it and print to get a PDF). Both are built in the
  browser from what the console holds; alerts that already left the
  live window are counted, not invented.

### SOC reports and noise (REP-1)

The engine computes SOC reports on demand as read-only aggregations of
records it already holds — no new capture, no side effects. With the
SQLite store attached (`-store`) a report reads the full retention
window; without it, the in-memory rings (last 1000 events / 256
alerts), and the answer says so: every report carries `source: "ring"`
plus `oldest_record`, so a consumer can see whether the requested
window is actually covered before trusting the numbers. A scan capped
at 10000 records flags `truncated` instead of failing silently.

The catalog (`GET /api/reports`) lists the kinds this engine can
compute today and appears only with what is computable: `executive`,
`incident`, `fleet` (coverage) and `soc` (activity). One report comes
from `GET /api/reports/{kind}`: `window` accepts `24h`, `7d`, `30d` or
any positive duration within the kind's bounds (1h to 30d, default
7d) — except the `incident` kind, which takes `?id=` (16 hex) instead
because a case bundle is point in time; alert ids the engine can no
longer resolve stay listed with `found: false` rather than dropped.
`format=csv` reuses the export endpoints' spreadsheet formula
escaping; JSON is the default. All three routes are bearer-gated like
every other `/api/*` read.

**Coverage and the previous period.** Every window report (`executive`,
`fleet`, `soc`) carries a `coverage` block that says how far back the
data really reaches: `data_from` is the instant from which the source
holds every record it received — with `-store`, the earliest reception
the store still holds (retention prunes by reception time, so
everything after it is there); without it, the engine start while the
in-memory ring has dropped nothing, and the oldest record the ring
still holds once it has. `complete` is true only when `data_from` is at
or before the window start: a 30-day report over a store that keeps 72
hours answers `complete: false` with a `reason` naming both instants,
instead of presenting three days as a month. `oldest_record` is the
oldest record held. The alert reports add `triage_complete`: false
when the answers behind some of the window's alerts may be lost (a
memory-only lifecycle that restarted after the window start, or a
lifecycle store at its 10000-record cap), which makes response times
and SLA figures partial. The engine's own downtime is not visible to
any of this.

The `executive` and `soc` reports also carry `previous`: the same key
figures for the window immediately before, of the same length
(executive: alerts, critical plus high, hosts affected, respond and
close compliance, breaches; SOC: alerts created, time to acknowledge
and to close, the overall SLA row and its breaches). The comparison is
made only when it is honest: `available: false` with a `reason` when
the data does not reach back that far, when either window's scan hit
the 10000-record cap or when the triage history behind it is partial.
A comparison is never filled in with zeros. Next to every `reason`
a `cause` code (`no_records`, `data_starts_later`, `current_truncated`,
`previous_truncated`, `not_read`, `triage_memory_only`,
`triage_capped`; `triage_cause` for the triage flag) lets a console say
it in its own language.

`GET /api/noise` is the tuning companion: the processes (grouped by
executable image, case-insensitive), DNS domains (by queried name) and
rules (by id) that most generate events or alerts over `window`
(default 24h, 15m to 30d), `limit` entries per top list (default 10,
max 50), fleet-wide by default and narrowed to one machine with
`host=`. Each rule row carries its triage overlay — today
`closed_pct`/`acknowledged_pct` over the rule's alerts, the honest
proxy until a triage decision field exists; the JSON names exactly
what it measures. It answers JSON only because the console renders it
and adds the tuning buttons (known software, suppressions).

### SLA targets and compliance

The SOC commits to two times per alert severity, both measured from the
alert's own `timestamp` (the engine clock at detection): **respond**,
until the alert first leaves `new` (acknowledged or closed — the
lifecycle's `first_response_at`), and **close**, until it is closed
(`closed_at`). Informational alerts are not measured. Without `-sla` the
engine applies these defaults:

| Severity | Respond | Close |
|----------|---------|-------|
| critical | 15m | 4h |
| high | 1h | 24h |
| medium | 4h | 72h |
| low | 24h | 168h |

`-sla <file>` changes any of the four severities; the ones the file
leaves out keep their default. [`sla.example.yaml`](../sla.example.yaml)
spells out the defaults, so a copy changes nothing until it is edited:

```yaml
version: 1
targets:
  critical: {respond: 10m, close: 2h}
  high:     {respond: 30m, close: 12h}
```

Values are durations (`90s`, `15m`, `4h`, `7d`); each listed severity
needs both, `respond` can never be longer than `close`, and no target
goes beyond a year. The file is read once at startup and every mistake
— a missing file, an unknown key or severity, an `info` entry, a value
that is not a positive duration — stops the engine with the reason:
compliance figures measured against a silently different policy would
be worse than none. The startup log prints the targets in use.

**Compliance in the SOC report.** `GET /api/reports/soc` carries an
`sla` section: the targets in use (`source: default` or `file`), one
row per severity plus an `overall` row, and the overdue alerts. Every
measured alert of the window lands in exactly one respond bucket —
`responded_in_time`, `responded_late`, `waiting_past_target` (never
answered and already older than its target as of the report, `as_of`)
or `waiting_within_target` — and in exactly one close bucket —
`closed_in_time`, `closed_late`, `open_past_target`,
`open_within_target` — so each row adds up to its `alerts`.
`respond_compliance_pct` is answered in time / (answered + still
waiting past the target): an alert that already missed its target
counts against compliance before anyone touches it, and the ones still
within their target are pending, not counted. The same goes for
`close_compliance_pct`. With nothing measured both are `null`, never a
0 or a 100 that nothing supports. `not_measured` counts the window's
informational alerts, `breached` the distinct alerts that missed at
least one target, and `overdue` lists the oldest 20 alerts past a
target right now (`overdue_total` counts all of them) with the target
they are past (`respond` while never answered, `close` otherwise), when
it fell due and by how much. The CSV keeps its four day columns and
appends the SLA rows in `sla_` columns of their own.

**The headline in the executive report.** `GET /api/reports/executive`
condenses the same measurement into `sla`: the targets, how many alerts
were measured, the overall respond and close compliance, `breached`
(distinct alerts that missed a target) and `overdue_now`, next to
`critical_high` (critical plus high alerts of the window). Its CSV
appends these metrics, the coverage and the previous period after the
original rows, whose positions never move.

Two limits are stated, not hidden: the measurement rests on the
lifecycle file (`-lifecycle`), so a memory-only lifecycle forgets every
answer at restart, and an alert acknowledged and closed under an engine
older than the response pair counts its close as its first response.

### Scheduled reports (REP-2)

`-report-schedule` writes the executive report on its own, at a local
time of day or of the week:

```bash
sf-engine -report-schedule daily@07:30            # every day at 07:30, over the last 24 h
sf-engine -report-schedule weekly@mon@08:00 \
          -report-dir /srv/soc/reports            # Mondays at 08:00, over the last 7 days
```

Each run builds exactly what `GET /api/reports/executive` would serve
for the day or week that ends at the due time — the SLA headline, the
coverage and the previous period included — and writes two files into
`-report-dir` (default `data/reports`, created `0700`), named after the
due time in local time: `executive-YYYYMMDD-HHMM.md`, a document for
people in the console's language, and `executive-YYYYMMDD-HHMM.json`,
the report itself. Both are written atomically with mode `0600`, and an
existing file is never overwritten. Rule names and other text that
comes from events go through the same spreadsheet formula escaping as
the CSV exports, plus a Markdown escape.

Every run, failed ones included, appends one line to
`<dir>/reports-audit.jsonl`:

```json
{"ts":"2026-12-17T06:30:01Z","kind":"executive","due":"2026-12-17T06:30:00Z",
 "window":{"preset":"24h","from":"2026-12-16T06:30:00Z","until":"2026-12-17T06:30:00Z"},
 "trigger":"schedule",
 "files":[{"name":"executive-20261217-0730.md","sha256":"…","bytes":2154},
          {"name":"executive-20261217-0730.json","sha256":"…","bytes":4810}],
 "notified":[{"name":"soc-slack","type":"slack","ok":true}]}
```

With `-notify` channels configured, a run that wrote its files sends
every channel a short plain-text summary — period, alerts and critical
plus high against the previous period, the SLA headline and the
coverage — with the link `<console_url>/informes?vista=ejecutivo` when
the notify file sets `console_url`. The summary is not an alert: it
reaches every channel whatever its `min_severity`, does not move the
alert counters, and its per-channel outcome is what the audit line's
`notified` records. A run whose report could not be built or written
announces nothing and records the `error`.

The schedule follows the engine's local clock, daylight saving
included. Runs missed while the engine was down are not made up: the
startup log prints the next due time, and a due time found more than
ten minutes in the past after a suspension is logged as missed and
skipped. The schedule needs the API (`-api 0` with a schedule stops
the engine): the report reads the alert data the API holds.

`GET /api/reports/scheduled` lists the schedule, its `next_run` and the
files the scheduler wrote, newest first, each with its size, its
sha256 computed from the bytes on disk and `intact: false` if those no
longer match the hash the audit line recorded.
`GET /api/reports/scheduled/{name}` downloads one, as an attachment,
with the sha256 in `X-SF-SHA256`. Only names the audit log records are
served, a name never leads out of the directory (anything else is a
`404`), and an altered file answers `409` instead of being passed off
as the report. With the schedule off the files of earlier runs stay
available; with none, both routes answer `501`. A scheduled report
covers the whole engine, so an account limited to host groups gets
`403`. Old reports are not purged: remove them by hand when the
directory grows.

### Console accounts, roles and audit

By default the console has no accounts: on loopback, or behind
`CONSOLE_ACCESS_TOKEN` (any user name, the token as password), whoever
gets in acts as administrator. That stays unchanged unless
`CONSOLE_USERS_FILE` points at a users file. With the shared token the
name is whatever each person types at sign-in: the audit keeps it, marks
the entry `mode: "token"`, and Ajustes > Auditoría shows it as a
declared name, never as a verified author. Personal accounts are the
only way to know who did what; the Windows launcher offers to create the
first one and always writes the audit (`data\console-audit.jsonl`).

- Windows: `sf-console -AddUser ana -Role analyst` creates an account
  (the role defaults to `admin`) or resets the password and role of an
  existing one; `sf-console -RemoveUser ana` removes one. Both write
  `tools\config\console-users.json`, which the launcher passes to the
  console. While there is no account, `sf-start` offers to
  create the administrator account first; declining is remembered in
  `tools\config\no-console-accounts` (delete it to be asked again).
  `sf-console -SetGroups ana -Groups madrid,servidores` limits an
  account to host groups (`-Groups none` lifts the limit), and
  `-AddUser` takes `-Groups` too (see "Access by host group").
  The first account only takes effect after restarting a console that
  was already running (`sf-stop`, then `sf-start`); later changes are
  picked up on their own.
- File: JSON `{"users": [{"user": "ana", "role": "analyst",
  "password": "pbkdf2-sha256$..."}]}`. Elsewhere, manage it with
  `node scripts/console-user.mjs --file <path> <user> <admin|analyst|viewer>`
  (or `--remove <user>`, `--reset-mfa <user>`,
  `--require-mfa <roles|none>`, `--groups <user> <groups|none>`, each
  after `--file <path>`) from
  `web/console`. A new password keeps the account's second step and
  cancels a pending forced change: whoever typed it chose it. It asks for
  the password (at least 12 characters, not echoed) and stores only its
  PBKDF2-SHA256 hash, replacing the file in one rename. Without `--file`
  it prints the entry instead. The console re-reads the file when it
  changes. Removing the last account is refused: an empty file locks
  the console, so going back to no accounts means deleting the file.
- With accounts (or the shared token), the browser gets a sign-in page
  at `/login` and a session: a random cookie (`sf_session`, HttpOnly,
  SameSite=Strict, Secure over HTTPS) that ends with the browser, after
  30 minutes without activity (`CONSOLE_SESSION_IDLE_MINUTES`) or after
  12 hours whatever the activity (`CONSOLE_SESSION_MAX_HOURS`).
  Sessions live in the console's memory: restarting it signs everyone
  out. Changing an account's password, role or host groups, removing it,
  or rotating the shared token ends its open sessions. **Cerrar sesión** in the
  session panel (the account chip) signs out. A page opened without a
  session goes to `/login` and back to where it was heading after
  signing in; an open console whose session ends returns to the
  sign-in page on its next poll. Scripts keep sending HTTP Basic
  credentials on each request. The shared token no longer bypasses
  the accounts. A file that is configured but missing, empty or
  malformed locks the console instead of opening it, and the sign-in
  page says why. Put TLS in front when the console leaves the machine;
  behind it the console sends HSTS.
- Domain accounts (AD-7, optional): with `CONSOLE_DOMAIN_AUTH=1` and a
  users file, the sign-in page offers **Cuenta local** and **Cuenta del
  dominio**. A domain sign-in is checked by the engine's
  `POST /api/auth/domain` (armed with `-domain-auth`, see
  `domain-auth.example.yaml`): an LDAPS bind as the user, and the AD
  groups give the console role. The console calls it server side with
  the bridge token (`SF_API_TOKEN`); it is not on the browser's write
  list. The session opens like a local one under the name
  `DOMINIO\usuario` (the `domain` label of the engine's config,
  uppercased), which no users-file account can carry, so it is
  attributed and audited (`/login/dominio`) without ever reaching a
  local account of the same name. The directory owns its password and
  second step: **Cambiar contraseña** and **Verificación en dos pasos**
  do not apply, and a role the users file asks a second step of
  (`mfa_required`) is refused for domain sign-in rather than opened
  with one factor. Turning `CONSOLE_DOMAIN_AUTH` off ends every domain
  session. Local accounts stay as the fallback: a domain controller that
  does not answer never locks the administrators out. On Windows,
  `tools\config\domain-auth.yaml` arms both halves: `sf-start` passes
  `-domain-auth` to the engine and turns the switch on in the console.
- Accounts from the console: administrators manage them in **Ajustes →
  Cuentas**. They can create an account, change its role, disable or
  enable it, reset its password, remove its second step or delete it.
  A new account or a reset gets a temporary password, shown once to the
  administrator. Its owner must choose their own at the next sign-in,
  after the second step if the account has one, before any session
  opens. A reset keeps the account's second step. Disabling an account,
  or changing its role or password, ends its open sessions; a disabled
  account answers like a wrong password. Two rules keep the console
  reachable: an administrator does not change their own account there
  (their own password and second step have their pages, and the
  terminal covers the rest), and no change may leave the console
  without an enabled administrator. Every action, allowed or refused, is
  audited with the account it targeted. In the file these are the
  per-account fields `"disabled": true` and `"must_change": true`.
  Anyone signed in with an account can change their own password from
  the session panel (**Cambiar contraseña**: the current one, then the
  new one twice). It must have at least 12 characters and differ from
  the current one; their other sessions end and this one carries on.
- Two-step sign-in (TOTP, optional per account): in the session panel,
  **Verificación en dos pasos → Activar** shows a QR code, and the key
  typed out, for any authenticator app (RFC 6238: 6 digits, 30 seconds).
  The code the app then shows confirms it, and the console hands over
  10 single-use recovery codes, shown once and stored hashed. From then
  on the account signs in with its password and a code, or a recovery
  code instead of the code. The same page makes new recovery codes or
  turns the second step off, both against a current code.
  `sf-console -RequireMfa admin,analyst` (`"mfa_required": [...]` in the
  file; `none` makes it optional again) makes it compulsory for those
  roles: an account of such a role without it is asked to set it up
  right after its password, and its open sessions end when the rule is
  set. `sf-console -ResetMfa ana` removes an account's second step (a
  lost phone); with a required role, the next sign-in sets it up again.
  Five wrong codes for an account within 15 minutes lock its second
  step for the rest of that window, and each code is accepted once.
  Accounts with the second step, or of a role that requires it, cannot
  use HTTP Basic: scripts need an account of a role without it. The
  secret sits in the users file next to the password hash, so the
  second step protects against a stolen or guessed password, not against
  a copy of the file: keep the file readable only by its owner (the
  tools write it with mode 0600). The console writes the file itself
  when an account sets up the second step or spends a recovery code, so
  the console process must be able to write it.
- Sign-in and sign-out only accept requests from the console's own page
  (host pinning plus an Origin and `Sec-Fetch-Site` check), so another
  site can neither sign the browser in to an account of its choosing
  nor sign it out.
- Roles: **viewer** reads the telemetry (events, alerts, rules, fleet,
  reports) and may dry-run rules; **analyst** also triages alerts,
  manages incidents and notes, and edits suppressions; **admin** also
  runs active response (which still asks for the operator credential)
  and is the only role that reads the platform surfaces: notification
  and Active Directory settings (`/api/settings/*`), sensor enrollment
  (`/api/enroll`), the active-response audit (`/api/respond/audit`)
  and `/metrics`. The engine proxy enforces the role on every write and
  on those reads, and refuses a cross-site request (`Sec-Fetch-Site:
  cross-site`) for reads as it does for writes: a link to
  `/api/engine/...` placed on another site answers 403. The UI shows
  the account and role in the header and a read-only banner for
  viewers.
- Sign-in attempts are bounded. With accounts, ten failures lock the
  account for five minutes. With the shared `CONSOLE_ACCESS_TOKEN`,
  ten failures from one address (or 200 in total) within five minutes
  answer 429 to new sign-ins, the right token included, until the
  window ends; open sessions keep working. The address is the one the
  reverse proxies declared in `CONSOLE_TRUSTED_PROXY_HOPS` saw; with
  none declared every attempt shares the ten, because Next keeps an
  `X-Forwarded-For` the client wrote itself.
- The kill request carries the signed-in account to the engine, which
  writes it as `account` next to `operator` in the active-response
  audit. It is attribution only and never authorizes anything.
- Host groups: an account that is not an administrator may be limited
  to some host groups; it then sees and acts on their machines only.
  See "Access by host group" below.
- Attribution: the proxy overwrites the `by` field of triage, incident
  and note writes with the account name, so the engine's timeline says
  who did it whatever the browser sent.
- Audit: with `CONSOLE_AUDIT_FILE` (the Windows launcher always sets
  `data\console-audit.jsonl`) every write sent through the proxy,
  allowed or refused, and every sign-in attempt and sign-out, is
  appended as one JSON line: time, account, role, method, path, status
  and outcome. Administrators read the latest
  entries in the session panel (click the account chip).
- Failed logins: 10 wrong passwords for an account within 5 minutes
  block it for the rest of that window, on the sign-in page and over
  HTTP Basic alike. For Basic clients, verified credentials are cached
  for 10 minutes so the slow key derivation does not run on every
  request.

### The console on a phone

The console fits a phone: the section rail becomes a bottom bar, the alert queue turns into cards that swipe right to acknowledge or left to close (a tap opens the alert, with **Reconocer** and **Cerrar** as buttons), and every section keeps working at 390 px. The old phone view's address, `/movil`, redirects to Inicio.

The console also installs as an app (web app manifest, `/manifest.webmanifest`, opening on Inicio; its id stays `/movil`, so apps installed from the old phone view keep working): in the browser menu, **Instalar aplicación** or **Añadir a pantalla de inicio**. The manifest and its icons are the only new paths reachable without a session; `/movil` itself sits behind the same sign-in as everything else.

Browsers only install apps from HTTPS (or `localhost`), and a phone reaches the console over the network, so this needs the console published beyond the server — **never to the internet**:

1. **Accounts first.** Turn on per-analyst accounts (`sf-console -AddUser`) and, for anyone who will sign in from a phone, the two-step sign-in (`sf-console -RequireMfa admin,analyst`).
2. **Reach it only from the company network or its VPN.** List the name the phones use in `CONSOLE_ALLOWED_HOSTS` (the console refuses any other `Host`) and allow the console port in the server firewall only from the VPN or office ranges. No port forwarding on the internet router.
3. **Put TLS in front.** A reverse proxy on the server (IIS with URL Rewrite, Caddy, nginx) terminates HTTPS with a certificate the phones trust (the company CA, deployed to the managed phones) and forwards to `http://127.0.0.1:3000` with `X-Forwarded-Proto: https`; the console then marks the session cookie `Secure` and sends HSTS.
4. Open `https://<name>/` on the phone, sign in, and install it.

Sessions on a phone follow the same rules as on a desktop (idle and absolute limits, sign-out, server-side revocation when the account changes). Pairing a phone with a QR code and per-device sessions are still on the roadmap.

### Host groups

Host groups name sets of machines: a site, a department, an AD OU,
servers or workstations. Equipos filters by them, and console accounts
can be limited to them (see "Access by host group").

- Where: the engine reads them from `-host-groups <file.yaml>`. The
  Windows launcher always passes `tools\config\host-groups.yaml`. A
  missing file is an empty list; a malformed one stops the engine, and
  `sf-engine doctor` names the problem. `host-groups.example.yaml` at the
  repository root shows the format.
- Membership: a machine belongs to a group when any criterion matches.
  - Host-name patterns, compared without case: `*` is any text and `?`
    one character, e.g. `pc-mad-*`.
  - Active Directory OUs: computers at the OU or under it, matched by
    account or DNS name. This needs the `-ad` connector.
  - Ingest credential names, from `sf-engine ingest-identity`.

  A machine may belong to several groups.
- Console: **Ajustes → Grupos** lists each group with its criteria and
  machines and the number of machines in no group. Administrators
  create, edit and delete groups there; the engine validates every save
  and names the group and field of a mistake. **Equipos** shows each
  machine's groups and filters by group, or by "Sin grupo".
- API: `GET /api/groups`, and `PUT /api/settings/groups` with the whole
  list. The PUT needs `-api-write`; the console only lets administrators
  send it. A hand edit of the file after the engine started is never
  overwritten: the PUT answers 409 until the engine is restarted.
- The same console change lets administrators save and test the Active
  Directory settings in Ajustes through the console's own proxy, which
  used to refuse them.

#### Access by host group

A console account can be limited to some host groups. It then sees and
acts on the machines of those groups only.

- Who: accounts of the users file that are not administrators.
  Administrators always see every machine, whatever groups they hold,
  and so do accounts without groups, the shared token and a console
  without accounts.
- Setting it: in **Ajustes → Cuentas**, the **Equipos** column has
  **Cambiar**, with one box per engine group; the new-account form has
  the same boxes. From a terminal, use `sf-console -SetGroups ana
  -Groups madrid,servidores` or `console-user.mjs --file <path> --groups
  ana madrid,servidores`. Use `none` to lift the limit. The file keeps
  `"groups": ["madrid", "servidores"]` in the account. Changing an
  account's groups ends its open sessions.
- What a limited account sees: alerts, events, the alert search,
  exports, reports, noise, Equipos, the risk list, baselines, forensic
  bundles, the response audit, suppressions and the live stream show its
  groups' machines only.
  - Dashboard totals count its machines among the records the engine
    holds in memory ("recientes de tus grupos").
  - Suppressions that apply to every machine stay listed.
  - **Ajustes → Grupos** shows only its own groups.
- Incidents: a limited account sees an incident only when **all** its
  machines are in the account's groups. An incident spanning another
  group's machines, or with no machine at all, stays with the accounts
  that see every machine.
- Writes: triage, incident changes, notes, suppressions and active
  response only reach the account's own machines.
  - An alert, incident or bundle outside its groups answers 404, as if
    it did not exist.
  - A suppression must name one of its machines: silencing a rule on
    every machine would silence it for the other groups too.
  - A new incident must start from its own alerts or machines.
- Not available to limited accounts: Active Directory (domain-wide),
  `/metrics`, enrollment and the AI analyst, because the analyst hub
  reads every machine. They answer 403, and the analyst view says why.
- Membership is decided as in Equipos (name patterns, AD OUs, ingest
  credentials) at each request. A group edited in **Ajustes → Grupos**
  applies at once, and within a minute on an open live stream. A group
  name the engine does not have matches nothing: an account whose
  groups were all deleted sees nothing, not everything.
  `sf-engine doctor` names accounts that use groups the engine does not
  have.
- How it travels: the console proxy adds the account's groups to every
  engine request in the `X-SF-Scope` header. It builds the header from
  the session, never from the browser, and the engine filters on it.
  The header only narrows: whoever holds the engine's API token can ask
  without it. The limit therefore holds only when:
  - the engine requires a token (`-api-token` / `SF_API_TOKEN`) that
    stays with the console;
  - the analyst hub requires `HUB_ACCESS_TOKEN`.

  Without them, anyone who reaches those ports on the machine sees
  everything, as before.

---

## Part 6: Detection content

### Rule tester

`POST /api/rules/test` with `{"event": {...}}` evaluates one event in the
ingest wire format against the live rule set and returns the matching
rules and the fields they matched on. Nothing is ingested, stored,
alerted, correlated or forwarded: it is a dry run for writing and tuning
rules. The console exposes it in **Detección -> Probador**.

### Detection validation (synthetic scenarios)

The `scenarios/` directory ships a detection-validation library: at
least one inert, synthetic scenario per shipped rule and per
kill-chain, plus benign scenarios in `scenarios/benign/`. A scenario is
a YAML file listing events in the exact schema the sensors send (the
same JSON field names), the ATT&CK techniques it exercises, the alerts
the engine MUST raise (`expected`) and the rules that must NOT fire on
that telemetry (`silent`). A benign scenario has only `silent` rules:
administration that looks like an attack (a `forfiles` cleanup, an
installer's Startup shortcut, a domain controller replicating), the
check against false positives. Nothing in a scenario can execute
anywhere: it is pure data, replayed over the wire into a LABORATORY
engine.

```yaml
- name: Limpieza programada con forfiles (benigno)
  id: sim-benign-forfiles-cleanup
  description: ...
  host: LAB-SIM-BENIGN-FORFILES
  silent:
  - b2c3d4e5-0004-4b04-9e04-040404040404   # forfiles as an indirect launcher
  events:
  - type: process.create
    process: {pid: 6101, name: forfiles.exe, command_line: 'forfiles /p C:\Logs /m *.log /d -30 /c "cmd /c del @path"'}
```

Every scenario event is tagged `simulation` by the loader and pinned to
a `LAB-SIM-*` host, and the engine propagates the tag to every alert
derived from simulated evidence — rule hits, kill-chain completions,
beacons, thresholds, intel matches and baseline novelties — so a
validation replay can never be mistaken for real telemetry on any
surface (console, API, webhook, SIEM).

```bash
# list the library
bin/engine scenarios list -dir ./scenarios

# replay it against a LABORATORY engine on loopback and check the alerts
bin/engine scenarios replay \
  -ingest 127.0.0.1:17777 -api http://127.0.0.1:17778

# a representative subset instead of the full battery
bin/engine scenarios replay -only sim-lsass-comsvcs,sim-chain-cf86-be62 \
  -ingest 127.0.0.1:17777 -api http://127.0.0.1:17778
```

Replay behavior and guardrails:

- the replay only accepts literal loopback addresses (ingest and API):
  pointing it at a production engine is a configuration error, not a
  warning;
- expectations are validated against the lab engine's own rules and
  sequences catalog first (`FALTA-CATALOGO` instead of false negatives
  after a rule rename);
- the synthetic host gets a per-run suffix so repeated replays stay
  clear of the engine's 60 s alert dedup (`-host-suffix none` keeps the
  exact YAML host for single replays);
- every run also adds its own suffix to the event ids (printed in the
  report header), so replaying into an engine with `-store` stores the
  new evidence instead of refusing it as an id the store already holds;
- events whose YAML declares no `timestamp` are stamped when their
  scenario is sent, keeping the order and spacing the loader gives
  them (10 ms apart; `-interval` only paces the sending); a declared
  `timestamp` is sent as written;
- the report prints one line per scenario and exits non-zero when any
  expectation does not fire (`[FALTA]`), a silent rule fires
  (`[RUIDO]`, a false positive; scenarios with silent rules are watched
  two more seconds after their expectations are met, so late alerts
  count) or the engine did not tag its alerts (`[AVISO]`).

In the console battery (Detección -> Validación) a benign scenario that
held silent reads **En silencio** and one where a silent rule fired
reads **Falso positivo**, with the rule and how often it fired; the
pass rate counts both detections and silences.

CI runs the same battery in-process (`go test ./internal/scenario/`):
every expectation must fire against the shipped pack, no silent rule
may fire, every shipped rule and chain must keep its scenario, and
every raised alert must carry the `simulation` tag. A scenario that stops detecting breaks the
build, so detection regressions cannot land silently.

### Active Directory connector (read-only)

Start the engine with `-ad <config.yaml>` (and `-store`, which holds
the snapshot — see the example file [`ad.example.yaml`](../ad.example.yaml))
and the engine periodically reads the directory over LDAPS (or plain
LDAP explicitly upgraded with StartTLS) and installs a snapshot into
SQLite:

- the transport always validates the domain controller's certificate
  against the CA file in the config: no CA file, no connector; plain
  LDAP without StartTLS does not exist in this connector;
- the bind is always the configured service account (a plain domain
  user is enough). Anonymous binds are refused by construction, and the
  account's password lives in its own file (`password_file`, a SEC-2
  envelope or legacy raw text — see below), read at
  every sync so a rotation needs no restart — it is never logged,
  returned by the API or interpolated into errors;
- users, groups, computers and OUs are read with product-literal LDAP
  filters (no operator input ever composes a filter), paged per
  RFC 2696 with a hard object cap (`max_objects`; a capped sync
  reports `truncated` on `/api/ad/status`), and the security-relevant
  attributes land as typed columns: `userAccountControl`, `pwdLastSet`,
  `lastLogonTimestamp`, `adminCount`, SPNs, supported encryption types
  and the OS;
- include/exclude OU filters prune the subtree, and every sync replaces
  the snapshot inside one transaction: readers see either the old or
  the new directory, never a half-synced mixture.

The console reads the snapshot through `GET /api/ad/status`,
`GET /api/ad/objects/{kind}` (user/group/computer/ou), and the domain
posture analysis through `GET /api/ad/posture` and
`GET /api/ad/posture/history`:

- the posture (recomputed after every completed sync) reports the
  classical defensive-audit findings — effective members of the
  privileged groups (nested membership walked through the group edges),
  stale `krbtgt` password age, unconstrained delegation, accounts
  without Kerberos pre-authentication, user accounts with an SPN and
  RC4 still allowed, past-end-of-support operating systems, inactive
  accounts, passwords that never expire, domain computers without a
  sensor (compared against the engine's own fleet) and orphaned
  `adminCount` — each with severity, affected objects and remediation
  in plain language, plus a 0-100 score with one history point per
  sync;
- the connector also watches itself: if the service account it binds
  with turns out to be an effective member of a privileged group, that
  is surfaced as a warning on `/api/ad/status` (a reader credential
  that powerful is one more secret worth protecting).

The `GET /api/ad/*` routes sit behind the same bearer gate as every
other `/api` route and answer `501` with an arming hint while the
engine runs without `-ad`. The machine-readable contract lives in
OpenAPI 3.0 at [`api/openapi.yaml`](api/openapi.yaml).

#### The service-account credential (SEC-2)

`password_file` accepts two formats:

- a **SEC-2 envelope** (recommended): one secret per file, a versioned
  JSON document `{"version":1,"created_at":"...","scheme":"...","ciphertext":"..."}`
  written by `engine secret-write <file> < pw.txt`. The secret itself
  arrives on **stdin**, never on the command line or the environment.
  PowerShell has no `<` and a Windows PowerShell 5.1 pipe turns
  non-ASCII characters into `?`, so on Windows run it through cmd:
  `cmd /c "sf-engine secret-write <file> < pw.txt"`. A UTF-8 byte-order
  mark in front of the secret is dropped and UTF-16 input is refused.
  On **Windows** the envelope is encrypted with DPAPI in the
  LOCAL_MACHINE scope (the engine runs as a service; a user-scope blob
  would break the sync the day the service account changes) — the blob
  only decrypts on the machine that produced it. On **Linux/macOS**
  (laboratory engines) the envelope is `scheme:"plain"` and the file is
  installed atomically (temp + rename + fsync) with mode `0600`; a
  plain envelope read with group/other bits set is a hard, actionable
  error, because a made-up cipher with no honest key source would be a
  worse trade than ownership enforced by the filesystem;
- the **legacy raw text** (UTF-8 with or without a byte-order mark,
  trailing newline tolerated; UTF-16 is refused with the fix), still
  accepted for lab parity. On Windows a non-encrypted credential file
  surfaces a one-line warning on `GET /api/ad/status` suggesting
  `engine secret-write` — nothing is ever rewritten behind the
  operator's back.

On Windows the filesystem ACL is the other half of the barrier (DPAPI
binds the blob to the machine, the ACL decides which local accounts may
read it): restrict the file to SYSTEM, Administrators and the engine's
service account, e.g. `icacls ad-bind.secret /inheritance:r /grant "SYSTEM:F" /grant "Administrators:F" /grant "NT SERVICE\bluetardigrade:F"`
(adjust the last principal to your service account). The secret is
never logged, never returned by the API (tests assert the absence of
the secret, its base64/hex forms and its length from every `/api/ad/*`
response) and is zeroed from memory right after each bind attempt; a
failed bind reports server and result code, never the credential.

#### Settings over the API (AD-6)

The settings the console's AD-6 screen edits live in three routes —
all admin business, so the whole family answers `403` while the engine
runs without `-api-write` (the engine's single bearer token has no
role model; arming writes IS the admin gate), and `GET`/`PUT` answer
`501` without `-ad` (feature off, the same contract as the rest of
`/api/ad`):

- `GET /api/settings/ad` — the effective configuration: server, port,
  transport, base DN, the two file paths with their presence booleans
  (contents are never served), sync interval, OU filters, safety
  valves, posture thresholds and the work-hours window. The password
  is NOT part of the document: `password_stored` says whether its SEC-2
  envelope exists, nothing more.
- `PUT /api/settings/ad` — validate, commit, hot-reload. The merged
  configuration is validated with the SAME rules the `-ad` loader
  applies (a rejected change never touches the disk); a password in
  the request goes to its own SEC-2 envelope file (never into the
  YAML, never into a log); the YAML is installed atomically
  (temp+rename+Sync, mode 0600); the live connector is hot-swapped
  synchronously inside that same serialized write (the next sync uses
  the new settings, the old loop stops in the background, and
  overlapping PUTs publish in commit order — the served connector
  always matches the committed file). The PUT response reports the
  resolved swap: `reload_pending` false and the outcome in
  `last_reload_*` (a swap that failed still applies on restart).
  Every commit leaves one audit line in the engine log listing the
  changed field names. A `-ad` file edited by hand since the engine
  loaded it refuses the PUT with `409` — reconcile the hand edit
  first; the API never clobbers it.
- `POST /api/ad/test` — the "Probar conexión" button: one bounded,
  read-only probe (same TLS transport, authenticated bind, up to 200
  sampled entries per object kind) of a candidate configuration. It
  stores nothing, answers 200 with `ok: true/false` (a failed
  CONNECTION is a successful TEST), needs `-ad`, and runs one probe at
  a time.
- File paths never come from the API: `ca_file` and `password_file` are
  changed in the `-ad` file on the engine host. A PUT or probe that names
  other paths is refused with `400` (sending the current value back
  unchanged is fine). An API path would let the API credential overwrite
  any file the engine can write, or read one and send it as a bind
  password to a server of the caller's choosing.

```bash
curl -s -X PUT "$API/api/settings/ad" \
  -H "Authorization: Bearer $SF_API_TOKEN" \
  -d '{"interval_seconds": 900, "inactive_days": 60}'
curl -s -X POST "$API/api/ad/test" \
  -H "Authorization: Bearer $SF_API_TOKEN" \
  -d '{"server": "dc01.corp.example.com", "port": 636}'
```

The machine-readable contract (including the `ADSettingsUpdate` field
list and the `ADTestResult` verdict shape) lives in
[`api/openapi.yaml`](api/openapi.yaml).

### Reputation lookups (opt-in)

Set `SF_VT_API_KEY` (VirusTotal) and/or `SF_ABUSEIPDB_API_KEY`
(AbuseIPDB) in the engine environment to enable on-demand lookups:

- `GET /api/reputation` lists the configured providers;
  `GET /api/reputation?ip=...` or `?hash=...` queries them.
- The engine never looks anything up on its own: the console asks only
  when an analyst presses **Consultar** in an alert. Public IPs go to
  both providers; the SHA-256 of a process image or written file (the
  ETW sensor and Sysmon file events carry it) goes to VirusTotal.
- Private, loopback and non-routable addresses are refused, answers are
  cached for six hours, and each provider is rate limited for its free
  tier (VirusTotal 4/min, AbuseIPDB 30/min).
- Keys are read from the environment only, never from flags (flags show
  in the process list).

### Offline threat intelligence

`-intel <dir>` (default `./intel`, resolved next to the executable like
the rules) points the engine at a folder of indicator lists that the
operator places and maintains. The engine reads them locally; it never
downloads lists or contacts a feed.

- Files: `*.txt` and `*.list` in the folder (not subfolders). The file
  name without extension is the list name, and its hits raise
  `intel-match-<name>`, so one noisy list can be suppressed on its own.
- One indicator per line; `#` and `;` start comments, and so does a
  leading `!` (AdBlock lists). Understood: IPv4 and IPv6 addresses
  (also with a port), CIDR ranges, domains (they also match every
  subdomain; also with a port), hosts-file lines
  (`0.0.0.0 bad.example.com`), URLs (the host is kept), AdBlock rules
  (`||bad.example.com^`), wildcards (`*.bad.example.com`), defanged
  indicators from reports (`bad[.]example[.]com`, `hxxps://`) and MD5 /
  SHA-1 / SHA-256 hashes. Loopback,
  unspecified, link-local and multicast addresses are skipped and
  counted per list.
- Matched fields: destination and source IP (including ranges), the
  connection or DNS domain and its parent domains, and process and file
  hashes. At most three hits per event.
- Each hit is a **high** alert naming the list, the indicator and the
  field, through the suppression gate. The same indicator on the same
  host alerts at most once every 10 minutes, so a beaconing implant
  does not raise one alert per connection.
- The folder is re-read on the `-reload-every` ticker when a file is
  added, removed or changes size or date. A file that cannot be read
  (or has a line over 4 KB) is logged and the previous lists are kept;
  the engine keeps running and retries on the next reload. Caps: 64 MB
  per file, 2 million indicators in total.
- `GET /api/intel` lists the loaded lists with their counts per kind,
  skipped lines and modification time; `/api/stats` and `/metrics`
  carry `intel_indicators`, `intel_lists` and `intel_hits`
  (`sf_intel_indicators`, `sf_intel_lists`, `sf_intel_hits_total`). The console shows it in
  **Detección -> Inteligencia**, with the latest hits.
- The Windows launcher passes `-intel <install>\intel`; the folder ships
  with a Spanish README ([intel/README.md](../intel/README.md)) and no
  lists.

### Per-host process baseline

The engine learns which processes each host runs and flags the first
one a host never ran before: the tool nobody wrote a rule for (an
`rclone.exe` on the accounting PC).

- `-baseline-learn <duration>` (default `24h`, env `SF_BASELINE_LEARN`,
  launcher setting `tools\config\baseline.learn`) is the learning
  period, counted per host from its first process start. `0` disables
  novelties.
- After it, a process name (basename, case-insensitive) the host never
  ran raises one **low** alert `baseline-new-process` ("Proceso nunca
  visto en este equipo") with the image path and when learning started.
  Each name is novel once per host. At most 10 novelties per host per
  hour, so a software rollout raises a handful of alerts, not a storm.
  A name that shows up while that hourly budget is spent is NOT
  learned: it stays unknown and is reported the next time it runs with
  budget available (ten decoy names cannot buy silence for the eleventh).
  A host whose table is full (4096 names) no longer learns, but keeps
  reporting unknown names within the same limit instead of going quiet.
- With `-store` the baseline is persisted every 30 s (`baseline` and
  `baseline_hosts` tables) and restored at startup, so a restart neither
  forgets what was learned nor restarts the learning period.
- Bounded: 4096 hosts and 4096 names per host; a full host stops
  learning instead of forgetting.
- `GET /api/intel` also reports the baseline (`learn_s`, hosts tracked,
  hosts still learning), and `GET /api/baseline?host=NAME` what it knows
  about one machine: learning start and end, and the process names it
  treats as normal there. The console shows it on each host page
  (**Equipos**, card *Línea base de procesos*), next to the host's
  novelties.
- `/api/stats` and `/metrics`: `baseline_hosts`, `baseline_learning`,
  `baseline_novelties` (`sf_baseline_hosts`,
  `sf_baseline_hosts_learning`, `sf_baseline_novelties_total`).
- An invalid `SF_BASELINE_LEARN` is reported at startup and the default
  (24 h) is used; `sf-engine doctor` reports it too.

`sf-engine doctor` checks the operator files a typo can break before a
restart: the intel lists (unreadable files, lines it would skip), the
`baseline.learn` setting, the console accounts file (validated with the
console's own rules, since a rejected file locks the console; it warns
when no account is an administrator) and `ingest-identities.yaml`
(validated with the engine's loader, since the engine refuses to start
on a malformed one). Files saved by Windows tools with a UTF-8 BOM or as
UTF-16 are read correctly.

### Known software (§2.2, `-known-software`)

`known-software.yaml` (see `known-software.example.yaml` for the annotated format) names software the whole deployment is expected to run — the Lenovo Vantage on every laptop, the corporate VPN, an internal agent pinned by hash. Events whose process matches an entry carry the enrichment `known_software: <name>`. The event is NEVER deleted, downgraded or hidden — known software is also compromised software — but three honest effects apply:

- the **baseline** keeps learning the name but stops reporting it as a novelty;
- the **noise report** (`GET /api/noise`) stops counting those boots in the process aggregate, and `scanned.known_software_events` keeps the disappearance explainable;
- a **rule** may opt out of firing on it with `exclude_known_software: true` (intended for low/medium-confidence "unexpected software" rules; high/critical rules should never set it — the enrichment key is engine-owned, so a sensor cannot forge its way past a rule).

```yaml
version: 1
software:
  - name: Lenovo Vantage
    image: 'C:\Program Files (x86)\Lenovo\VantageService\*\LenovoVantage-*.exe'
    signer: 'Lenovo'          # metadata only: signature matching arrives in v1.2
  - name: Inventory agent
    sha256: ['9a1f2c3d4e5f60718293a4b5c6d7e8f900112233445566778899aabbccddeeff']
```

Matching is case-insensitive and backslash-normalized (write the path exactly like the sensor reports it); `*` does not cross a directory separator — one star per path level. An entry needs `image`, `sha256` or both. Point the engine at it with `-known-software <path>` (default `./known-software.yaml`, falling back to the install root); empty disables. The file hot-reloads on the same 15 s ticker as rules and suppressions; a malformed file is FATAL at startup and keeps the previous list on hot reload, loudly. The live count is visible at `GET /api/stats` (`known_software_active`).

### Host risk scoring (hot hosts)


Running alongside triage, the engine keeps a per-host risk score: every alert adds a fixed severity weight to its host's score — critical 10, high 5, medium 2, low 1, info 0 — and the total halves every 30 minutes without new alerts (a one-critical host is gone from the board in about three hours). Each alert is charged to the time of the event that raised it, the same clock the correlator, beaconing and thresholds use: a sensor that kept capturing while the engine was stopped replays its backlog on the next start, and those hours-old alerts weigh what they would have weighed live instead of landing as one burst of fresh points (alerts without a triggering event, such as a silent sensor, use the engine clock). `/api/stats` serves the top five as `hot_hosts` (host, score rounded to 2 decimals, alert count, last-seen) plus a `risk_hosts_tracked` count, `/metrics` renders `sf_host_risk_score{host=...}` next to `sf_risk_hosts_tracked`, and the console dashboard shows the leaders with their decay. Two deliberate design lines: the tracker's state is bounded (`MaxHosts`, coldest-evicted-first — a hostile feed inventing hostnames cannot wash out a genuinely hot one), and the score models what the engine SAW, never what the operator decided — acknowledging or closing an alert does not refund points, because queue priority and detection heat answer different questions.

### Beaconing detection (C2 call-home)


The engine also ships a behavioral detector that no single-event rule can express: beaconing. For every (profile, host, destination) triple it keeps the last 64 connection timestamps inside the profile's sliding window and measures the regularity of the inter-arrival intervals with the coefficient of variation (stddev/mean): implants sleep on a schedule, human browsing does not. When at least `min_count` connections show a CV at or under `max_jitter` with a mean interval of at least `min_interval`, exactly one alert fires — naming the destination, the observed cadence and the measured jitter, so an analyst can reproduce the verdict by hand.

**Time model (beaconing, thresholds and kill chains).** Every time-window detector runs on the event's own timestamp, not on its arrival: an offline import of a day of Zeek, firewall or honeypot logs reaches the engine in seconds, and a batching sensor delivers a minute of activity at once — on arrival time the first looked like one huge burst and the second hid a beacon's cadence. Timestamps more than 5 minutes ahead of the engine clock are clamped to it. Late events are placed where they belong (beacon rings stay ordered; a threshold window counts events that are less than one window late); an event more than one window behind its key is treated as a discontinuity (clock stepped back, another capture) and restarts that key. The engine clock only decides which state is dead weight and stamps when the alert was raised. Every alert therefore carries two times: `timestamp`, when the engine raised it on its own clock, and `event_time`, when the triggering event (the one `event_id` names) happened according to the host's clock, kept exactly as reported, even when it lies ahead of the engine — the clamp above only protects the detector windows. Rule hits, kill chains (the event that completed the chain), thresholds (the event that crossed the count), beacons (the connection that completed the cadence), intel matches and baseline novelties all fill it; a silent sensor has no triggering event and leaves it out. The two can differ by the transport delay, a late backlog or clock skew, so a host's timeline is ordered by `event_time`.

Profiles live in `beacons.yaml` (committed and loaded by default; `-beacons ""` turns the detector off; a file that exists but does not parse is FATAL at startup — the same fail-loud standard as suppressions). DNS query events (`protocol: dns`) never take part — applications re-resolve names on a timer (record TTLs, connectivity checks), which reads as a perfect cadence; the connection that follows a lookup carries the domain and is what counts — and neither do loopback, link-local or multicast destinations (local plumbing such as a router answering DNS on `fe80::`), nor the Windows DNS Client service (`svchost.exe`) talking to the configured resolver on port 53 or 853, which it does at a steady pace for every process on the host (DNS tunnels show in the query events; any other process talking to port 53 is still tracked). Each profile can list `exclude_domains`: services whose keep-alives are regular by design. An entry covers the domain and its subdomains (`whatsapp.com` covers `web.whatsapp.com`, never `evilwhatsapp.com`), connections known only by IP are never excluded, and a bare TLD is refused. The shipped profiles exclude WhatsApp (`whatsapp.com`, `whatsapp.net`), whose app keeps its connection alive every ~60 s. The shipped pack has three profiles. `bcn-periodic-web` and `bcn-periodic-fast` only see cadences of up to about 80 s (12 connections in 15 minutes, 20 in 5); `bcn-periodic-slow` (medium severity) covers implants that sleep for minutes: 8 connections inside a 4-hour window to one web port (80, 443, 8080, 8443), mean interval from 75 s to about 34 minutes, jitter up to CV 0.25, silent for 24 h per destination after firing. Software that polls on a fixed timer (updaters, sync clients, telemetry) fits the same shape: list those services in the profile's `exclude_domains` or suppress profile+host. A sample more than one window older than the newest one of its destination is ignored (it restarts the series only when that destination has also been quiet for a whole window), and two connections with the same timestamp count once. The web profile is deliberately conservative: it needs 12 regular connections inside a 15-minute window with a mean interval of at least 2 s — CDNs, load balancers and NTP pools are regular too, but at sub-second cadences the `min_interval` floor keeps that chatter out by construction. Detections honor the rest of the pipeline for free: profile+host suppressions, triage lifecycle, store, webhook and console, because a beacon alert is just another alert (its `rule_id` is the profile's id). The tracker's state is bounded (8192 keys, weakest-evicted-first — a flood of one-connection fake destinations can only evict other flood entries, never wash out evidence that is building), and re-fires are throttled per key by the profile's `cooldown`. `/api/stats` exposes the live signal (`beacons_tracked` / `beacons_cap` / `beacons_fired`) and `/metrics` the same families as `sf_beacon_keys_tracked` / `sf_beacon_cap` / `sf_beacons_fired_total`. The console header summarizes every behavioral detector in one **detectores** chip (correlator, beaconing, thresholds, threat intel and process baseline, each row hidden while its detector is off): it turns red the moment a tracker reaches its cap (new destinations or hosts silently stop being tracked, which is detection loss on a flooded feed) and amber when the intel lists matched; the drop-down shows each detector's numbers (`beacons_tracked` / `beacons_cap`, `threshold_rules` / `threshold_keys` / `threshold_fired`, ...).

### Active response (kill_process, opt-in)


The engine can act, not just detect — and the action is the most
heavily gated surface in the project (roadmap C3, iteration 1: local
`kill_process` only). An engine started with `-allow-kill` **plus** an
API token **plus** an open audit file arms `POST /api/respond/kill`:
one verified process on the engine's own host, terminated with a fixed
SIGKILL on behalf of a named human operator. Without any of the three,
the route answers a real `404` — there is no surface to probe.

Five permission layers run before every signal, and every well-formed
attempt (denied included) is written to the `-respond-audit` JSONL
**before** the signal, with fsync and a 64 MiB ceiling: the action that
cannot be proven to have happened, does not happen. The operator must
be on the `-respond-operators` allowlist. A version-1 file lists names
only, so anyone holding the shared API token can act as any listed
operator (the engine warns at startup); a version-2 file binds every
operator to a credential of their own, presented in the
`X-SF-Operator-Token` header of each request and never audited or
logged (`operator_credential_invalid` otherwise):

```yaml
# generate each entry with: sf-engine operator-credential --name ana
version: 2
operators:
  - name: ana
    token_sha256: 14b372f0d6d4b9101f821d8447db87dfe555888830e7b40b85e371c0220bf30d
```

The `host` field must equal
the engine's own hostname (a console replaying a REMOTE sensor's alert
gets `host_mismatch`, never a local kill); budgets cap committed
actions (60 s cooldown per host+pid, 20/min global, 6/min per
operator); and the process guard kills the VERIFIED object, not the
number — pidfd pinning on Linux and a single verified handle on
Windows (`mechanism` in the response), with the real process name
checked per platform before anything is sent. When the Linux kernel
predates pidfd (or the syscall is blocked), the engine degrades to the
classic fallback — re-verifying the name immediately before the signal
— and the degradation is loud AND diagnosable: `fallback_reason`
carries the errno name that defeated `pidfd_open` in the response and
in the audit followup (`enosys` = old kernel, permanent and expected;
`emfile`/`enfile` = fd exhaustion of a mechanism that was alive,
transient and worth watching). PID 0/1/negative,
self/ancestor, and protected processes are refused with their own
audit codes. The Windows defaults are decided by full image path, not
by name: csrss, smss, wininit, winlogon, services and lsass under the
system directory (`%SystemRoot%\System32`), the product's own binaries
(engine, collector, sensor) running from the engine's folder, and any
process Windows itself marks critical (the `svchost.exe` hosting
DcomLaunch/RPCSS, for one). A binary that only borrows one of those
names from another folder (`C:\Users\Public\lsass.exe`) is NOT
protected and can be killed. Names added with `-respond-protected`
still match by name, wherever the binary lives.

Two honest limits, in the flag text and the audit: the name check
protects against the mechanical error (wrong PID through recycling),
not against malware disguising its identity — the kill decision
belongs to the operator backed by the alert. And there is NO
automation path: rules, sequences and the correlator cannot reach
this surface; it exists because an operator called it. Contract
details: [`api/openapi.yaml`](api/openapi.yaml).

The surface is also READABLE (console visibility): `GET
/api/respond/state` reports what was armed at startup with LIVE
allowlist counts and the audit file health, and `GET
/api/respond/audit` tails the JSONL — every attempt, executed and
denied, newest first, with the lines that are not records yet counted
instead of hidden. Both extend the §2.1 contract to reads: a disarmed
engine answers a real `404`, so probing learns nothing, and both sit
behind the same bearer credential as every other `/api` read. The web
console renders both in its "Respuesta activa" view — read-only by
design (R8: the kill has no UI trigger).

Verification is three-layered: unit tests exercise both kill paths
against real child processes (native pidfd and forced fallback),
`scripts/dev-tests/e2e_respond_kill.sh` runs the full permission
matrix over real Linux binaries, and CI runs
`scripts/windows/smoke_respond.ps1` on a native Windows runner (job
`engine-windows`): real kills of throwaway processes the smoke itself
spawns, the protected set denied via a decoy named in
`-respond-protected` (the guard refuses before signaling), an impostor
`csrss.exe` in temp killed because a system name only protects under
System32, and the audit JSONL asserted end to end. The Windows handle path is
verified in conduct, not just in compilation.

### Detection rules


Rules live in `rules/` as YAML, are validated at load, and hot-reload every 15 seconds by default (disable with `-reload-every 0`). The loader carries the same house caps as every other config surface: 4 MiB per file (checked before reading), a nesting-depth pre-scan and a 2048 enabled-rules ceiling — enforced fail-loud on startup and on every hot-reload tick, so an oversized or hostile file aborts startup, or keeps the previous set on reload, instead of degrading a running engine. The same fail-loud load rejects a rule without `name` or `id`, an `id` used by two rules (in any file, disabled rules included) and an `event_type` outside the event schema (`process.created` instead of `process.create` used to load and never fire). The shipped pack uses 132 of those 2048 slots. The shared guard also rejects cyclic aliases and caps projected expansion and composed flow depth before typed decoding.

```yaml
- name: "PowerShell con comando codificado"
  id: "9f31c2a4-5d7b-4e18-8a02-3b9c6d1e7f40"
  severity: high
  event_type: process.create
  conditions:
    - field: process.name
      operator: eq
      value: "powershell.exe"
    - field: process.command_line
      operator: contains_any
      value: ["-enc", "-EncodedCommand", "-w hidden"]
  tags: ["attack.t1059.001", "attack.execution"]
  enabled: true
```

Operators (19): case-sensitive `eq`, `neq`, `contains`, `contains_any`, `startswith`, `endswith`, `regex`, `in`, `not_in`, `gt`, `lt` (numeric only: false when the field is missing or either side is not a number), plus the case-insensitive `i*` family — `ieq`, `icontains`, `icontains_any`, `istartswith`, `iendswith`, `iin`, `ineq`, `inot_in` — which shares one Unicode folding semantics across all eight operators and the `(?i)` regex fallback (the same property the Sigma mapping table below relies on).

The enabled rule inventory is generated from the YAML files themselves:
`python3 scripts/dev-tests/check_rule_inventory.py --write`. CI checks it on
every change. Artifact rules have positive/negative fixtures; Windows lab
validation and environment-specific noise tuning remain separate checks.

<!-- BEGIN RULE INVENTORY -->
The enabled pack contains **132 rules across 13 event types**: 28 critical / 68 high / 29 medium / 4 low / 3 info.
Full IDs are retained because different rules in a pack can share a UUID prefix.

| ID | Rule | Severity | Event type | ATT&CK | Tactic |
|----|------|----------|------------|--------|--------|
| `a1b2c3d4-0004-4a04-9e04-040404040404` | Abuso de Kerberos con Rubeus | critical | `process.create` | T1558.003 | credential-access |
| `d37e8fa6-b0cf-42d3-f4e5-6a7b8c9dae10` | Acceso a memoria de LSASS | critical | `process.access` | T1003.001 | credential-access |
| `b8d5f6e2-0e39-4c47-9a58-2f6b0d4e7c44` | Borrado de instantaneas VSS | critical | `process.create` | T1490 | impact |
| `c3d4e5f6-0002-4c02-9e02-020202020202` | Borrado de instantaneas VSS con wmic | critical | `process.create` | T1490 | impact |
| `c3d4e5f6-0001-4c01-9e01-010101010101` | Borrado del registro de eventos con PowerShell | critical | `process.create` | T1070.001 | defense-evasion |
| `4c877f28-95f0-4c8d-b4ad-e4e904274d56` | Bypass de AMSI en PowerShell | critical | `process.create` | T1562.001 | defense-evasion |
| `42bdb9ee-3c00-4f9f-a62c-095c9b07fd14` | Bypass de UAC con eventvwr, sdclt o la clase Folder | critical | `registry.set` | T1548.002 | defense-evasion, privilege-escalation |
| `1039ed0d-bec2-47ce-a651-9395cb069219` | Bypass de UAC con fodhelper o computerdefaults | critical | `registry.set` | T1548.002 | defense-evasion, privilege-escalation |
| `a1b2c3d4-0002-4a02-9e02-020202020202` | Cosecha de contrasenas con LaZagne | critical | `process.create` | T1003 | credential-access |
| `a1b2c3d4-0003-4a03-9e03-030303030303` | Dumping local de hashes con Pwdump | critical | `process.create` | T1003.002 | credential-access |
| `b2c3d4e5-0005-4b05-9e05-050505050505` | Editor de Office lanzando un interprete | critical | `process.create` | T1566.001 | execution |
| `75793606-cc2c-4eab-92d5-c9f0c6806290` | Escalada por suplantacion de token (Potato, PrintSpoofer) | critical | `process.create` | T1134.001 | privilege-escalation |
| `deba0967-c92e-4d74-bd95-a8eebdff7d1a` | Exfiltracion con rclone | critical | `process.create` | T1567.002 | exfiltration |
| `f518432f-f5f4-403b-8e13-d4f40f183dd3` | Exploit de Office via Equation Editor | critical | `process.create` | T1203 | execution, initial-access |
| `39d340d0-d264-4581-ad14-0d6e4886b658` | Herramienta de replicacion de directorio (DCSync) | critical | `process.create` | T1003.006 | credential-access |
| `a1b2c3d4-0001-4a01-9e01-010101010101` | Herramienta de volcado Mimikatz | critical | `process.create` | T1003.001 | credential-access |
| `a7c4e5f1-9d28-4b36-8f47-1e5a9c3d6b33` | Manipulacion de Windows Defender | critical | `process.create` | T1562.001 | defense-evasion |
| `b9531063-662b-4159-9b37-21bc52655ba1` | Nota de rescate escrita en disco | critical | `file.write` | T1486 | impact |
| `f8f39d89-bad2-4b39-b9ac-ce7289ea75a1` | Proceso con nombre de Mimikatz | critical | `process.create` | T1003.001 | credential-access |
| `ca55c08b-ae3e-4e55-a2b0-32bc8c383187` | Proceso hijo de un servidor web o de base de datos | critical | `process.create` | T1190, T1505.003 | initial-access, persistence |
| `c3d4e5f6-0003-4c03-9e03-030303030303` | Reduccion de almacenamiento VSS con vssadmin o PowerShell | critical | `process.create` | T1490 | impact |
| `7f3a1c42-9b6d-4e08-a5d1-3c2f84b6e9a7` | Replicacion DCSUAPI desde cuenta no-maquina (DCSync) | critical | `windows.event` | T1003.006 | credential-access |
| `a1b2c3d4-0008-4a08-9e08-080808080808` | Stager de Meterpreter o Metasploit | critical | `process.create` | T1059 | execution |
| `97da41f5-351c-4aa2-8e63-f47bd144a6f5` | Sustitucion de binarios de accesibilidad | critical | `file.write` | T1546.008 | persistence, privilege-escalation |
| `4f7b0d26-9e58-4c3f-a112-6b9d4e8f3c66` | Volcado de LSASS con procdump | critical | `process.create` | T1003.001 | credential-access |
| `5b7e1f38-2c94-4d0a-b6e7-19a8c3d54f02` | Volcado de LSASS via comsvcs.dll | critical | `process.create` | T1003.001 | credential-access |
| `c3d4e5f6-0006-4c06-9e06-060606060606` | Volcado de ntds.dit con ntdsutil | critical | `process.create` | T1003.003 | credential-access |
| `3e6a9c15-8d47-4b2e-9f01-5a8c3d7e2b55` | Volcado del registro SAM | critical | `process.create` | T1003.002 | credential-access |
| `839b58d4-e21c-4184-ad3e-8ec277fa5d46` | Acceso a contrasenas y cookies del navegador | high | `process.create` | T1555.003 | collection, credential-access |
| `f9486d99-a3cc-48f7-9b4f-f9e0dffcf822` | Alta en grupo con net.exe | high | `process.create` | T1098 | persistence |
| `c58e20f7-4d91-46ab-b3e7-91f0a7d84c52` | Alta en grupo privilegiado del dominio | high | `windows.event` | T1098 | persistence |
| `d4e5f607-1006-4a00-8000-000000000006` | Artefacto de volcado de LSASS escrito en disco | high | `file.write` | T1003.001 | credential-access |
| `8dbf416a-d29c-4073-a556-afd182cd70aa` | Borrado de registros de eventos | high | `process.create` | T1070.001 | defense-evasion |
| `c3d4e5f6-0005-4c05-9e05-050505050505` | Borrado del diario USN con fsutil | high | `process.create` | T1070.005 | defense-evasion |
| `d61a77f2-80db-491c-856b-a05f76d468f8` | Borrado seguro del espacio libre con cipher | high | `process.create` | T1485 | impact |
| `a1b2c3d4-0009-4a09-9e09-090909090909` | Canal de control remoto silencioso con AnyDesk | high | `process.create` | T1219 | command-and-control |
| `ae3ac8b8-76bf-4d9e-ba1d-2b2f5568b35e` | Compresion de datos protegida con contrasena | high | `process.create` | T1560.001 | collection |
| `d4e5f607-1005-4a00-8000-000000000005` | Contenido activo en el inicio automatico de Office | high | `file.write` | T1137 | persistence |
| `soc-honeypot-login` | Cowrie: acceso aceptado en el honeypot | high | `honeypot.login` | T1078 |  |
| `soc-honeypot-command` | Cowrie: comando observado en la sesion | high | `honeypot.command` | T1059 |  |
| `b2c3d4e5-0007-4b07-9e07-070707070707` | Cradle de descarga en PowerShell | high | `process.create` | T1059.001 | execution |
| `e8a1c72d-4b6f-4f39-9a52-0d3b7c5f1a11` | Creacion de tarea programada | high | `process.create` | T1053.005 | persistence |
| `8e2f3a51-6b7c-4d8e-af90-1b2c3d4e5f60` | Defensa antivirus desactivada via registro | high | `registry.set` | T1562.001 | defense-evasion |
| `49c01324-6def-4587-bc30-dce3d7ce5b6c` | Depurador en Image File Execution Options | high | `registry.set` | T1546.012 | persistence, privilege-escalation |
| `7cae3059-c18b-4f62-9445-9ec071bc6f99` | Desactivacion del firewall de Windows | high | `process.create` | T1562.004 | defense-evasion |
| `c1d24e9b-7a03-4c56-9f11-8e2b5a4d9c73` | Descarga con certutil o bitsadmin | high | `process.create` | T1105 | command-and-control |
| `321f9cec-40b5-4f60-90ac-800775b351d4` | Detencion de servicios de copia de seguridad o de seguridad | high | `process.create` | T1489 | impact |
| `b2c3d4e5-0002-4b02-9e02-020202020202` | Ejecucion de JavaScript con rundll32 | high | `process.create` | T1218.011 | defense-evasion |
| `f3b2d98e-7c15-4a58-8e0a-2c4d6e8f0b22` | Ejecucion de procesos via WMI | high | `process.create` | T1047 | execution |
| `b2c3d4e5-0001-4b01-9e01-010101010101` | Ejecucion de scripts con mshta | high | `process.create` | T1218.005 | defense-evasion |
| `5a8c1e37-af69-4d40-b223-7cae5f9a4d77` | Ejecucion de scripts con regsvr32 | high | `process.create` | T1218.010 | defense-evasion |
| `b2c3d4e5-0003-4b03-9e03-030303030303` | Ejecucion evasiva con InstallUtil | high | `process.create` | T1218.004 | defense-evasion |
| `b2c3d4e5-0004-4b04-9e04-040404040404` | Ejecucion indirecta con forfiles | high | `process.create` | T1202 | defense-evasion |
| `a1b2c3d4-0007-4a07-9e07-070707070707` | Ejecucion remota con CrackMapExec o Impacket | high | `process.create` | T1021 | lateral-movement |
| `b15c6d84-9eaf-40b1-d2c3-4e5f6a7b8c90` | Ejecutable disfrazado de documento | high | `file.write` | T1036.007 | defense-evasion |
| `a18ae438-82b6-478f-8e8d-b33d61996057` | Ejecutable lanzado desde un adjunto o un archivo comprimido | high | `process.create` | T1204.002, T1566.001 | initial-access |
| `a04b5c73-8d9e-4fa0-c1b2-3d4e5f6a7b80` | Ejecutable soltado en carpeta de inicio | high | `file.write` | T1547.001 | persistence |
| `a1b2c3d4-0006-4a06-9e06-060606060606` | Enumeracion de directorio con AdFind | high | `process.create` | T1087.002 | discovery |
| `f3497a36-89e6-4b5e-b49c-b17ff3105a4f` | Escaner de red o de puertos en el equipo | high | `process.create` | T1046 | discovery |
| `5e1cbafb-d9a2-4bbf-8f42-7bb9a6760d95` | Escritorio remoto habilitado por registro | high | `registry.set` | T1021.001 | lateral-movement |
| `bfd8eacc-4502-420f-bde3-aa6e00455896` | Exclusion de Defender anadida con Add-MpPreference | high | `process.create` | T1562.001 | defense-evasion |
| `9f3a4b62-7c8d-4e9f-b0a1-2c3d4e5f6a70` | Exclusiones de Defender anadidas via registro | high | `registry.set` | T1562.001 | defense-evasion |
| `c3d4e5f6-0007-4c07-9e07-070707070707` | Falsificacion de marcas de tiempo de ficheros | high | `process.create` | T1070.006 | defense-evasion |
| `046007e6-8ed6-49e4-87dd-e03963d9c269` | Formato ejecutable inusual lanzado desde Descargas | high | `process.create` | T1204.002, T1566.002 | initial-access |
| `6b9d2f48-b07a-4e51-8334-8dbf60ab5e88` | Instalacion remota con msiexec | high | `process.create` | T1218.007 | defense-evasion |
| `f92d7cee-8ce6-4bf2-bd9a-dec05bcf0b54` | Interprete conectando a un puerto tipico de C2 | high | `network.connect` | T1571 | command-and-control |
| `b2c3d4e5-0006-4b06-9e06-060606060606` | Interprete de script ejecutando desde staging de usuario | high | `process.create` | T1204.002 | execution |
| `d4e5f607-1002-4a00-8000-000000000002` | Interprete escribe una DLL en una ruta temporal | high | `file.write` | T1574.001 | defense-evasion |
| `b2c3d4e5-0009-4b09-9e09-090909090909` | Interprete renombrado por su gramatica de argumentos | high | `process.create` | T1036.005, T1059 | defense-evasion |
| `426d0110-cf4e-4a04-b3fc-b8db4315d25c` | Inyeccion en un proceso del sistema desde una carpeta de usuario | high | `process.access` | T1055 | defense-evasion, privilege-escalation |
| `a1b2c3d4-0005-4a05-9e05-050505050505` | Mapeo de dominio con SharpHound | high | `process.create` | T1087.002 | discovery |
| `afd1638c-f4be-4295-c778-cfa36a4ef92c` | Movimiento lateral con PsExec | high | `process.create` | T1021.002 | lateral-movement |
| `b2c3d4e5-0008-4b08-9e08-080808080808` | Navegador lanzando un interprete de comandos | high | `process.create` | T1203 | execution |
| `soc-ndr-public-smb` | NDR: SMB hacia una direccion publica | high | `network.connect` | T1021.002 |  |
| `d4e5f607-1001-4a00-8000-000000000001` | Office escribe un payload en una ruta de usuario | high | `file.write` | T1204.002 | execution |
| `4baf312c-0d7c-4f72-b272-26fd900e6579` | Perfil INF ejecutado con CMSTP | high | `process.create` | T1218.003 | defense-evasion |
| `9ec0527b-e3ad-4184-b667-be92593de81b` | Persistencia en clave Run | high | `process.create` | T1547.001 | persistence |
| `7d1e2f40-5a6b-4c7d-9e8f-0a1b2c3d4e5f` | Persistencia en clave Run via registro | high | `registry.set` | T1547.001 | persistence |
| `6b96909b-2a8c-4d12-b21a-8a0e42901cd9` | Persistencia en la clave Run de directivas del Explorador | high | `registry.set` | T1547.001 | persistence |
| `e2847976-7dcf-417d-8ed5-bcf9240ff1c0` | Persistencia en Winlogon (Shell o Userinit) | high | `registry.set` | T1547.004 | persistence |
| `9f31c2a4-5d7b-4e18-8a02-3b9c6d1e7f40` | PowerShell con comando codificado | high | `process.create` | T1059.001 | execution |
| `6a6b145f-34d4-440e-8041-238dde766981` | Reconocimiento lanzado desde un proceso sospechoso | high | `process.create` | T1033, T1082 | discovery |
| `f000c873-4dbe-485e-8328-120a9e3e8339` | Registro de bloques de PowerShell desactivado | high | `registry.set` | T1562.002 | defense-evasion |
| `47051c0e-e898-4601-89b6-3c2c0d763883` | Rociado de contrasenas desde el endpoint | high | `process.create` | T1110.003 | credential-access |
| `c3d4e5f6-0004-4c04-9e04-040404040404` | Sabotaje de recuperacion de arranque con bcdedit | high | `process.create` | T1490 | impact |
| `ce2a2bf1-6ab3-4a99-8c97-e2777f2a3b37` | Servicio de Windows con interprete como binario | high | `process.create` | T1543.003 | persistence |
| `b75edbba-b156-4c8b-9619-323fdb019781` | Servicio nuevo con binario en ruta de usuario | high | `process.create` | T1543.003 | persistence, privilege-escalation |
| `e27b93a4-6c15-4f8d-9a2b-58d4e1f7c06b` | Servicio nuevo con interprete o ruta escribible (7045) | high | `windows.event` | T1543.003 | persistence |
| `4160fe22-e519-486c-91f2-779c5b814869` | Servicio remoto creado o arrancado con sc | high | `process.create` | T1021.002, T1569.002 | lateral-movement |
| `0d23b539-0df4-49c9-b43e-3b78964a54cc` | Solicitud de tickets Kerberos para un SPN | high | `process.create` | T1558.003 | credential-access |
| `909287cd-287a-4336-8109-a3e946334e61` | Subida de ficheros con bitsadmin | high | `process.create` | T1048, T1197 | exfiltration |
| `53eeff7e-dd36-4321-b468-b2ff0365b223` | Subida de ficheros con curl o PowerShell | high | `process.create` | T1048.003 | exfiltration |
| `soc-ids-priority-high` | Suricata: firma de prioridad alta | high | `network.alert` |  |  |
| `87f5f6c7-1ce0-4d07-b2f9-c1732e3e7163` | Suscripcion permanente de eventos WMI | high | `process.create` | T1546.003 | persistence |
| `a91d5e83-2f47-4b6c-8d3e-6b0a95c1f2d8` | Ticket Kerberos con cifrado RC4 (Kerberoasting) | high | `windows.event` | T1558.003 | credential-access |
| `b360548f-35ee-4a5a-be3c-26b4ad06181b` | Tunel o proxy inverso hacia el exterior | high | `process.create` | T1572 | command-and-control |
| `b2c3d4e5-0010-4b10-9e10-101010101010` | Binario con nombre propio lanzando un interprete encubierto | medium | `process.create` | T1036.005, T1059 | defense-evasion |
| `2a01df90-a2e0-4a97-a01e-55f2a2c6360c` | Borrado del historial de PowerShell | medium | `process.create` | T1070.003 | defense-evasion |
| `c3d4e5f6-0008-4c08-9e08-080808080808` | Borrado dirigido de artefactos forenses de Windows | medium | `process.create` | T1070.004 | defense-evasion |
| `f6cd9a23-7e15-4721-83e3-d8115583e6e4` | Busqueda de contrasenas en ficheros | medium | `process.create` | T1552.001 | credential-access |
| `0ae5fea0-77bd-42f5-b3ef-fb5c55639bc0` | Captura de pantalla desde PowerShell | medium | `process.create` | T1113 | collection |
| `e48f9ab7-c1d0-43e4-a5f6-7b8c9daebf21` | Consulta DNS a dominio generado (posible DGA) | medium | `network.connect` | T1568.002 | command-and-control |
| `9f6e6665-e794-4cf6-bdf3-4e7a047b7071` | Copia de buzones de correo locales (PST/OST) | medium | `process.create` | T1114.001 | collection |
| `soc-cowrie-recon` | Cowrie: reconocimiento del sistema en el honeypot | medium | `honeypot.command` | T1592 | reconnaissance |
| `d4e5f607-1003-4a00-8000-000000000003` | DLL candidata a carga lateral descargada o extraida | medium | `file.write` | T1574.001 | defense-evasion |
| `c26d7e95-afbe-41c2-e3d4-5f6a7b8c9da0` | DLL cargada desde ruta de usuario | medium | `image.load` | T1574.001, T1574.002 | privilege-escalation |
| `94e4f915-b57c-43ef-90d1-6692d89d64a9` | Ejecucion remota con WinRM o PowerShell Remoting | medium | `process.create` | T1021.006 | lateral-movement |
| `edfb0e26-5df2-4c41-a759-6252a7257be0` | Enumeracion de SPN con setspn | medium | `process.create` | T1087.002, T1558.003 | discovery |
| `soc-firewall-admin-allow` | Firewall: conexion administrativa entrante permitida | medium | `network.firewall` |  |  |
| `2033a3e6-2c86-4588-99e2-0c7a2bf2cf55` | Herramienta de acceso remoto en el equipo | medium | `process.create` | T1219 | command-and-control |
| `soc-ids-active-scan` | IDS: escaneo activo de red | medium | `network.alert` | T1595 | reconnaissance |
| `ae73b409-f020-4596-b490-b1aad8bd6a59` | Inventario del antivirus instalado | medium | `process.create` | T1518.001 | discovery |
| `f0de8115-78c7-4ebd-add3-a1ac994d6a1c` | Lectura del portapapeles desde la linea de comandos | medium | `process.create` | T1115 | collection |
| `d4e5f607-1004-4a00-8000-000000000004` | Modificacion de un perfil de PowerShell | medium | `file.write` | T1546.013 | persistence |
| `soc-ndr-public-rdp` | NDR: RDP hacia una direccion publica | medium | `network.connect` | T1021.001 |  |
| `soc-osquery-admin-listener` | osquery: nuevo puerto administrativo en todas las interfaces | medium | `host.query` |  |  |
| `soc-mail-risky-attachment` | Phishing: adjunto de extension activa | medium | `email.message` | T1566.001 |  |
| `soc-mail-double-extension` | Phishing: doble extension de documento y ejecutable | medium | `email.message` | T1566.001 |  |
| `soc-mail-dmarc-fail` | Phishing: fallo DMARC declarado en cabecera | medium | `email.message` | T1566 |  |
| `soc-mail-bidi-filename` | Phishing: nombre de adjunto invierte texto Unicode | medium | `email.message` | T1566.001 |  |
| `soc-mail-ip-url` | Phishing: URL con direccion IP literal | medium | `email.message` | T1566.002 |  |
| `soc-mail-url-credentials` | Phishing: URL contiene credenciales antes del host | medium | `email.message` | T1566.002 |  |
| `a1b2c3d4-000a-4a0a-9e0a-0a0a0a0a0a0a` | Reconocimiento de dominio con comandos net/nltest | medium | `process.create` | T1087.002 | discovery |
| `soc-ids-priority-medium` | Suricata: firma de prioridad media | medium | `network.alert` |  |  |
| `8fb44944-2a7f-4ae6-b8d3-1bd6fcd7490b` | Transferencia FTP con guion de comandos | medium | `process.create` | T1048.003 | exfiltration |
| `a057b170-fb4d-4c61-9c79-87e5bd820257` | Acceso directo nuevo en la carpeta de Inicio | low | `file.write` | T1547.001 | persistence |
| `soc-mail-macro-attachment` | Phishing: adjunto Office compatible con macros | low | `email.message` | T1566.001 |  |
| `soc-mail-html-link-mismatch` | Phishing: enlace HTML muestra otro host | low | `email.message` | T1566.002 |  |
| `soc-mail-reply-mismatch` | Phishing: Reply-To de otro dominio | low | `email.message` | T1566 |  |
| `soc-firewall-admin-drop` | Firewall: intento administrativo entrante descartado | info | `network.firewall` |  |  |
| `soc-mail-url-punycode` | Phishing: enlace con hostname internacionalizado | info | `email.message` | T1566.002 |  |
| `soc-ips-reported-drop` | Suricata: bloqueo declarado por el proveedor | info | `network.alert` |  |  |
<!-- END RULE INVENTORY -->

Nota: los nombres de reglas y secuencias se mantienen en espanol, tal
como viven en los YAML del repositorio; no se traducen en la doc.


#### Kill-chain correlation

Beyond per-event rules, the engine ships a sequence correlator: `sequences/*.yaml` lists named steps (exact rule names) that, when all observed on the same host inside a `window` (e.g. `5m`), raise a single high-signal alert describing the campaign. Each step remembers the event time of its latest hit on that host; the chain fires when every step is present and the spread between the oldest and the newest fits in the window, so a stale early hit cannot anchor the window and an out-of-order event cannot stitch steps days apart. Chains whose window elapses without progress are reclaimed on the maintenance cadence. The shipped packs model credential-dump campaigns, full intrusion chains, defensive shutdown and registry-based persistence (`kill-chains.yaml`), broader adversary playbooks like data exfiltration, ransomware preparation, webshell reconnaissance and credential-to-lateral movement (`campaigns.yaml`), and account-scoped lateral movement across hosts (`lateral.yaml`). Sequences hot-reload together with the rules. Load-time caps keep the config surface bounded (4 MiB/file, nesting depth 512, 512 sequences, 64 steps/chain, window ≤ 7 days, id/name/tag length caps, no control runes in strings that reach logs or alerts): an oversized or hostile file fails the load loudly instead of degrading a running engine. Steps naming rules that do not exist are reported as a WARNING at startup and on every reload, because a chain waiting on a ghost rule can never complete. Note: suppressing a rule also removes it from every chain it feeds on that host (accepted-state semantics — see [docs/false-positive-control.md](false-positive-control.md)).

A sequence can also follow one **account across several hosts**
(lateral movement): `scope: user` keys the chain by the event's user
instead of the host, and `min_hosts: N` (2..16) requires the steps to
have been seen on at least N different machines inside the window.
Identities that exist with the same name on every machine are never
tracked this way, since they would stitch unrelated hosts together:
SYSTEM, LOCAL SERVICE, NETWORK SERVICE and anonymous logon (also under
their localized names, e.g. `AUTORIDAD NT\Servicio de red`), virtual
service accounts (`NT SERVICE\…`, `IIS APPPOOL\…`, `DWM-n`, `UMFD-n`),
machine accounts ending in `$` and, for sensors that report SIDs (the
ETW sensor), every well-known SID: only user SIDs (`S-1-5-21-…`, Entra
ID `S-1-12-1-…`) are followed.
Any step can list alternatives (`rules: [A, B, C]` instead of
`rule: A`, up to 16): any one of them completes the step. A single-step
sequence is allowed only with `min_hosts` above 1 ("the same remote
execution, from one account, on three machines"). The completion alert
names the account and the hosts. `sequences/lateral.yaml` ships two:
*Credenciales y ejecucion remota en varios equipos* (critical, 1 h,
credential access then remote execution, 2 hosts) and *Cuenta saltando
entre equipos* (high, 1 h, remote execution on 3 hosts). `/api/sequences`
reports `step_rules`, `scope` and `min_hosts`, and the Cadenas view
shows the alternatives and the scope.

The shipped pack (`sequences/campaigns.yaml`) defines 7 campaign
sequences, all `critical`, that model complete adversary playbooks
beyond the kill-chain quartet: data exfiltration (archive + upload,
archive + cloud sync), ransomware preparation (backup shutdown + VSS
deletion + ransom note), webshell reconnaissance, credential theft
followed by lateral movement, privilege escalation to credential
dumping, and malicious document delivery. Windows are `10m` or `30m`
to fit realistic execution spread:

| ID | Sequence | Severity | Window | Steps (rules, unordered) |
|----|----------|----------|--------|--------------------------|
| `5e0c7a31-6f1d-4b8e-9a52-1c3d4e5f6a70` | Robo de datos: compresion y subida | critical | 30m | Compresion de datos protegida con contrasena + Subida de ficheros con curl o PowerShell |
| `6f1d8b42-7a2e-4c9f-8b63-2d4e5f6a7b81` | Robo de datos hacia la nube | critical | 30m | Compresion de datos protegida con contrasena + Exfiltracion con rclone |
| `7a2e9c53-8b3f-4da0-9c74-3e5f6a7b8c92` | Preparacion de ransomware | critical | 30m | Detencion de servicios de copia de seguridad o de seguridad + Borrado de instantaneas VSS + Nota de rescate escrita en disco |
| `8b3fad64-9c40-4eb1-8d85-4f6a7b8c9da3` | Webshell con reconocimiento interno | critical | 30m | Proceso hijo de un servidor web o de base de datos + Reconocimiento de dominio con comandos net/nltest |
| `9c40be75-ad51-4fc2-9e96-5a7b8c9daeb4` | Credenciales robadas y movimiento lateral | critical | 30m | Herramienta de volcado Mimikatz + Movimiento lateral con PsExec |
| `ad51cf86-be62-40d3-8fa7-6b8c9daebfc5` | Escalada y volcado de credenciales | critical | 10m | Bypass de UAC con fodhelper o computerdefaults + Volcado de LSASS via comsvcs.dll |
| `be62d097-cf73-41e4-90b8-7c9daebfc0d6` | Documento malicioso con descarga | critical | 10m | Editor de Office lanzando un interprete + Descarga con certutil o bitsadmin |

The shipped pack (`sequences/kill-chains.yaml`) defines 4 sequences, all
`critical`, window `5m`:

| ID | Sequence | Severity | Window | Steps (rules, unordered) |
|----|----------|----------|--------|--------------------------|
| `c0a5e7d1-1a2b-4c3d-8e4f-a5b6c7d8e9f0` | Campana de robo de credenciales | critical | 5m | Volcado de LSASS via comsvcs.dll + Volcado de LSASS con procdump + Volcado del registro SAM |
| `d1b6f8e2-2b3c-4d4e-9f50-b6c7d8e9f0a1` | Campana de intrusion completa | critical | 5m | Descarga con certutil o bitsadmin + Creacion de tarea programada + Borrado de instantaneas VSS |
| `e2c7a9f3-3c4d-4e5f-a061-c7d8e9f0a1b2` | Apagon defensivo | critical | 5m | Manipulacion de Windows Defender + Desactivacion del firewall de Windows + Borrado de registros de eventos |
| `f3d8ba64-4d5e-4f60-b172-d8e9f0a1b2c3` | Instalacion de persistencia | critical | 5m | Descarga con certutil o bitsadmin + Persistencia en clave Run via registro |

The correlator is observable from the outside: `/api/sequences` lists the armed chains (steps, window, tags) as loaded right now, and `/api/stats` carries `correlator_states` (chains in flight, one per sequence/host pair), `correlator_sequences` (loaded sequences) and `correlator_cap` (hard tracking cap, 8192). A hostile feed inventing hostnames drives `correlator_states` toward the cap — past it, NEW hosts silently stop being tracked, so a value climbing on a small fleet is a feed problem, not popularity. The console surfaces both: the correlator row of the header's **detectores** chip turns it red the moment the cap is reached, and the Cadenas view renders each chain as its step sequence and flags any step whose rule is not loaded (a chain that can never complete).

#### Rule actions

Rules can declare an `actions` list; the engine executes it every time the rule fires (message rendering happens before the alert is written, so the console and the JSON log line carry the rendered text):

```yaml
  actions:
    # human message attached to the alert payload (`message` field);
    # placeholders: {host} {user} {rule} {severity} {event_type} {summary}
    # notify marks the alert for external notification (`notify` field)
    - type: alert
      config:
        message: "Robo de credenciales en {host} por {user}"
        notify: "true"

    # real HTTP POST of the full alert JSON (background delivery: 8 at
    # a time, up to 64 more waiting, most severe first; when both are
    # full the lowest severity is dropped and logged; never blocks
    # detection)
    - type: webhook
      config:
        url: "https://siem.example.com/hooks/edr"
        secret: "bearer-token-optional"   # sent as Authorization: Bearer
        timeout: 5s                        # per delivery, max 30s
```

Delivery failures are logged on stderr and never surface as detection errors; a dead webhook endpoint degrades to log noise, not data loss in the engine.

#### Converting Sigma rules

`engine sigma` converts [Sigma](https://sigma.is) YAML rules into the native format above, so the community corpus can feed `rules/` without hand-transcription. The converter is **deterministic** (same corpus → byte-identical output) and **fail-loud**: a rule using a construct the engine cannot express faithfully is skipped with an explicit reason in the report, never translated approximately — a broken YAML file aborts the run instead of silently converting the rest.

```bash
engine sigma -dir ./corpus-sigma -out rules/converted.yaml
engine sigma -dir ./corpus-sigma -strict   # exit 1 if anything is skipped
```

What converts (v1 scope):

| Sigma | Native |
|-------|--------|
| `level` | `severity` (`informational` → `info`; missing level → skipped) |
| logsource category | `event_type`: `process_creation`→`process.create`, `file_event`→`file.write`, `network_connection`→`network.connect`, `registry_*`→`registry.set`, `image_loaded`/`driver_load`→`image.load`, `process_access`→`process.access` (Windows product only) |
| field names | the normalized schema (`Image`→`process.image`, `CommandLine`→`process.command_line`, `TargetObject`→`registry.key`, `DestinationIp`→`network.destination_ip`, …) — a field with no real equivalent skips the rule, naming it |
| wildcards | `*x*`→`contains`, `x*`→`startswith`, `*x`→`endswith`, exact→`eq`, anything else→anchored `regex` (literals escaped, `?`→`.`); values with letters use the case-insensitive `i*` family instead (`icontains`, `ieq`, …) and the regex fallback carries `(?i)` — Sigma string matching is case-insensitive by corpus convention, and all three paths share one Unicode folding semantics |
| escapes | Sigma escaping is applied before the operator is chosen: `\\` is one backslash (`'\\\\host\\share'` matches `\\host\share`), `\*` and `\?` are literal characters, a backslash before anything else stands for itself (`'\cmd.exe'`); a backslash followed by a wildcard is written `\\*` |
| `null` | `Field: null` → `eq ""` (the field is empty or absent); `null` under a modifier skips the rule |
| value lists | `in` / `contains_any`, or a single alternation regex that keeps per-element anchoring |
| `condition` | `A`, `A and B…`, `A or B…`, `1 of them`, `all of them`, `1 of prefix*` — same-field ORs merge into one rule (`contains_any`/`in`), different-field ORs split into one rule per branch; `not`, parentheses and mixed `and/or` are skipped |
| modifiers | `contains`, `startswith`, `endswith`, `re`, `gt`, `lt` — encoding modifiers (`base64*`, `utf16*`, `wide`), `all` and `exists` are skipped |

Provenance travels in the converted rule: author, status, date, references and declared false positives are folded into the description (`[Sigma] …` line), the Sigma UUID stays as the rule `id` (the branches of a split OR get `<uuid>-or1`, `<uuid>-or2`, … in selection-name order, since rule ids must be unique), and a `sigma` tag is prepended so imported rules are identifiable in `engine rules`, the console and the API. Bounds apply to the whole run (4 MiB per file, 512 emitted rules, per-rule caps on selections/fields/condition length). The E2E (`scripts/dev-tests/e2e_sigma.sh`) converts a committed fixture corpus and proves the converted rules fire on real telemetry through the engine's TCP feed.

---

## Part 7: CLI reference

### Engine CLI reference


The engine binary is `engine` (`make build` puts it in `bin/`; the
Windows installer installs it as `sf-engine`). Subcommands:

| Command | What it does |
|---------|--------------|
| `engine run [flags]` | start the full pipeline: ingest, enrichment, rules, correlator, suppressions, API, webhook |
| `engine rules [-rules dir]` | print the loaded rule pack as a table and exit |
| `engine validate [-rules dir] [-sequences dir]` | validate rules and sequences, print a report; exit code 0 when everything loads, non-zero on error (CI-friendly) |
| `engine sigma -dir dir-or-file [-out file] [-strict]` | convert a Sigma corpus to the native rule format; report lists every skipped rule with its reason; exit 0 only with at least one conversion (and, under `-strict`, zero skips) |
| `engine doctor [-sensor sysmon] [-json] [-root path]` | diagnose rules, ports, credentials, sensor and console without starting services or sending telemetry; uses `SF_API_TOKEN` / `SF_INGEST_TOKEN` with fallback to the persisted install tokens; never prints credentials — see [DOCTOR.md](DOCTOR.md) |
| `engine report --alert ID [--interactive \| --notes file.json] --format md\|json --out file` | look up a real alert by ID and write a human report (Markdown or JSON) with findings, actions and analyst classification; does not change alert status or run responses — see [SOC integrations and reports](SOC-INTEGRACIONES-E-INFORMES.md) |
| `engine ingest-identity --name NAME [--host H ... \| --any-host] [--token-stdin]` | generate a per-sensor ingest identity (token + YAML entry for `-ingest-identities`); reads the token from stdin with `--token-stdin` instead of generating one — see [Per-sensor ingest identities](#per-sensor-ingest-identities) |
| `engine operator-credential --name NAME [--token-stdin]` | generate the credential of an active-response operator (token + YAML entry for `-respond-operators` v2); reads an existing token from stdin with `--token-stdin` — see [Active response](#active-response-kill_process-opt-in) |
| `engine scenarios list [-dir dir] [-only ids]` | print the detection-validation scenario library as a table (id, ATT&CK techniques, events, expectations, synthetic host) |
| `engine scenarios replay [-dir dir] [-ingest addr] [-api url] [-only ids] [-token t] [-tls] [-ca file] [-interval d] [-timeout d] [-host-suffix s]` | replay the library against a LABORATORY engine (loopback literal only) and verify every expected alert fires; exit 0 only when all expectations fire |
| `engine version` | print the engine version (a source build reports the newest released version of the changelog) and, when it was built from a git checkout, the commit and whether it had local changes |

#### Interactive terminal

Run `engine run -i` in a terminal. `1` / `2` / `Tab` switch between alerts
and the rule catalogue; `/` searches, `s` cycles severity, `Enter` opens
details, and `↑↓` / `PgUp` / `PgDown` / `Home` / `End` navigate.
`p` or space pauses only the presentation; detection, API and delivery
keep running. `Esc` returns or clears filters, `?` opens help, and
`q` / `Ctrl+C` stop the engine.

The panel retains 100 alerts and keeps historical selection steady.
Human output neutralizes telemetry control characters; structured evidence
is preserved. Webhook banners expose only scheme and host. Routed commands
reject unexpected positional arguments; the classic invocation is preserved.

#### `engine run` flags

Every runtime flag below works identically on the classic single-dash
path (no subcommand) and on `engine run`.

| Flag | Default | Meaning |
|------|---------|---------|
| `-addr host:port` | `127.0.0.1:7777` | NDJSON ingest listen address (`0.0.0.0:7777` to accept remote sensors, with `-token`, `-ingest-identities` or `-enroll`: without authentication beyond loopback the engine refuses to start) |
| `-allow-unauthenticated` | off | start even when the ingest or the API listens beyond loopback without authentication; only for an isolated network |
| `-api host:port` | `127.0.0.1:7778` | read-only HTTP API; `0` disables it; beyond loopback it needs `-api-token` (or `SF_API_TOKEN`), or the engine refuses to start |
| `-rules dir` | `./rules` | rules directory (falls back to the directory next to the executable) |
| `-sequences dir` | `./sequences` | kill-chain sequences directory for the correlator |
| `-beacons file` | `./beacons.yaml` | beacon detector profiles (C2 call-home over `network.connect`; empty disables) |
| `-intel dir` | `./intel` | offline threat-intel lists (`*.txt`/`*.list`: IPs, CIDRs, domains, URLs, hashes) matched against every event and re-read on change; nothing is downloaded; empty disables — see [Offline threat intelligence](#offline-threat-intelligence) |
| `-baseline-learn dur` | `24h` | per-host learning period before a never-seen process raises a low `baseline-new-process` alert (falls back to `SF_BASELINE_LEARN`); `0` disables — see [Per-host process baseline](#per-host-process-baseline) |
| `-thresholds file` | `./thresholds.yaml` | volumetric threshold definitions (A2: alert when N predicate-matching events accumulate in one window, optionally grouped by a field); a definition without `group_by` aggregates every matching event under one internal key — the alert's host is whichever event crossed the threshold; missing file disables, malformed file is fatal, hot-reloaded |
| `-v` | off | print every event received |
| `-reload-every dur` | `15s` | hot-reload interval for rules, sequences and suppressions; `0` disables |
| `-webhook url` | empty | POST every alert as JSON to this URL (SIEM/SOAR connector) |
| `-webhook-token t` | empty | Bearer token on every webhook delivery (falls back to `SF_WEBHOOK_TOKEN`) |
| `-notify file` | empty | YAML config with external notification channels (slack, telegram, email, ntfy); an existing file loads fail-loud at startup, a missing one starts with no channels; edited live from the console (Ajustes → Avisos externos, needs `-api-write`); empty disables — see [External notifications](#external-notifications-slack-telegram-email-ntfy) |
| `-elastic url` | empty | Elasticsearch base URL; alerts bulk-indexed into `<index>-YYYY.MM.DD` with the alert ID as deterministic `_id` — see [SIEM sinks](#siem-sinks-elasticsearch--splunk) |
| `-elastic-index prefix` | `sf-alerts` | index name prefix used with `-elastic` |
| `-elastic-api-key k` | empty | Elasticsearch API key sent as `Authorization: ApiKey` (falls back to `SF_ELASTIC_API_KEY`); empty disables the header |
| `-splunk url` | empty | Splunk HEC collector base URL; alerts POSTed to `/services/collector/event` — see [SIEM sinks](#siem-sinks-elasticsearch--splunk) |
| `-splunk-token t` | empty | Splunk HEC token sent as `Authorization: Splunk` (falls back to `SF_SPLUNK_TOKEN`); empty disables the header |
| `-api-token t` | empty | bearer token the local API requires on `/api/*` and `/metrics` (falls back to `SF_API_TOKEN`); `/api/health` stays open |
| `-api-cert file` | empty | TLS certificate (PEM) for the HTTP API listener; requires `-api-key`; hot-rotated on file mtime change; empty keeps plain HTTP — see [Local HTTP API](#local-http-api) |
| `-api-key file` | empty | TLS private key (PEM) for the HTTP API listener; requires `-api-cert`; empty keeps plain HTTP |
| `-api-write` | off | arm `POST`/`DELETE /api/suppressions` (falls back to `SF_API_WRITE=1`); writes go to the `-suppressions` file, which stays the source of truth; refused at startup when the API has no token beyond loopback |
| `-allow-kill` | off | arm `POST /api/respond/kill` (falls back to `SF_ALLOW_KILL=1`): active response, kill_process, SIGKILL fixed; REQUIRES `-api-token`/`SF_API_TOKEN` even on loopback and an openable `-respond-audit` (otherwise the surface stays disabled, loud); the name check protects against killing the wrong PID, not against malware disguising its identity |
| `-respond-operators file` | `./respond-operators.yaml` | YAML allowlist (`{version: 1, names: [ana, beto]}`, or version 2 with per-operator credentials, see [Active response](#active-response-kill_process-opt-in)) of operators allowed to run active response; missing file = empty allowlist = every action denied; malformed file is fatal; hot-reloaded on the `-reload-every` ticker |
| `-respond-protected file` | empty | optional YAML (`{version: 1, names: [...]}`) with extra protected process names, merged with the platform defaults (Windows: csrss/smss/wininit/winlogon/services/lsass under System32, the product's own binaries and OS-critical processes, see [Active response](#active-response-kill_process-opt-in)); malformed file is fatal; hot-reloaded |
| `-respond-audit file` | `./respond-audit.jsonl` | append-only JSONL audit file, one line per attempt (denials included), fsync per line, 64 MiB ceiling: beyond it every action denies with `audit_unavailable` until the file is rotated |
| `-token t` | empty | shared ingest token (falls back to `SF_INGEST_TOKEN`); empty disables auth |
| `-token-previous t` | empty | previous ingest token, still accepted during a rotation window (falls back to `SF_INGEST_TOKEN_PREVIOUS`) |
| `-ingest-identities f` | empty | YAML file of per-sensor ingest identities (falls back to `SF_INGEST_IDENTITIES`); events for hosts outside a sensor's binding are refused; hot-reloaded |
| `-ingest-cert file` | empty | TLS certificate (PEM) for the ingest listener; requires `-ingest-key`; empty keeps plain TCP — see [Ingest TLS](#ingest-tls-encryption-in-transit) |
| `-ingest-key file` | empty | TLS private key (PEM) for the ingest listener; requires `-ingest-cert`; empty keeps plain TCP |
| `-suppressions file` | `./suppressions.yaml` | operator allowlist YAML silencing rule/host pairs (expirations supported); empty disables |
| `-lifecycle file` | `./alert-lifecycle.json` | JSON file persisting alert triage status (acknowledged/closed + notes); empty keeps statuses in memory only — see [Alert triage](#alert-triage-lifecycle) |
| `-incidents file` | `./incidents.json` | JSON file persisting incidents (cases grouping alerts, with status, owner and timeline); empty keeps them in memory only — see [Incidents](#incidents-cases) |
| `-report-schedule spec` | `off` | write the executive report on a schedule: `off`, `daily@HH:MM` or `weekly@DAY@HH:MM` (24-hour local time, `DAY` one of `mon`…`sun`); each run covers the last day or week; anything else stops the engine, and so does a schedule with `-report-dir ""` or `-api 0` — see [Scheduled reports](#scheduled-reports-rep-2) |
| `-report-dir path` | `data/reports` | directory of the scheduled reports and their audit log (created `0700` on the first run; the default falls back to `<engine dir>/../data/reports` when only that one exists) |
| `-sla file` | empty | YAML file with the triage service levels per severity (`sla.example.yaml` spells out the defaults: critical 15m/4h, high 1h/24h, medium 4h/72h, low 24h/168h; info is not measured); a malformed or missing file stops the engine — see [SLA targets and compliance](#sla-targets-and-compliance) |
| `-store path` | empty | SQLite file persisting events and alerts beyond the in-memory rings (e.g. `./sf-store.db`); empty disables — see [Persistent storage](#persistent-storage-sqlite-opt-in) |
| `-store-retention dur` | `72h` | delete stored events/alerts older than this on a 5-minute ticker; `0` keeps everything |
| `-forensic` | `true` | freeze evidence bundles (alert + 5-minute host timeline, measured back from the triggering event's own timestamp so a skewed endpoint clock or an imported backlog still yields its context) for high/critical alerts; the timeline is ordered by the events' own times (equal times keep their arrival order) and the bundle states the trigger's time as `trigger_time` next to the engine's `captured_at`; `-forensic=false` disables capture and the API answers `501` |
| `-forensic-dir path` | `./forensics` of the working directory, or `<engine dir>/../forensics` when only that one exists | where evidence bundles are written (atomic per bundle, capped at 256 files) |
| `-pidfile path` | empty | write the process PID at startup and remove it on shutdown (lets `sf-console -Stop` stop an engine it did not start) |
| `-i`, `--interactive` | off | interactive TUI: live stats and alert feed in the terminal (degrades to the classic flat run when stdout is not a TTY) |

#### Backward compatibility

Invoking the binary without a subcommand keeps the historical behavior:
the single-dash flags above apply directly, exactly as in `engine run`:

```bash
bin/engine -addr 127.0.0.1:7777 -v    # same as: bin/engine run -addr 127.0.0.1:7777 -v
bin/engine run -i            # interactive TUI
```

---

## Part 8: Development, CI and performance

### Development & CI


Every push and pull request runs the same checks the maintainers run locally (`.github/workflows/ci.yml`, three jobs):

- **Go engine** — `gofmt` (no diffs), `go build`, `go vet`, `go test -race -count=1 ./...` (the engine is concurrent by design — G3 landed in CI), plus the OpenAPI drift guard (`scripts/dev-tests/check_openapi.py`, spec vs. `internal/api/api.go`) and the guard's self-test (`--self-test`: one positive plus thirteen negative fixtures that must produce findings).
- **Console** — hub: `bun install --frozen-lockfile`, `bun test`, `tsc --noEmit`; web console: same install, `bun test` (G1 landed in CI), `tsc --noEmit`, `next build`.
- **Sensor** — `cargo check --locked`, `cargo test --locked` (the platform-independent decoders: process fields, network/registry, DNS answers, SHA-256, heartbeat, delivery queue) and `cargo clippy --all-targets -- -D warnings` on the host, plus a Windows cross-check (`cargo check` and `cargo clippy` with `--target x86_64-pc-windows-msvc`, type/borrow check without linking — the ETW collector is Windows-first and this is the only way to verify it still compiles without a Windows host). The crate itself compiles on any OS; ETW ingestion is cfg-gated to Windows and refuses to run off-Windows.

Nightly (`.github/workflows/bench-nightly.yml`, also triggerable by hand), the pipeline bench runs the **real** engine over loopback with the documented baseline parameters (`scripts/dev-tests/bench -n 2000 -rate 1000`) in two passes on the same clock: a **rings** baseline, and a second identical pass with `-store` attached to a fresh SQLite file so the persistence overhead is measured, not assumed. The run summary records p50/p99 for both passes plus the store-overhead delta as data, alongside the runner identity and an fsync 4k dsync probe of the same medium the sqlite pass wrote to — the environment class that dominates the persistence tail, recorded per run because it is a datum of that run, not a property of the machine (a 15.8 ms stalls-class tail and a 1.8 ms fast-fsync tail were measured on different media with these exact parameters). The contract is enforced identically in each pass, and it is **advisory by design**: a p99 at or above the phase-1 contract (< 10 ms) raises a warning annotation for the next review, but never fails the job — only a pipeline completeness failure (lost alerts, in either pass) turns the run red, because that is a functional defect, not a performance one. The same script runs locally: `bash scripts/dev-tests/bench_nightly.sh` (ports 7777/7778 free).

The same workflow also fuzzes: a discovery step turns every `func Fuzz*` target in the module into one matrix job (`go test -run '^$' -fuzz` with a 5-minute budget per target, ten in parallel), so a new fuzz target anywhere in the tree enters the nightly rotation without touching the workflow, and the discovery job fails loudly if it ever finds none (an empty matrix would skip silently and look green). A failing input is preserved as a run artifact (`fuzz-crasher-<target>`), and every target doubles as an ordinary test through its seed corpus, so a crasher pinned into `testdata/fuzz/` fails the regular suite afterwards. Like the bench, the fuzz jobs are **advisory by design**: a crash reports a real defect on an input surface, it does not gate a merge.

To run the equivalent suite locally (Go 1.26+, bun, cargo via rustup, python3 with PyYAML):

```bash
make ci
```

Runtime telemetry is received from sensors/providers. Automated unit, DOM and browser checks use isolated fixtures; native smokes run actual binaries. These checks do not certify a live provider deployment.

### Measured performance


The phase-1 promise (p99 < 10 ms) is now measured, not assumed. `scripts/dev-tests/bench` is a load and latency harness: it streams process.create events that deterministically fire one seeded rule, listens on the engine SSE stream and measures every alert on the same clock — from the NDJSON line leaving the client to the alert frame arriving, i.e. the full pipeline (ingest parse, rule evaluation, alert build, broadcast) plus the SSE hop the console experiences.

Measured with `go run ./scripts/dev-tests/bench -n 2000 -rate 1000` against a live engine (loopback, Linux development VM, 23 rules loaded), three consecutive runs, 2000/2000 alerts produced and sampled each time:

```
latency p50 : 133-139 µs      latency p90 : 187-211 µs
latency p99 : 319-434 µs      latency max : 0.73-5.9 ms
throughput  : ~830 ev/s sustained at that rate cap
```

Two honest caveats the harness documents by design: the numbers are loopback on a development host — a Windows endpoint under real Sysmon load will see higher ingest-side latency, and the bench measures the engine, not the sensor; and the SSE fan-out is best-effort (slow subscribers miss frames instead of stalling the engine), so a burst at unlimited speed (~128k ev/s) shows the alerts still produced 2000/2000 while the bench client's frames arrive late — backpressure, not loss.

The nightly's second pass quantifies what the opt-in SQLite store costs on that same clock: in its most recent run, p99 moved from 365 µs (rings) to 870 µs with `-store` attached — a +505 µs (+138%) overhead recorded as data, not a verdict, with both passes still far inside the phase-1 contract. That is the price of the durable history described in [Persistent storage](#persistent-storage-sqlite-opt-in); the caveat above about real endpoints applies to both passes equally.

On a Windows 11 workstation (12 logical CPUs, Defender real-time protection on, 125 rules, SQLite on; 2026-10-30) the same harness measured about 7,300 events/s sustained over 16 loopback connections for events that raise no alert, with the store keeping up. When every event raises a high alert the pace is set by the evidence bundles: about 900 alerts/s with `-forensic` on, about 5,200/s with `-forensic=false`, about 11,000/s without the store as well. A bundle is one JSON file written synchronously per high/critical alert, before any response can act on the process, by design; during an alert storm that write paces ingestion and the detection latency grows to seconds. Recorded as data: the bundles are the evidence.

Run it yourself against a live engine (re-runs are safe: the bench
uses a per-run host, so the engine's 60 s alert dedup never swallows
a second run; engines started with `-api-token` need the same
credential passed to the bench):

```bash
go build -o bin/bench ./scripts/dev-tests/bench
bin/bench -addr 127.0.0.1:7777 -api 127.0.0.1:7778 -n 2000 -rate 1000
bin/bench -addr 127.0.0.1:7777 -api 127.0.0.1:7778 -api-token <token> -n 2000
```

### SOC imports and analyst reports

See [SOC-INTEGRACIONES-E-INFORMES.md](SOC-INTEGRACIONES-E-INFORMES.md) for the six collector formats, TLS/auth requirements, osquery schedule, Windows firewall timezone and offline phishing analysis. Reports contain analyst statements plus a frozen alert snapshot; they do not execute actions or change triage. Browser drafts are local to this origin, with ten report slots and explicit save/export/delete.
