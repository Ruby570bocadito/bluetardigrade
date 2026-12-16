# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
from 1.0 on, breaking changes to the event schema or the HTTP API come only in a
major version (the schema contract itself is documented in the OpenAPI spec and
guarded in CI). The version reported by `engine version` is
injected at link time from the release tag — see `.github/workflows/release.yml`
and the `make dist` target.

## [Unreleased]

### The command center becomes the only console, audit fixes and dependency rounds (2026-10-30 to 2026-12-16)

#### Console

- **The command center is the only console.** The console that grew section by section at `/v2` now serves the root, and the classic console is gone. Old links keep working through a permanent redirect to the same place: `/?view=alertas&alert=<id>` → `/alertas?alert=<id>`, `/?view=equipos&host=X` → `/equipos?equipo=X`, the feed and its filters → an Investigar query, `consulta` and `analista` → `/investigar?modo=sql|analista`, the detection views → `/deteccion?vista=…` (`inteligencia` → `indicadores`, `simulacion` → `validacion`), `informes` and `respuesta` → their tabs and filters, `estado` → `/plataforma`, the panel's Detección and Actividad tabs → `/analitica`, and `/v2/…`, `/movil`, `/clasica…` → the same page at the root. Notifications (Slack, Telegram, email, ntfy) link to `/alertas?alert=<id>`; the installed app opens on Inicio and keeps its id, so apps installed from the old phone view keep working.
- **What the classic console did, in the command center:** alerts into new or existing cases, suppression from an alert or a selection, the AI analyst on an alert, a selection or a case, bulk note, assignment and export, case severity and owner, counts on the section rail, linked alerts found in the stored history, carried-over saved searches, entity graphs of an alert and a host, the validation battery per tactic or on a selection with its run history, the unarmed-chain warning, manual enrollment, JSON Lines evidence export, a UTC clock, the demo badge, and two new places: **Analítica** (`/analitica`, the panel's charts with tables and CSV/SVG/PNG export) and the **NOC wall** (`/noc`).
- **Shortcut letters.** `g` and a letter open a section, and several letters changed meaning with the classic console: `g i` Inicio, `g a` Alertas, `g n` Incidentes, `g b` Investigar, `g e` Equipos, `g d` Directorio, `g t` Detección, `g r` Respuesta, `g o` Informes, `g l` Analítica, `g p` Plataforma, `g s` Ajustes and `g m` the NOC wall; `?` lists them and `Ctrl+K` opens the palette.
- **Accessibility.** The quiet text, keys and severity chips now meet WCAG 2.1 AA contrast on every page; `check_console_a11y` sweeps every section and tab.
- **Fixed on the way:** exporting a chart to SVG or PNG always failed; Respuesta could show the previous alert's forensic evidence after opening another one; saved searches could overwrite a store they could not read.
- **Removed:** the classic console's code and the packages only it used (`@radix-ui/react-select`, `@radix-ui/react-slot`, `@radix-ui/react-switch`, `class-variance-authority`, `clsx`, `tailwind-merge`), its light theme, and the README's animated clips of it (the screenshots are retaken from the command center).
- **No borrowed administrator while the session loads.** Until `/api/console/me` answered, every account was shown as «local · Administrador» with the triage buttons live (the server always refused the writes). The console now starts from a pending session with no rights and a neutral «…» chip, and the read-only notices wait for the real role; a console without accounts still falls back to the local administrator when the lookup fails. The «Motor offline» screen no longer pins the API to 127.0.0.1:7778: it points at `ENGINE_API_URL` (127.0.0.1:7778 by default).

#### Engine

- **Hits without a process identity no longer collapse into one alert per minute.** The alert dedup key was rule, host and process id, so every hit of a rule on a host from events that carry no process (pid 0) shared one key for the 60-second TTL: three registry run keys planted within a minute raised a single alert. Such hits now dedup by the event itself (rule, host, type and event id), as imported observations already did, so distinct events each raise and an exact replay of one stays silenced. From the 8 October audit (pull request #22). The shipped scenario library raises exactly the same 177 alerts in its 138 scenarios before and after, so no curated detection changes; the difference only shows when distinct process-less events hit the same rule on the same host within the TTL.
- **Fixes from the 8 October audit that never reached main.** Pull request #22 carried them, but it fell 469 commits behind with every touched file rewritten (CRLF, spaces for tabs), so they are ported one by one onto the current code, each with a test that fails without it. The alert-latency p95 is the nearest-rank percentile (rounding 0.95n down read one rank too high whenever it was whole, and a 20-sample window reported its maximum). The live SSE broadcast skips the JSON marshal when no console is subscribed, work it paid for every ingested event. The ingest boundary strips the search field separator from attribute values too, which reach the haystacks through `ObservationSearchFields` (the fuzz invariant now covers them). `truncateRunes` returns a value whose bytes already fit without the `[]rune` copy, on the ingest hot path and in alert summaries. Two items were left out on purpose: rejecting `min_count: 2` in beacon profiles (the evaluation reads every sample in the window, so such a profile fires from the third connection on, and rejecting it would break configurations that work), and the fsync before renaming a forensic bundle, which costs about 60% more per bundle write on Windows and stays an operator decision while bundles are written synchronously on the alert path.
- **A rejected ingest client reads the reason on Windows too.** The engine closed a refused connection (an AUTH line against an engine without a token, a wrong token, an over-long line) with the client's data still unread, and closing a socket with unread input sends a RST instead of a FIN: on Windows the RST discards the error ack before the client reads it, or fails the client's next write, so a sender that pipelined events behind its AUTH line saw "connection forcibly closed" instead of the cause. The engine now shuts its write side after the ack and discards what the client already sent, for at most one second or 1 MiB, before closing. The bundled sensors wait for the AUTH ack, so their handshake was not affected; `TestTokenlessEngineRejectsAuthLine` failed intermittently on Windows because of it, and a new test reproduces the case every time without the fix.
- **An alert queued at shutdown or at a channel change is no longer lost untried.** A notification worker whose context was cancelled in the same instant it popped a frame (Go's select picks uniformly between ready cases) counted that frame as dropped without any delivery attempt, although it had been queued before the shutdown and the drain promises every queued frame one best-effort try. Saving the notification settings in the console swaps the running channels the same way, so the alert in flight at that moment could vanish too. The popped frame now opens the drain under the same budget. `TestLiveSwapsWithoutLosingTheQueue` failed 45 times in 500 runs on Windows because of it (none in 1,000 now), and a deterministic test pins the case.
- **`-pprof-dir` closes the CPU profile on stop.** The stop function stopped the CPU profile but never closed `cpu.pb.gz`, so the handle stayed open until the garbage collector finalized it; Windows refuses to move or delete an open file, which made the profile test's cleanup fail intermittently. The test now runs with the GC off so the leak cannot hide, and fails every time without the fix.
- **Elasticsearch and Splunk deliver alerts again.** Since the boot-file split of `run.go` (088eaaa), a short variable declaration inside `startElastic`/`startSplunk` shadowed the returned sink: the engine announced `elasticsearch on …` / `splunk hec on …` and started the workers, but the alert loop received `nil` and never handed them an alert, so both sinks stayed at 0 sent / 0 failed / 0 dropped without a single error line. The sinks are assigned again and a unit test pins that a configured sink reaches the alert loop; `e2e_siem.sh` (both sinks, credentials, daily index, failure accounting) passes against the real binary. `v1.0.0-rc1` is not affected; installs that tracked `main` after 2026-10-21 are.
- **A damaged store file says what to do.** An engine started with `-store` on a file that is not a SQLite database (damaged, or another program's file) stopped with SQLite's own words only ("PRAGMA journal_mode=WAL: file is not a database (26)"). The fatal start now adds a line with the way out: move the file aside so the engine starts a new store, or restore it from a backup; the same applies to a malformed database image. Any other store error keeps its message unchanged.
- **Engine and collector fixes from a full pass on a Windows 11 host.** Known-software image globs now match with `path.Match` on every platform: on Windows `filepath.Match` only treats `\` as a separator, so after the `\`→`/` normalization a `*` crossed directories and `C:\Users\*\AppData\Local\Vendor\agent.exe` also tagged `C:\Users\bob\Downloads\x\AppData\Local\Vendor\agent.exe` as known, silencing its never-seen-process alert (and any rule with `exclude_known_software`). `Store.Close` closes the read-only handle of the database query surface too, which kept the SQLite file locked on Windows, and a store that cannot be opened names its path in the fatal error. The collector accepts files that start with a UTF-8 byte-order mark (Windows PowerShell 5.1 `Set-Content -Encoding UTF8`, or a pipe from a UTF-8 console) and refuses UTF-16 input (`Out-File`, `>`) with the conversion command instead of `line 1: expected a JSON object`. `engine scenarios replay` keeps each event's own host (plus the per-run suffix) and looks for the expected alerts on all of them: the two cross-host chains could not complete on a clean engine and only passed on leftovers of earlier replays. The `-forensic-dir` help and the operations guide now describe the real default (`./forensics` of the working directory, or `<engine dir>/../forensics`).
- **Engine and collector polish from the Windows test pass.** Windows PowerShell 5.1 puts a UTF-8 byte-order mark in front of what it pipes to a native program when the console code page is 65001, and Notepad or `Set-Content -Encoding UTF8` write one too: the ingest now drops it from the first line of a connection (it turned `AUTH <token>` into a refused handshake), and `engine secret-write`, the legacy raw secret files and the `--token-stdin` of `engine ingest-identity` and `engine operator-credential` drop it from the secret or token (an AD bind password or a stored token hash used to carry an invisible first character); UTF-16 secrets are refused with the fix. When the ingest port is held by a program that is not an engine, the engine now exits 1 naming it instead of exiting 0 with «stop it: sf-console -Stop» (another engine, detected through its API for up to 3 s while it starts, still gets the graceful exit), and a busy API port explains that the console cannot reach the engine while detection keeps running. The collector gains `-skip-invalid`: malformed records are skipped, reported by line number (never by content) and counted, and input with no valid record still fails; by default it still stops at the first one, and the error now names the option. `engine version` reports the newest released version of the changelog (`v1.0.0-rc1`, not `v1.0.0`; a test keeps the default and the changelog in step) and, for a build from a git checkout such as the installer's, the commit and whether it had local changes. The command list of `engine --help` sizes its column to the longest name, so `ingest-identity`, `operator-credential` and `secret-write` no longer run into their descriptions. The operations guide records the throughput measured on Windows 11.

#### Sensor, installers and launchers

- **A file that cannot be read no longer holds process events or the sensor's shutdown.** The `process.create` event waited for its image hash on the single enrichment thread: one read the kernel never completed (an oplock, a hung filter driver) stalled every event queued behind it and the stop of the service. The read now runs on a helper the event waits for at most six seconds; while the helper is held, events go out without a hash (counted in `hash_dropped`) instead of queueing.
- **Registry, network and DNS events of short-lived processes keep their process name and user.** Those events arrive through another ETW session about a second after the process start and end, by which time the PID had been forgotten: a `reg.exe add ...\Run` produced a `registry.set` named `pid 1234` with no user. An exited process now stays in the table for 60 seconds; a start that reuses the PID replaces it.
- **The sensor service restarts after an error, and an engine that restarts during boot no longer leaves it stopped.** `sf-etw -Install` now sets the service's failure-actions flag (`sc.exe failureflag`): without it Windows only restarted the service after a crash, not after the error exit the sensor reports. A connection the engine cuts or leaves unanswered during the TLS or `AUTH` handshake is retried with backoff like an unreachable engine; a rejected token and a certificate that does not verify still stop the sensor with the reason in the log.
- **The heartbeat stops announcing telemetry the sensor has lost.** When the network/DNS/registry or the file ETW session ended on its own (stopped with `logman`, or failing), only a log line said so and the inventory kept showing `network+dns+registry`. Those streams now leave the capture label until the session is running again, the session is restarted with backoff, and the kernel session ending without a stop request ends the sensor with an error so the service manager restarts it.
- **Stopping the sensor saves its queue first.** Shutdown waited without limit for the memory sweep, up to 512 pending YARA scans and a TCP connect with no timeout before handing up to 50,000 queued events to the spool; `Stop-Service` killed the process before that. The queue now goes to the engine or the spool first, the sweep and the scanners stop between two regions or files, the connect has a five-second ceiling, and a worker that is still busy is left behind after two seconds.
- **The sensor does not send its token in clear to another machine.** Without `--tls-ca`, `AUTH <token>` and `ENROLL <token> <host>` crossed the network readable by anyone on the path. The sensor now refuses to send a token over a plain connection unless the engine is on the same machine, and `sf-etw -Install` refuses a remote `-Addr` without `-TlsCa` before changing anything. `--allow-plaintext-token` (sensor) and `-AllowPlaintextToken` (`sf-etw`) accept the risk explicitly, for a lab or a link protected below.
- **A file still held by its writer is scanned once it is released.** YARA scanning is triggered by the write, usually before the writer closes the file; the read failed with a sharing violation, and the file was remembered as scanned so it was never read again. Such a read is retried after 0.5, 2 and 8 seconds, and a file is remembered only after it was actually scanned.
- **`sf-etw -Install` passes `-TokenFile` and `-EnrollTokenFile` to its elevated step.** Run from a normal terminal, the relaunch forwarded `-Token` and `-EnrollToken` but silently dropped the file variants, installing a service without its token. Both travel now, with absolute paths, and a file that does not exist is reported before the UAC prompt.
- **The installers report the firewall rule truthfully.** A non-elevated `install.ps1 -Firewall` without a token said the existing rule was removed although `netsh` had failed; the manual command it printed omitted `profile=domain,private` and would have opened TCP 7777 on public networks; and a non-elevated uninstall left the inbound rule in place without a word. The outcome of each `netsh` call is checked, the printed command is the one the installer runs, and the uninstaller says when the rule is still there and how to remove it.
- **The sensor service keeps its data in `ProgramData\bluetardigrade-sensor`.** The old location, `ProgramData\bluetardigrade\sensor`, is also where a server install keeps the sensor's source crate: tokens, spool and log landed in the source tree and `sf-etw -Uninstall -Purge` deleted the sources. `sf-etw -Install` moves the data of an existing service to the new directory; a directory that is a source tree, or that is not restricted to SYSTEM and Administrators, is never touched.
- **Stopping or removing the sensor no longer leaves its ETW sessions running.** A sensor ended by `Stop-ScheduledTask` or by a service removal could not stop its own sessions, which stayed in the kernel until the next boot. `server.ps1 -Action Stop/Remove`, `sf-etw -Uninstall` and the uninstaller stop the three sessions by name, and the uninstallers wait for the service to stop before deleting it and say so when its files could not be removed.
- **The `sf-*` commands work from a profile with accented characters, and the uninstaller no longer rewrites the PATH through `reg.exe`.** The command shims embedded the install path in the ANSI code page while `cmd.exe` reads batch files in the console's code page, so an install under `C:\Users\José` could not start anything. The shims now locate the install from their own path (`%~dp0`) and are pure ASCII. The uninstaller edits the user PATH through the registry API, like the installer, instead of parsing `reg query` output that garbled such entries.
- **A damaged spool line no longer discards the rest of the spool, and the in-memory queue is bounded in bytes.** A line with invalid UTF-8 (a write torn by an abrupt stop) ended the replay and the remaining events were deleted with the file; it is now skipped and counted. The queue, limited only to 50,000 lines of up to 32K characters each, also stops at 64 MiB and overflows to the spool.
- **The Sysmon sensor recovers after its log is cleared, and never skips an event it failed to send.** After the Sysmon log was cleared or Sysmon reinstalled, the saved bookmark was above every new record and nothing was sent again while heartbeats continued; the bookmark is now dropped, with a warning, when it is past the end of the log. It also advanced before the event was written, so a failed send stored the id of an event that never left; it now moves only after the send.
- **The container's base images are pinned by digest.** `golang:1.27-alpine` and `alpine:3.24` were referenced by tag only, which can be moved to different content.
- **Development on Windows.** A `.gitattributes` keeps Go, shell, Make and Rust files at LF whatever `core.autocrlf` says (with Git for Windows' default, `gofmt -l` and the first step of `make ci` flagged all 341 Go files); new clones and every file git checks out from now on get LF. `scripts/windows/smoke_respond.ps1`, the real kill-path smoke, now runs on Windows PowerShell 5.1 as well as pwsh (29/29 on 5.1): denials are read from the 5.1 `WebException`, `Invoke-WebRequest` uses basic parsing (Windows 11 has no Internet Explorer engine) and the operators file is written without a byte-order mark. The sensor answers `-h`/`--help` with its usage and exit code 0. `scripts/dev-tests/README.md` gains the Git Bash notes (python3 alias, ripgrep, `-race` needing cgo, `CONSOLE_CHROMIUM_PATH`, the PowerShell byte-order mark).
- **Updating an old installation no longer breaks the engine build.** A Go file deleted upstream stayed behind in an updated install (git stops tracking it, and the zip overlay copies without removing), so the next `go build ./cmd/engine` failed with dozens of "redeclared in this block" errors: an install from 5 October kept the monolithic `internal/api/api.go` after it was split into `auth.go`, `alert_status.go`, `catalog.go` and others. `install.ps1` now moves such files aside as `<name>.go.stale-<date>` before building: on the git path, untracked `.go` files under `cmd`, `internal` and `pkg` that the history shows were deleted (a file never committed is someone's new work and stays); on the overlay path, `.go` files the downloaded tree no longer ships. Nothing is deleted, and each move is reported.
- **The command line speaks one language.** The launchers were in English while the console account tool (`sf-console -AddUser`, `-RemoveUser`, `-ResetMfa`, `-RequireMfa`, `-SetGroups`, and the first account `sf-start` offers) asked and answered in Spanish. Its questions, errors and confirmations are now English too ("Password for ana:", "account ana created (admin)"); the console itself keeps its Spanish and English interface.
- **The launchers say who holds each port and no longer mistake another program for the console.** `sf-console` and `sf-status` only checked whether something answered on 7777, 3003 and 3000, so a video render serving on :3000 made `sf-console` print "console already running" while `sf-status` called it stopped. Each port is now traced to its process: this installation's (by path or pid file) shows as running with its pid, another program is named with the script it runs (`node.exe (remotion-cli.js, pid 21516)`), and a process started as administrator is reported as such. When another program holds the console port, `sf-console` moves the console to the next free port and remembers it in `run\console.port`, so `sf-start`, `sf-status` and the browser follow it; an explicit `-ConsolePort` that is taken stops with a suggestion instead. Every start confirms what it did ("engine started", "hub started", "console started (:3001)"), `sf-status` prints a coloured table with the console address, `sf-stop` only reports leftovers of its own, and the new `sf-console -Restart` restarts just the console. After `sf-start` creates the first account it restarts a running console itself, so sign-in applies at once instead of asking for `sf-stop` and `sf-start`.

#### Audit fixes

- **A notification channel can no longer be pointed at another host with its stored secret, nor read the engine's environment.** `PUT /api/settings/notify` kept the stored token or password when the `url`, `api_url` or `server` of a channel changed, and resolved any `token_env`/`username_env`/`password_env` name against the engine process: with `-api-write`, a channel aimed at a foreign server with `token_env: SF_API_TOKEN` and one "send test" delivered the secret. A changed destination now requires the secret again, and the API only accepts environment names starting with `SF_NOTIFY_` (a name the file already had is kept while channel and destination stay the same; the YAML file itself is not restricted).
- **The sign-in throttles block before checking, and domain sign-in is also throttled per account.** Both throttles were consulted after the token comparison or the LDAP bind and only on failure: a blocked address kept sending guesses to the domain controller, and a correct credential still answered 200. Past the budget every request now answers 429 until the window ends, whatever the credential, and nothing reaches the directory. Domain sign-in counts failures per target account as well as per address (the address is the console's for every user).
- **A slow or silent domain controller no longer holds the engine's startup.** The first Active Directory sync ran before the API and the detection pipeline started, with no deadline on the TLS handshake (none at all on the StartTLS path): a server that accepted the connection and said nothing left the engine without detection for good. The first sync now runs in the background, connection and handshake share a 15-second deadline, and `timeout_ms` of the domain sign-in covers the bind and the search, not only the handshake.
- **Retention and ordering no longer trust the sender's clock.** Events and alerts were pruned and sorted by the timestamp the sensor declared: one dated 2100 was never pruned and stayed on top of every listing, a backdated one was deleted within five minutes, and a year outside 1678-2262 overflowed. Rows now carry `received_at` (existing databases are migrated on open) and retention runs on it; a timestamp ahead of the engine clock sorts as "arrived now" while the stored evidence keeps the declared value; events dated before 1970 or from 2200 on are refused at ingest with a clear error. Imported old logs are therefore kept for the whole retention window, counted from the import.
- **The Active Directory service account password is not sent to a server the request names.** `POST /api/ad/test` and `PUT /api/settings/ad` accepted a new `server`, `port` or `bind_dn` and used the stored credential against it. A request that changes any of the three must now carry `password`.
- **The read-only SQL surface bounds memory, not only rows.** `SELECT hex(zeroblob(900000000))` is one row. A single value above 16 MiB is now refused by SQLite before it is built, and a result is cut at 32 MiB with `truncated: true`.
- **Overlapping saves of the Active Directory settings no longer undo each other.** Each `PUT` merged its fields into the configuration it had read before waiting for the write lock, so the second of two overlapping saves silently reverted the first.
- **The triage file survives a power loss, and a bulk assignment writes it once.** The alert lifecycle file was renamed into place without being flushed, so a power cut could leave it empty and the engine refuses to start on a triage file it cannot read. It is flushed first. Assigning a selection of alerts rewrote the whole file once per alert (up to 500 times, holding the lock); it is now a single write.
- **Large Active Directory groups sync with their members.** A group above the server's value-range limit (1500 members by default) is returned as `member;range=0-1499`, which the connector read as an empty group: no membership edges, and the posture findings that depend on them saw nobody. Every range is now followed.
- **Baseline and inventory are saved on shutdown and retried after a failed write.** Up to 30 seconds of learned baseline and fleet inventory were lost at every stop, a failed write lost what had been learned for good, and a failing retention pass was silent. There is a final save when the engine stops, unsaved entries are kept for the next attempt, and a prune error is logged.
- **Accounts limited to host groups no longer reach the scenario battery or the active-response internals.** `/api/scenarios*` now answers 403 to them like the other platform surfaces, and `/api/respond/state` tells them only that the surface is armed (no file paths, operator or protected-process counts, or audit size).
- **Server-side failures no longer return local paths.** The respond audit, the host-groups editor and the scenario routes answered a 500 with the raw error, file paths of the engine host included. The body is now fixed and the detail goes to the engine log.
- **The AI analyst answers when its view is opened directly.** Loading the console on `?view=analista` (or reloading there) left the panel listening to nothing: it subscribed before the socket existed and never again, so an analysis showed "analysing" for good. The panel now subscribes when the channel comes up, and an alert handed over from the queue waits for it instead of being dropped.
- **A follow-up question and "Retry" address the alert that was analysed.** The question went to the newest alert in the queue, and "Retry" to the first alert with the same rule name, possibly on another host. Both now use the alert of the conversation, which stays highlighted in the list, even after it has left the live queue.
- **Analyses no longer mix, and a lost connection ends them.** Every analyst request carries an id that the hub echoes on each frame; the panel ignores frames of any other request. When the socket drops, the panel stops waiting and says so, and the hub cancels that console's analyses and their provider calls instead of holding its two slots for up to two minutes.
- **The analyst hub no longer sends telemetry to sockets.** Every connection received a snapshot and the live broadcast of all machines' events, alerts and stats, which the console stopped using long ago. An account limited to host groups was kept away only by not being given the hub token, which does nothing on a hub that runs without one. The hub now keeps that copy for the analyst alone; `console:snapshot`, `console:event`, `console:alert`, `console:alert_lifecycle`, `console:stats`, `console:suppressions` and `console:sequences` are gone.
- **With `HUB_ACCESS_TOKEN`, the hub's status needs the token.** `/` and `/health` told anyone on the network the engine endpoint, the provider URL and model, the allowed origins, the first rules and the counters. They now require `Authorization: Bearer <token>`; without it `/health` answers `{service, status}` and `/` answers 401. A hub without a token (loopback) is unchanged.
- **Another site cannot make the console query the engine.** The engine proxy checked for a cross-site browser context only on writes. On the default console (loopback, no credentials) a page elsewhere could fire reads with a cost, such as a reputation lookup that spends VirusTotal or AbuseIPDB quota. Cross-site reads are refused; the console's own requests, a typed address and clients without browser headers are not affected.
- **Administration reads need an administrator.** A viewer or an analyst could read the notification and Active Directory settings, the enrollment tokens and pending machines, the active-response audit and `/metrics`, whose writes are an administrator's. Those reads now answer 403 to the other roles; the Respuesta activa view says the audit is an administrator's read, and the Hosts view shows no enrollment state.
- **The analyst reconnects for as long as the tab is open.** The client gave up after ten attempts, so a hub started a minute after the console stayed offline until a reload.
- **The hub's copy of alerts is not duplicated or stale after an engine restart.** Each reconnection replayed up to 160 events and 48 alerts on top of the ones already held, and nothing was dropped when the engine went away, so the analyst could answer from a copy the restarted engine no longer had. The copy is cleared when the engine goes down and before each replay, and a record already held is not stored twice.
- **A frozen engine no longer looks connected to the hub.** The hub waited on the engine's event stream with no deadline; a half-open connection kept `/health` on "connected". The stream is dropped and reopened after 45 seconds without a byte (the engine sends a heartbeat every 15). Stats are polled one request at a time, so a slow engine cannot stack them or let an old answer overwrite a newer one.
- **Refused analyst requests do not spend the minute's budget.** A click while two analyses were running, or with the analyst not configured, used one of the ten requests per minute. Slots and configuration are checked first, and the budget follows a monotonic clock rather than the wall clock.
- **Links and images in the analyst's answer are not rendered.** The answer is model output over telemetry an attacker can write; a crafted command line could make it show a clickable link or load an image from anywhere. Their text is kept, the element is not.
- **The sign-in lockout counts once, and the shared token has an attempt limit.** The failure counters lived in a module that the console loads twice (request proxy and routes), so each copy could keep its own count. They are shared now. A console gated by `CONSOLE_ACCESS_TOKEN` alone had no limit at all on wrong tokens: they are limited to ten per client address and two hundred overall per five minutes, at the sign-in form and for HTTP Basic.
- **More of the console follows the chosen language.** In English, the alert history errors, the export tooltips and the "could not reach the engine" message were Spanish, and the analyst always answered in Spanish with Spanish step labels. The analyst now answers and labels its steps in the console's language. The sign-in pages are still Spanish only.
- **The console's own API pins the Host on reads too.** `/api/console/me`, `/api/console/audit` and the accounts list did not check the Host header or, for two of them, a cross-site context. They share one guard with `/api/hub-token`.
- **Long-lived parent processes no longer vanish from parent resolution.** The enricher forgot a process after 30 idle minutes, so on an ordinary IIS or SQL server `enrichment.parent_name` came back empty and the webshell, Office-spawns-shell and browser-spawns-shell rules went mute. A process now stays known until it terminates, its PID is reused or the per-host cap needs room (a parent that keeps spawning is the last to go); only a host silent for 24 h is retired.
- **"One account on three hosts in one hour" means one hour.** A user-scoped sequence added up the hosts an account touched without ever ageing them, so three hops spread over an afternoon fired a 1 h chain. Only hosts hit inside the window of the newest one count, and the alert lists just those.
- **Every suppression of a rule is evaluated, not only the first.** With two conditional entries for one rule the second was never tried, and a conditional entry hid a later unconditional one. The alert path now checks all the entries for the rule/host pair.
- **Converted Sigma rules honour Sigma escaping, `null` and unique ids.** `'\\\\host\\share'` was emitted with every backslash doubled and never matched, and `\*` became backslash plus wildcard; `Field: null` became the literal `<nil>`. Escapes are now processed (`\\` is one backslash, `\*` and `\?` are literal), `null` converts to "field empty" (or skips the rule under a modifier), and the branches of a split OR get distinct ids (`<uuid>-or1`, `-or2`…) instead of sharing one. Rules converted earlier should be regenerated; a pattern written `\*` meaning "backslash, anything" must be written `\\*`.
- **Active response protects system processes by path, not by name.** A binary named `lsass.exe` in any folder was reported `process_protected` and could not be killed. Protection now applies to csrss, smss, wininit, winlogon, services and lsass under `System32`, to the product's own binaries beside the engine, and to any process Windows marks critical; the check is repeated on the handle that performs the kill.
- **The process baseline cannot be talked into learning a tool silently.** A new name was learned even when its novelty was dropped by the 10-per-hour limit, so ten decoy names bought silence for the next one. A dropped novelty is no longer learned and is reported when budget returns, and a host with a full table (4096 names) keeps reporting unknown names instead of going quiet.
- **The LSASS memory-access rule tests the access bit instead of a list of masks.** It matched five exact masks; adding any unrelated right (`0x1438`, `0x1f3fff`, `0x1011`) evaded a critical rule. It now fires on every mask that includes `PROCESS_VM_READ`. Expect more alerts from tools that legitimately read LSASS; suppress those by rule and process.
- **`gt` and `lt` only compare numbers.** `lt 1024` matched every event that lacked the field, and non-numeric values fell back to alphabetical order. Both operators are now false unless both sides are numbers.
- **Rule files with a duplicate id, no id or name, or an unknown `event_type` fail to load.** A typo such as `process.created` loaded and never fired, and two rules sharing an id were indistinguishable in alerts and suppressions. The load now stops with the file and rule named (on hot reload the previous set stays active).
- **A late event can no longer reset a beacon detector, and duplicate timestamps do not blind it.** One sample older than the window wiped up to 64 samples and the cooldown mark; two connections with the same timestamp voided the regularity test for as long as they stayed in the ring. The stale sample is ignored while the destination is active and equal timestamps count once.
- **Beacons that sleep for minutes are detected.** The shipped profiles only saw cadences of up to about 80 s. A third profile, `bcn-periodic-slow` (medium), covers intervals from 75 s to about 34 minutes over a 4-hour window and tolerates implant-style jitter; with several profiles loaded, one profile holds at most half of a host's beacon keys. Fixed-timer software will match it: add those services to `exclude_domains`.
- **Evidence bundles survive a skewed endpoint clock, and the flight recorder is bounded in bytes.** The bundle window was measured from the engine's clock but filtered by the sensor's timestamps, so a skewed endpoint or an imported backlog produced a bundle holding only the trigger; the window is now anchored on the triggering event. The per-host ring is capped at 4 MiB as well as 256 events (it could reach about 16 GiB on a feed of oversized events).
- **The active-response cooldown treats `HOST`, `host` and ` host` as one machine.** The key used the literal host string while the host check ignored case and spaces.
- **A critical alert's webhook is no longer dropped behind a burst.** With 8 deliveries in flight the next one was discarded whatever its severity. Up to 64 deliveries now wait, the most severe go first, and when the queue is full the lowest severity is the one dropped (and counted in the log).
- **A silent connection can no longer park the TLS ingest listener.** Past the 512-connection cap the engine answered "connection limit reached" from the accept loop itself; over TLS that write runs the handshake, which waits for a ClientHello with no read deadline, so one mute peer beyond the cap stopped every sensor from connecting. The refusal now runs off the loop with a deadline in both directions, bounded to 64 pending refusals.
- **The Windows rule pack ignores case, and encoded PowerShell is caught in every spelling.** Image names, paths and registry keys are case-insensitive on Windows, but 69 conditions compared exact bytes: `WMIC.exe`, `reg SAVE hklm\sam` or `COMSVCS.DLL` raised nothing. `rules/windows/` now uses the `i*` operators, with two new ones, `ineq` and `inot_in`. The encoded-command rules accept any prefix PowerShell accepts (`-e`, `-ec`, `-enco`…, `-w`/`-win` for the hidden window), `/` and Unicode dashes, and `pwsh.exe`; `-Encoding` stays out.
- **A threshold rule at its key quota recovers when its keys expire.** A rule grouped by source address that once reached 2048 keys never counted a new address again, because nothing purged its expired keys. They are purged (at most once a second) before a new key is refused; live keys are still never evicted.
- **Slow history queries no longer stall detection.** The SQLite store shared a two-connection pool between the API readers and the detection loop's inserts; two slow scans held both. Writes now have a connection of their own and readers a pool of four.
- **Domain sign-in resolves the role from the account that authenticated.** The post-bind search matched `sAMAccountName` OR `userPrincipalName`, so a user whose UPN prefix was another account's name could receive that account's groups. The search keys on the attribute the typed form names, refuses an ambiguous result, and refuses a `DOMAIN\user` prefix that is not this directory (set `domain:` in the config when the NetBIOS name differs from the first DNS label).
- **The console reopens the live stream after a non-200 answer.** A 502 from the proxy while the engine restarted (or a 401) left the `EventSource` closed for good: stats kept updating but no new alert appeared until a reload. It is recreated with backoff.
- **The ETW sensor never opens images on another machine, and bounds hashing time.** The process-start event waits for the image hash; a binary run from a slow share held that thread and everything queued behind it, and made SYSTEM authenticate against the host in the path. UNC paths are no longer hashed or YARA-scanned, and a single hash gives up after five seconds.
- **Privileged directories are created restricted and a foreign one is refused.** `install.ps1 -Server` and `sf-etw -Install` wrote into `ProgramData` folders any local account could have prepared (a planted toolchain later run elevated, or an entry of its own on the folder holding the tokens). The server root and the sensor data directory are now created with their final ACL, and an existing one is accepted only if its owner and every entry are SYSTEM or Administrators.

#### Dependencies and toolchain

- **Console and hub: Socket.IO's transport layer patched.** Both lockfiles move ws from 8.21.3 to 8.23.2 (GHSA-37g9-w4hg-h9qr, memory exhaustion through unbounded automatic pong replies, fixed in 8.23.0). That takes engine.io-client 6.6.9 in the console and the hub and, in the hub, engine.io 6.6.13 (GHSA-c8pq-854x-25q2 and GHSA-v775-f652-7rv6, two denial-of-service bugs fixed in 6.6.13 and 6.6.12) and socket.io-adapter 2.5.9: the first release of each that accepts ws ^8.23. socket.io and socket.io-client stay at 4.8.4, the latest, whose `~` ranges already admit the fixed releases, so the manifests do not change and the lockfile diffs touch nothing else.
- **Go dependencies brought up to date.** Dependabot's grouped update (pull request #57) is merged: x/crypto 0.36 to 0.54 (pulled in by go-ldap's NTLM), go-ldap 3.4.15, the asn1-ber 1.5.8 release (which supersedes #26), modernc sqlite 1.61.0 with libc 1.79.0, x/sys, x/term and x/text, plus minor indirect bumps. On top of it x/crypto goes to 0.56.0 and x/text to 0.41.0, which clears the five advisories govulncheck still listed in required modules (none was reachable from the code): `govulncheck ./...` now reports no vulnerabilities at all.
- **deps-audit: a documented, expiring ignore for the website's minimatch.** GHSA-g3hv-75wg-m249 (minimatch glob-expansion denial of service, published 2026-10-31) is fixed only in minimatch 11, and it reaches `website/` through the ESLint toolchain alone: eslint and its plugins pin `^3`, typescript-eslint `^10`, and even the latest eslint (10.14) asks for `^10.2.6`. No usable fixed version exists, it runs only at lint time over the repository's own patterns and nothing of it ships in the static site, so `website/osv-scanner.toml` ignores it with that reason until 2026-12-31, per the deps-audit policy. The console and hub lockfiles are clean.
- **Dependency advisories cleared; `deps-audit` green again.** The console and the website move to Next.js 16.4.3 (GHSA-2464-fhr4-w9xw, GHSA-673q-mjm6-r5xr, GHSA-p3m5-59mp-jv5r, fixed in 16.4.1), and the website's transitive zod to 4.6.7 (GHSA-mrhx-c7xc-m3w5). The sensor lockfile takes the patched wasmtime 48.0.8 family used by the YARA engine (RUSTSEC-2026-0422, -0423, -0424), crypto-bigint 0.7.10 (RUSTSEC-2026-0387; 0.7.5 was also yanked) and ctutils 0.4.7 (RUSTSEC-2026-0385); every bump stays inside its semver range and the lockfile diffs touch nothing else. osv-scanner had been failing since 2026-10-23, which also kept the lifecycle guard and `cargo audit` from running; both pass now (the `rsa` exception in `.cargo/audit.toml` still applies, since audit-check runs from the repository root). The website's ignore for GHSA-vfj7-8cjw-p6xm no longer matched anything and was removed, as the policy asks for unused ignores.
- **Sensor: ecdsa 0.17.1.** RUSTSEC-2026-0675, published after the 2026-12 dependency round, turned the scheduled `cargo audit` red: in `ecdsa` 0.17.0, signing prehashed messages on curves whose order is not byte-aligned (P-521) can reuse the nonce and expose the private key. The sensor pulls `ecdsa` in through yara-x with `p256` and `p384` only, so the vulnerable path is not reachable, but the audit flags the version. `ecdsa` moves to 0.17.1 and `elliptic-curve` to 0.14.3, inside the ranges yara-x declares; no crate is added or removed, and the yanked-`ecdsa` warning is gone too.
- **Sensor: wasmtime 48.0.11 and serde_json 1.0.157.** `cargo audit` listed 25 RustSec advisories against the sensor lockfile, unseen in CI because the failing osv-scanner step runs before it: 22 in wasmtime 48.0.8, the WebAssembly runtime of the YARA engine (yara-x 1.22), published on 2026-11-16 and 2026-12-04 and patched in the 48.0 line by 48.0.11, and three in serde_json 1.0.154 (RUSTSEC-2026-0649, -0650 and -0659), patched in 1.0.157. The wasmtime crates and their Cranelift companions move together to 48.0.11 and 0.135.11, and serde_json to 1.0.157, all inside the ranges yara-x and the sensor declare; no crate is added or removed. The `rsa` exception in `.cargo/audit.toml` still applies, and the scan's warnings (unmaintained, unsound and yanked crates) are unchanged and do not fail it.
- **Console and website: semver patched.** GHSA-rfgr-cjwv-66j6, a ReDoS in semver's range parsing published on 2026-12-15, turned the scheduled `osv-scanner` step red on two lockfiles. The console's only semver, pulled in by sharp, moves from 7.8.5 to 7.8.6; in the website, the top-level 6.3.1 used by babel and the eslint plugins moves to 6.3.2, and the three 7.8.5 copies nested under typescript-estree, is-bun-module and sharp move to 7.8.6. The ranges semver parses here come from package metadata and build configuration, not from users, so the slow path is not reachable, but the scanner flags the versions. Every new release stays inside the ranges its dependents declare, so the manifests do not change and nothing else in either lockfile moves.
- **Website: the lint toolchain's advisories cleared and the minimatch ignore retired.** The website lockfile takes cross-spawn 7.1.2 under eslint (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f, command and argument injection on Windows, fixed in 7.1.0 and 7.1.1) and typescript-eslint 8.75.0 through eslint-config-next, whose typescript-estree moved to minimatch 11 (11.0.13 here; GHSA-c859-jr93-m5j4 is fixed in 11.0.8). minimatch 11 brings one new transitive package from its own author, @isaacs/nonrecursive-glob-match 1.1.0. Both bumps stay inside the ranges eslint and eslint-config-next already declare, so `package.json` does not change. With minimatch 10 gone, the expiring ignore for GHSA-g3hv-75wg-m249 (minimatch 7.0.0 to 11.0.1) no longer matches anything, since eslint's own minimatch 3.1.5 is outside it, and it is removed from `website/osv-scanner.toml`, as the policy asks for unused ignores.
- **Go 1.26.11.** `go.mod`, the installer's portable Go and the README move from 1.26.10 to 1.26.11, the patch release that fixes the standard-library advisories `govulncheck` reported (net/http, crypto/tls, crypto/x509, net/textproto). The `deps-audit` workflow had been failing on them.
- **Go 1.26.12.** `go.mod`, the installer's portable Go and the README move from 1.26.11 to 1.26.12, the patch release that fixes three net/http advisories published on 2026-12-08 that `govulncheck` finds reachable from the engine (GO-2026-7049, GO-2026-7051 and GO-2026-7052, through the `http.Client` calls of the ntfy notifier, the API health check and `doctor`). The scheduled `deps-audit` run of 2026-12-07 predates them, so the workflow would have failed on them at its next run.

#### CI and website

- **CI builds the landing page and runs the sensor tests on Windows.** The new `website` job installs `website/` from its lockfile, lints it and runs `next build` on every push and pull request: the landing page had been failing TypeScript and ESLint on main without any job noticing. The new `sensor-windows` job runs `cargo test --locked` natively on a Windows runner, the only place where the Windows-only modules of the sensor (collector, transport, enrollment, service) link and their tests run; until now CI only type-checked them through the cross-check, which is how a YARA worker test that failed on every Windows host stayed green.
- **The Windows CI job fails when `go test` fails.** Under `pwsh` a step only reports the exit code of its last native command, so a red `go test -count=1 ./...` followed by two green smokes passed: three tests asserting POSIX `0600` modes (which Windows cannot report), the known-software separator test and the store/database-query tests fail deterministically on Windows and had gone unseen. Each command now checks its own exit code, the mode assertions run where modes exist, and the kill-path tests that need `/proc` skip explicitly elsewhere (the Windows kill path keeps its real smoke). Developer tooling runs on Windows too: the YARA worker test compares against the JSON-escaped path, `notify_receiver.py` no longer calls the POSIX-only `signal.pause()`, `smoke_ingest_tls.sh` keeps Git Bash from rewriting the certificate subject, the E2E scripts pass paths to Python as arguments and derive the sequence and scenario counts from the shipped content (they still expected 11 sequences and 127 scenarios), the risk E2E compares two back-to-back reads of a decaying score, `e2e_respond_kill.sh` skips outside Linux pointing at `smoke_respond.ps1`, and every browser check honors `CONSOLE_CHROMIUM_PATH`.
- **The landing page builds and lints again.** `website/` is not built in CI, and two errors had gone unseen: TypeScript rejected the colour flags of the quickstart terminals (`ok`, `warn`, `crit` were read but never declared; the lines now have an explicit `TerminalLine` type), and ESLint failed on `DecryptedText`, which set state synchronously inside an effect for reduced motion (`react-hooks/set-state-in-effect`; the shown text is now derived from state, so a new text appears plain until the animation takes it). An `eslint-disable` that matched nothing was dropped, and the build script copies with the portable `cp -R` (Bun's shell on Windows has no `cp -r`). `bun run lint` and `bun run build` pass.

### Domain sign-in, the new console look, notifications from the console and the phone app (2026-10-22 to 2026-10-24)

- **Domain sign-in in the console (AD-7, second half) and a redesigned sign-in page.** With `CONSOLE_DOMAIN_AUTH=1` and a users file, the sign-in page offers «Cuenta local» and «Cuenta del dominio» (a pair of radio buttons posted with the form: no script). A domain sign-in goes to the engine's `POST /api/auth/domain` server side, with the bridge token — it stays off the browser's write list, since no browser needs it and a pre-session route there would need a principal it cannot have — and the session opens like a local one under `DOMINIO\usuario`, a name no users-file account can carry: attributed and audited (`/login/dominio`), never mistaken for a local account of the same name by the password, two-step or attribution paths. The directory owns its password and second step, so those pages say so for a domain session; a role the users file asks a second step of (`mfa_required`) is refused for domain sign-in instead of opened with one factor; turning `CONSOLE_DOMAIN_AUTH` off ends every domain session. Each engine verdict gets its own message (bad credentials, no mapped group, throttled, engine without `-domain-auth`, DC unreachable, engine down) and the switch stays on «dominio» after a failure. On Windows, `tools\config\domain-auth.yaml` arms both halves: `sf-start` passes `-domain-auth` to the engine and turns the switch on in the console. The sign-in, second-step, recovery and password pages get a new look: a brand panel with the mark and what the console does (hidden on phones, where the mark sits above the card), a card with clearer fields, focus rings and an alert style, light and dark from the system setting, and the console icon as favicon. Still plain server-rendered HTML with no script. Tests: 8 new route tests (engine call and bearer, long UPNs, session name and source, every refusal audited, off means the engine is never asked, mfa_required refused, sessions end when turned off, switch only when on); console suite 613 tests, tsc, next build and the 9 sign-in browser checks green.
- **The console takes the sign-in page's look (F5).** One palette for every view, from the tokens out: the zinc utility ramp is remapped to a blue-tinted navy (page `#070b12`, raised `#0f1726`, slate hairlines) and the interaction accent becomes the mark's own blue instead of grey ink, so the active navigation, focus rings, links, tint chips and solid commands all carry it; surfaces (`.panel`, `.chip`, `.icon-tile`, tooltips, the header glass and the ambient glow) follow the sign-in card — a navy fill a step above the page, larger radius, deep soft shadow, a cyan border on hover — and the section kicker becomes the sign-in eyebrow, which now also names the view's section above its title. The sidebar is the sign-in page's brand panel: night navy with the two blue glows and a dotted grid, «Security Operations» in small caps, and it stays dark in the light theme too (a `.theme-island-dark` scope restores the dark tokens inside it). The light theme moves to the sign-in page's slate (page `#eef2f7`, white panels, `#dbe3ee` hairlines, blue accent) and loses a long-standing defect: the white-alpha flips matched `hover:bg-white/…` by substring and painted a grey box behind every navigation item and tab at rest; base classes and their hover forms are now matched separately. On phones the header no longer lets the brand slide under the toolbar. Data palettes (severity, series, sequential, status) keep their hues and are revalidated on the new surfaces. Checks: check_console_theme passes every pair in both themes, axe finds no violation in the 20 view/theme combinations (two light hints were nudged: the accent link at /80 and the orange chip text), console suite 613 tests, tsc, next build, DOM, browser (23), sign-in (9), CSP and motion batteries green.
- **A new README with demo clips of every part of the console.** The README is rewritten around what the product looks like in use: a framed hero (the dark operations panel with the light theme laid over it), a link to a 1 min 40 s MP4 tour, and eight short animated clips — sign-in, triage, incidents, hosts, detection engineering, telemetry and platform health, active response, and keyboard/themes/NOC — each with what the analyst can do there; features, telemetry sources, security model and roadmap are brought up to date (YARA in memory, AD over WEF, domain sign-in, host groups, assignment, the SQL view, 13 views, ES/EN). Everything is regenerable from the console build and the repository's fixtures: `capture_console.mjs` now shares its fixtures with the new `record_demo.mjs` (`fixtures.mjs`) and honours `CONSOLE_CHROMIUM_PATH`; `record_demo.mjs` drives the console like an operator, with a drawn pointer and captions that follow modal dialogs into the top layer; `frame_shots.mjs` frames the captures in a browser window over the sign-in navy; `make_media.sh` trims each clip to its first loaded screen and encodes animated WebP (a quarter of a GIF's weight) and the H.264 tour. The console captures are retaken in the new look.
- **Notifications edited from the console, ntfy push and the alert link (F3).** Administrators now manage the engine's notification channels in **Ajustes → Avisos externos**: add, edit and remove email, Telegram, Slack and the new **ntfy** channels, set each one's minimum severity and the console address, and save — the engine validates the list with the loader's own rules, commits `-notify` atomically (0600) and swaps the running channels in without a restart (`notify.Live`; the old ones drain their queues in the background). **Enviar prueba** sends a message plainly marked as a test to one channel or to all, synchronously, and shows each channel's own answer (never an endpoint or a credential). New engine API, gated like the AD settings (403 without `-api-write`, 501 without `-notify`, 409 when the file was edited by hand since startup): `GET`/`PUT /api/settings/notify` and `POST /api/notify/test`, documented in the OpenAPI contract. Secrets are write-only: a Slack hook URL, a Telegram or ntfy token and an SMTP password are never served back (`url_set` / `token_set` / `password_set`); an empty field keeps the stored value of the channel with the same name and type, `clear_secret` drops it, a renamed channel inherits nothing. The **ntfy** channel publishes JSON to a self-hostable server: `[SEVERITY] rule @ host` as the title, the severity as the priority (critical 5 rings through do-not-disturb), an optional bearer token (`token`/`token_env`). With the new top-level **`console_url`**, every Slack, Telegram and email message ends with the alert's link (`/?view=alertas&alert=<id>`) and an ntfy notification opens it on tap. `-notify` now accepts a file that does not exist yet (no channels until the console creates it) and an explicit `channels: []`; an existing broken file still stops the engine. `sf-start` always passes `-notify tools\config\notify.yaml`, `notify.example.yaml` gains `console_url` and an ntfy channel (a test loads the shipped example), and `sf-engine doctor` points at the console. The console proxy lets the two writes through for administrators only (32 KiB and 4 KiB caps). Tests: notify package (ntfy payload, priority and bearer, links, empty lists, optional file, console_url validation, round trip, test round, live swap), API (gates, secret-free GET, create-and-swap, secrets kept/cleared/not inherited, rejections and drift, per-channel test answers), proxy roles and caps, and the console client helpers; checked end to end against a real engine and a stand-in ntfy server.
- **The console on a phone: an installable app and the `/movil` view (F3).** A new page for whoever is on call, built for a small screen: three tabs with live counters — the open alerts at or above a severity (critical / high and critical / all), each card with **Reconocer** and **Cerrar** as large tap targets and a link that opens the same alert in the full console; the open incidents, most severe and most recently touched first; and the machines, silent first then idle — under the sign-in page's navy header and a fixed bottom tab bar that respects the phone's safe areas. Data and writes are the full console's own (engine stream, incidents and fleet providers, the lifecycle route), so role rules and signed decisions hold: a viewer sees the cards without the buttons. The console now installs as an app (`app/manifest.ts`: standalone, opening on `/movil`, icons rendered from the mark including a maskable one and an Apple touch icon, theme colour, shortcuts); the manifest and its icons are the only new public paths, `/movil` stays behind the sign-in. The full console links to the phone view from its header on small screens. OPERATIONS gains «The console on a phone», with how to publish the console to phones over HTTPS inside the VPN without exposing it to the internet. Tests: the phone view's pure helpers (queue order and floors, counters, incidents, hosts by attention, deep links), the proxy's public paths (manifest and icons public, `/movil` and anything else under `/icons` gated); the accessibility battery now covers `/movil` in both themes (22/22 clean). QR pairing with per-device sessions stays on the roadmap.
- **README: the phone and the notifications, with clips, images and how to connect.** Two new clips in «See it in action» — the notification channels (a test answered, a channel added) and the phone view recorded on a 390 × 844 phone (filter, close from the card, incidents, hosts) — and two new sections: **Notifications** (what each channel delivers, phone push in three steps with ntfy, a `notify.yaml` example) and **On your phone** (three framed phones, what each tab does, and connecting a phone step by step: accounts with two-step sign-in, `CONSOLE_ALLOWED_HOSTS` and a firewall rule limited to the VPN, HTTPS in front with a Caddy example, installing on Android and iPhone). The tour MP4 now covers both (2 min 12 s). The media scripts learn the new shots and clips: phone captures and `scrollTo` in `capture_console.mjs` (plus `CAPTURE_ONLY`), the phone composition in `frame_shots.mjs`, phone clips with a touch pointer in `record_demo.mjs` (re-recording a few keeps the others' trims), portrait clips padded into the tour by `make_media.sh` (whose concat list now uses absolute paths), and fixtures for the notification settings and a triage answer that echoes the alert it names.
- **Fix: per-analyst accounts count as the console's credential when it is published by name.** With `CONSOLE_ALLOWED_HOSTS` naming a non-loopback host, the engine proxy refused every request with `console_auth_not_configured` unless `CONSOLE_ACCESS_TOKEN` was also set — even when accounts were on, which already demand a session or the account's own credential on every request. A console reached by name from a phone or another desk, with accounts and no shared token, now works; without either credential it is still refused, and the refusal now names both options. Test: accounts, an allowed name and no token — unauthenticated 401, signed-in 200, another name 403.

### YARA memory scanning, configurable forensic retention and the bilingual sweep closes (2026-10-22)

- **YARA in memory: per-process scanning in the sensor (S-2).** The memory half of the sensor side of the S-2↔M-3 contract lands, scanning PER PROCESS: the sensor enumerates running processes (Toolhelp snapshot) and scans the committed, readable memory of each one separately (VirtualQueryEx + ReadProcessMemory), so attribution is trivial — every `yara.match` carries the PID and image name of the scanned process. The rules are the ones the file worker already compiles: one compiler, two consumers (each load or fingerprint reload is published to a shared slot the sweep picks up at the start of each pass). Two entry points share the core (`memscan.rs`): the periodic sweep (`--yara-mem`, every `--yara-mem-every` minutes, 15 by default, 1 minute to 1 day) and on demand (`scan --memory [--pid N]...`, printing the same NDJSON events without engine or ETW). House discipline applied to memory: regions are read whole — one that does not fit the per-process budget (`--yara-mem-max-mb`, 512 MiB by default) is skipped by name in the summary, never scanned truncated; guard pages are never read (the sensor observes, it does not disturb); the sensor never scans itself; and a process that already produced 64 match events in a sweep is left there, noted in the log. Read errors (protected processes, kernel regions) count in `yara_errors` and the sweep moves on. The event is a `yara.match` with `process` filled, no `file`, and `yara_mem_base`/`yara_mem_size`/`yara_mem_prot` attributes naming the region. The heartbeat gains `yara_mem_sweeps`, `yara_mem_scans`, `yara_mem_matches` and `yara_mem_skipped` (always sent, 0 = off or idle) and the inventory `capture` label gets a `+yara-mem` suffix while the sweep runs. `--yara-mem` requires `--yara-rules`; no new dependencies (only windows-sys features already in the tree).
- **The sensor no longer slurps YARA sources into memory.** `collect_sources` read `bundle.json` and every `.yar/.yara` without a cap on every load (startup and each 60 s fingerprint reload), so a giant file in the rules directory — where M-3 distribution lands — was a RAM slurp in the security sensor. Both reads now go through `read_capped` with `MAX_RULE_SOURCE_BYTES = 32 MiB`, the same ceiling as the engine's `MaxPackBytes`: nothing the engine distributes is rejected here, and anything over the cap enters the load errors by name. Partial load failures (files rejected or not compiling while the rest loads) used to be dropped on the success path; `LoadedRules` now carries `errors` and the worker prints them on the initial load and every reload. No behavior change under the cap.
- **Configurable forensic retention (`-forensic-retention`).** The fixed 256-bundle cap on the evidence directory becomes the default of `-forensic-retention`: the operator trades disk for evidence window. Eviction stays the same O(1) FIFO per write with a single seeding at startup, now against the configured cap; the per-host flight-recorder ring and the API do not change. There is deliberately no unlimited mode — an evidence directory that grows forever fills the disk of the investigated host — so the engine rejects a value < 1 at startup (pointing at `-forensic=false` to turn capture off) and the library falls back to the default on zero. `forensic.New` keeps its signature; the explicit cap comes in through `forensic.NewWithRetention`.
- **`engine doctor` validates the YARA rules directory (`-yara-rules`).** New doctor check that validates the pack with the engine's own loader, so what the doctor says is what the engine would serve: missing directory or empty flag (skip), empty directory (warning: distribution is effectively off), files a sensor would reject — non-UTF-8, unreadable, over the per-file cap — named one by one, a pack over the 32 MiB distribution cap (error: the bundle download fails whole) and a healthy pack (ok with files, bytes and the sha16 to compare against the fleet heartbeat). `engine doctor` now accepts `-yara-rules` with the same default as `engine run`.
- **Wrapped interpreters: two new LOLBAS rules.** «Interpreter renamed by its argument grammar» (high) catches a binary whose name is not a canonical interpreter but whose command line carries one's grammar: `-EncodedCommand`, a Base64 blob after `-enc` (with a minimum length so `-Encoding` does not match), `vbscript:`/`javascript:` hosting or inline Python after `-c`. «Custom-named binary launching a covert interpreter» (medium) is the literal `wrapper.exe -> powershell -enc` case seen from the parent, which the engine's flight recorder resolves and which must lie outside the canonical launchers (browsers and Office are excluded: their anomalies already have their own rule). Documented false positives: legitimate deployment agents (SCCM, GPO). The pack inventory rises from 123 to 125 rules.
- **A kill attempt denied by host-group scope leaves a trace.** In `POST /api/respond/kill`, the scope denial (an account limited to host groups trying to kill a process outside them) happened before the `internal/respond` manager — the one holding the audit file — and the handler logged nothing, so a well-formed attempt denied by authorization on the most destructive surface of the product left no trace. The scope branch now emits the same DENIED line as the manager's denials (`code=host_scope`, with pid, operator, host and origin, all capped by `oneLine`); the 403 and its semantics do not change, and structural denials (broken JSON, missing fields) stay unaudited by design.
- **The Equipos YARA pack poll lives at the view level and names its failures.** The view now fetches `GET /api/yara` once instead of once per mounted sensor card (each host switch remounted the card and fired its own request plus its own 60 s timer). A failed refresh is no longer swallowed: the row keeps the last good value and appends «refresco fallido», and when no answer ever arrived the row says the pack could not be queried instead of claiming the engine publishes none. Bilingual (`fleet.yara`).
- **The NOC wall finishes its language sweep and the shared charts follow.** The severity strip reads the typed dictionaries (`alerts.sevLabels`) instead of the shared `SEVERITY_LABEL` constant (now retired from soc-metrics), and the tactic names in the coverage matrix and the host×tactic heatmap come from the dictionaries — a new `tacticsShort` record keeps the tiny cells tight while the full name travels in the title and the aria. The heatmap's hardcoded strings move to `charts.heat`. Because `AttackMatrix` and `HostTacticHeatmap` are shared, the panel and the rules view get the fix too.
- **Dates and numbers follow the console language in the swept views.** Several already-bilingual views never passed the language to `formatTime`/`formatDateTime`, so an English console still read Spanish timestamps. The language now travels in alerts (list, selection aria, detail, triage and assignment panels), directory, intel, fleet (host index, host page timeline, sensor card) and the incident playbook; eleven `toLocaleString('es-ES')` literals in the directory view now format through the exported `localeOf`, so an English console stops printing Spanish thousands separators.
- **The process baseline card joins the bilingual console.** The last Spanish-only island of the host page reads a new `baseline` section of the typed ES/EN dictionaries and passes the console language to its dates. The status sentence still lives in `lib/intel` (`baselineStatus`) but takes typed words with the shipped Spanish copy as default, so existing call sites keep their exact output and a new test pins the English wording.
- **Docs and copy: the rule count follows the pack (123 → 125) and the analyst error line spells «conexión».** README, ARCHITECTURE, OPERATIONS, PHISHING, INSTALACION-Y-ESTADO-SOC, SOC-INTEGRACIONES-E-INFORMES and docs/ROADMAP now state the 125 rules `engine doctor` reports; the Spanish AI analyst error line gains its accent, pinned by a test.

### The WEF AD pack, the light theme and the TEST hardening fixes (2026-10-22)

- **AD detections over WEF records (M-7, first half).** The rules that consume the Security/System event IDs the WEF subscription forwards from domain controllers and servers land as a new event type, `windows.event` (`pkg/model`; added to the OpenAPI enum), with the ORIGIN machine in `host` and the semantic fields in `attributes` under the `win_*` space — the per-ID contract fills the «Entrega al motor» section of docs/AD-WEF-SUSCRIPCION.md, the gap the guide itself reserved for M-7. `rules/windows/wef-security.yaml` ships 4 rules: DCSync (4662 with DRSUAPI replication GUIDs and a non-machine account, critical), Kerberoasting (4769 with RC4 0x17 encryption, high), privileged-group membership (4728/4732/4756 with admin-family names in English or Spanish, machine accounts excluded, high) and a new service with an interpreter or writable path (7045, high). The generic 7045 and per-event 4625 stay out on purpose — the same false-positive doctrine as the endpoint pack: password spray is volumetric and lives in `thresholds.yaml` (`thr-ad-spray`: 25 failures in 5 minutes grouped by source IP, medium). The pack inventory rises to 123 rules and 13 event types.
- **The sensor's session lifecycle leaves collector.rs (POL-1 complete).** Last of the three big files POL-1 named (internal/api/api.go and cmd/engine/run.go were already split): sensor/src/collector.rs goes from 479 to 312 lines, keeping the run loop and hostname, while the rest leaves as submodules under the same config/shared/enrich pattern — collector/sessions.rs (the three session startups with their recovery wrapper: start_with_recovery, start_netreg, start_filewatch) and collector/stop.rs (STOP_REQUESTED, stop_sessions, install_console_handler). The public paths don't move — collector::stop_sessions, collector::STOP_REQUESTED and collector::hostname are re-served with `pub use`, so main.rs and service.rs stay untouched. No behavior change: pure code movement, verified with the sensor's CI job locally (check, test, clippy -D warnings and the x86_64-pc-windows-msvc cross-check, the one that compiles this module).
- **The light theme earns its keep (F5).** The light theme rework: what the dark palette had already settled now holds on white too. Three ramps that the light flip never mapped — `yellow` (the medium severity chip text/border), `rose-300` (the denied session label) and `amber-100` — now flip to readable-on-white steps, so the «media» chip and the denied badge stop dissolving into the surface. The light data-viz ink steps off the muddy olive: severity medium becomes real gold (#ad850c), series green and pink brighten one step (#059669, #db2777), status good follows (#16a34a) — all revalidated by check_console_theme against the same floors as dark (3:1 data ink, CVD dE >= 10 adjacent, light-vs-dark parity). Inline code chips get a semantic `.code-chip` surface (dark inkwell in dark, light inkwell in light) replacing the `bg-black/40` hardcode; the shell divider and the active-nav highlight ride the new `--hairline`/`--inset-highlight` tokens instead of white-alphas that vanish on white. Also fixes the dangling `var(--status-ok)` reference in the Directorio status map (the token never existed; it now reads `--status-good`). Console suite: 603 tests, tsc, next build, theme checker, DOM/browser/a11y/motion batteries green; a11y scans both themes clean.
- **The sensor card shows the YARA pack skew (M-3).** The Equipos sensor card gains a «Lote YARA» row comparing what each side actually said: the `yara_rules_sha` the sensor declares in its heartbeat (`/api/fleet`) against the `sha16` the engine publishes (`/api/yara`). Four literal states — synchronized (with the sensor's compiled-rule count), behind the engine (a different sha: an old pack or a file the sensor failed to compile, shown in the warning tone), no report from the sensor, and no pack published by the engine — nothing is inferred. The pure comparator (`yaraSkew`, lib/fleet) ships its own tests; the pack status is fetched alongside the card and refreshed on a slow cadence. Born bilingual (fleet.yara section in the typed ES/EN dictionaries). Console suite: 603 tests, tsc and next build green.
- **The remaining console lane goes bilingual (IDEA-10 phase 11).** The noise report, the active response view, the live event feed and the AI analyst panel now read from the typed ES/EN dictionaries, closing the IDEA-10 console lane: every console view is bilingual. The shared `eventDetail` summary (live feed, operations panel, per-host page) and the date formatters (`formatTime`, `formatDateTime`, `formatAgo`) take the console language with ES as the default, so existing call sites and the server render keep their output byte-identical. Rules-view coverage charts get their tactic and severity words from the dictionary (reusing `panel.sevLabels`); the analyst's suppression notes and incident meta (alerts/hosts/windows words) travel with the dictionaries, while suppression reasons stay engine data. Spanish output is byte-identical to what shipped; the English is a real translation. Console suite: 599 tests, tsc and next build green.
- **The engine no longer slurps the whole YARA pack into memory.** The `internal/yara` package read every rule file and the `bundle.json` with `os.ReadFile` without a per-file cap: the 32 MiB cap only protected the bundle zip (the `TotalBytes` was computed AFTER reading), so a multi-GiB file in `-yara-rules` turned every `GET /api/yara` and every start into a slurp that OOMs the engine. All four pack reads (rules in `readPack`, manifest in `readPack`/`Zip`, rules in `Zip`) now apply the sensor's `read_capped` discipline (round 4): read to cap+1 and reject whole — anything over the cap is listed from the stat with its row in `Problems` and its weight in `TotalBytes`, never read nor hashed truncated. No change for honest packs: sha16 and the deterministic zip are intact. Tests: a 32 MiB+1 file is listed unread (empty sha16), an oversized manifest is a problem with its version ignored.
- **Oversized ingest lines are counted (TEST H-003).** A NDJSON line over the 1 MiB cap in the ingest data phase used to close the connection without moving any counter — `/api/stats` showed the same `dropped` and `ingest_rejected` before and after the send. It now shares the AUTH-cap treatment: counted as `ingest_rejected` and the cause acked («line too long (limit 1048576 bytes)») before closing, so the discard is visible and the sender knows why. Ordinary read errors (idle timeout, reset) still don't count: a silent client is not a rejection.
- **db/query names the size limit (TEST H-004).** `POST /api/db/query` with a body over 64 KiB answered «body must be JSON…», pointing at malformed JSON when the real problem was the size — while the assignment route named its own limit («unreadable or oversized request body (8 KiB limit)»). The oversized body is now detected before parsing and gets the same explicit diagnosis with its cap («unreadable or oversized request body (64 KiB limit)»). The status stays 400, which is what the OpenAPI documents for this operation; a small malformed JSON keeps the generic message.
- **`sev` stops being a ghost filter on /api/alerts (TEST H-006).** `GET /api/alerts?sev=banana` answered 200 with the FULL alert list — the parameter, the spelling the console's deep links use (`/?...&sev=critical`), was silently ignored and the consumer believed it had filtered. `sev` is now a validated alias of `severity`: same enum (info, low, medium, high, critical), 400 with the valid values for anything else — including the console's `all`, which the console never sends to the engine — and a union of both when they arrive together, same CSV semantics. Documented in the OpenAPI (Sev parameter on the alert list, search and export). The console doesn't change: it already translates its URL `sev` to the API's `severity`. Along the way, parseRecordFilter loses the `unassigned` block that was triplicated (identical code x3, no behavior change).

### The YARA rule pack, the SQL query view and documentation drift fixes (2026-10-22)

- **YARA rule pack distribution, end to end (M-3 + S-2).** The operator curates a directory (`-yara-rules`, `./yara-rules` by default; empty disables the feature) and the engine serves the rest: `GET /api/yara` reports the bundle version, a content `sha16` fingerprint (relative path + NUL + UTF-8 content of every `*.yar`/`*.yara`, in order — the same algorithm the sensor compiles), the pack's files and its `problems` (non-UTF-8, unreadable, manifest without a legible version); `GET /api/yara/bundle` downloads the pack as a deterministic zip (`yara-bundle-<sha16>.zip`, zeroed timestamps, problem files left out) with 404 for an empty pack and 413 above the 32 MiB distribution cap. The fleet records the `yara_rules` and `yara_rules_sha` each sensor reports in its heartbeat and exposes them in `/api/fleet`: a sensor whose pack compiled whole reports exactly the engine's sha16, so verification is plain string comparison — a different sha with `yara_errors == 0` means an old pack, with `yara_errors > 0` a file the sensor failed to compile (the engine counts files, the sensor compiled rules). The sensor unzips the bundle next to its `--yara-rules` and hot-reloads within a minute without restarting. No new dependencies (stdlib only); pack signing rides epic E-1.
- **The sensor never scans a truncated file (SEG).** The `scan` read helper applied `take(max)` without the control byte: a file growing between the stat and the read passed the size guard and was scanned cut short, reporting the match as complete evidence — the same race the write worker already defends with `take(max+1)` and explicit rejection (`read_capped`, yara.rs). The helper now applies the same discipline: anything over the cap is skipped with a stderr line, never half-scanned. Regression test: 1025 bytes against a 1024-byte cap is rejected; exactly 1024 is scanned.
- **«Consulta BD», a read-only SQL view for administrators (C-4).** The console gains a SQL surface over the engine's evidence database (`-store`, M-4) for questions the curated endpoints do not cover: statement form with max_rows (100..5000) and a time budget (1..30 s), execution with Ctrl+Enter, results table with a fixed header, row and duration meta, truncation notice and a distinct NULL. The client (lib/db-query) adds no rules — it sends the statement as typed, waits longer than the engine's budget (fetch = timeout + 10 s) and shows the literal error (403 disarmed surface, 400 guard rejection, 408 budget, 501 without `-store`); non-admins get an honest notice, and the proxy already let the route through for admins only. Born bilingual: new views/nav/dbQuery sections in the typed ES/EN dictionaries (ES byte-identical to the shipped pattern, EN a real translation), with examples over the real store schema (events, alerts, query_audit, ad_group_edges). Full chrome integration: nav entry under Operación (after Informes), icon, mounting, `g q` shortcut with the keyboard map kept collision-free, in-memory session history (nothing persisted). The client ships its own tests (body journey, 403/400/408, fetch budget). Console suite: 596 tests, tsc and next build green.
- **Docs: quickstart prerequisites and the rule-count drift (TEST H-001/H-002).** The README's Linux/macOS/Docker section now states the source path's prerequisites — Go 1.26.10 or newer (the version `go.mod` requires, download link included) and make — while the Docker path needs neither (H-001). The hardcoded rule count went 114 → 119 across the README and five docs (PHISHING, INSTALACION-Y-ESTADO-SOC, ARCHITECTURE, OPERATIONS, docs/ROADMAP — which also carried 11 chains where there are 13), all verified against `engine doctor`; SOC-INTEGRACIONES-E-INFORMES keeps its historical narrative (55 → 75 → 114) and adds the current figure (H-002).

### Privacy audit trails, a publishing audit lane and the bilingual fleet view (2026-10-22)

- **Privacy (SEC-9): reading a user's record leaves a trace, and everything personal expires.** `GET /api/ad/objects/user` now audits every read in the new `ad_read_audit` table — who (the account the console declares via `X-SF-Account`, built server-side, or the remote on direct calls), when, the needle searched for and the outcome; groups, computers and OUs are not personal records and leave no row. Store retention (`-store-retention`) now also covers `query_audit`, `ad_read_audit` and `ad_posture_history`, with second-granularity cutoffs for the audit tables. Domain sign-in `[AUTH]` lines keep the truncated account, never the raw entry.
- **`deps-audit` publishes real cargo audit reports.** The scan job gains job-level `checks: write` (`issues: write` deliberately left out, least privilege), so rustsec/audit-check can publish its report as a check run instead of exiting 1 on the publish attempt with a read-only token. With publishing possible, bincode (RUSTSEC-2025-0141, unmaintained, transitive of yara-x) leaves the `.cargo/audit.toml` ignore list — its written revisit condition is met, and an informational advisory publishes without failing the check. The `rsa` exception (RUSTSEC-2023-0071) stays, with its documented reason.
- **The Equipos view is bilingual end to end (IDEA-10 phase 10).** The host index (search, status and group filters, list cards), the per-host page (last activity and risk, hunt/incident buttons, process tree, graph, timeline, network destinations) and the baseline piece read from the typed ES/EN dictionaries — the Spanish output is byte-identical to what shipped, the English is a real translation. The fleet summary, the outdated-sensor chip, the «Sensor y conexión» card and the «Añadir equipos» dialog (token wizard, manual enrollment, tokens in use, pending approvals, revoke) travel with it; engine data stays literal. Console suite: 591 tests, tsc and next build green.

### Alert assignment end to end (2026-10-21)

- **Assignment from the engine (TEAM-3, M-1).** The alert lifecycle gains the `assignee`/`assigned_by`/`assigned_at` trio with `POST /api/alerts/{id}/assign` (assign, reassign by assigning over, unassign with the empty assignee) and `POST /api/alerts/assign-batch` (up to 500 ids, per-id `assigned`/`failed`, deliberately not atomic). Assignment is WHO owns the triage, status is WHERE it sits: recognizing or closing never unassigns, and assigning never triages. `GET /api/alerts` gains `assignee=<name>` (case-insensitive) and `unassigned=true`, applied after the lifecycle overlay so both backends (memory ring and SQLite) behave alike; every change broadcasts the existing `alert_lifecycle` SSE frame. OpenAPI documents the routes, the schemas and the store-mode window semantics.
- **Assignment from the console (C-2).** The queue gains an assignment lens («Mis alertas» and «Sin asignar»), an assignee chip per row and an assignment block in the detail (take it, hand it to another analyst, reassign, clear); the selection bar gains bulk «Asignar» with per-id failures listed in the dialog. Everything rides the M-1 routes, filters over the live ring and the history pages, and updates in real time through `alert_lifecycle`, whose payload now carries the trio.
- **The proxy lets assignment through.** Its closed write allowlist was missing both M-1 routes, so every assignment action answered 405 `read_only` before reaching the engine: they now travel like the status route (analyst role, the engine's 8 KiB body cap mirrored, server-side attribution — the account replaces `by`, the assignee is the recipient and is never rewritten).
- **The batch cap respects the engine's real ceiling.** The engine advertises 500 ids, but its 8 KiB body cap (~19 bytes per id) rejects batches of ~430–500 with 413 before the 500 check (SEG finding). The client now cuts at 400 (`MAX_ASSIGN_BATCH_IDS`), so a giant selection degrades into two batches that always fit — with `assignee` and `by` at their 200-character max — and a regression pins the full-body arithmetic under 8192 bytes.
- **One unassigned queue and one assignee filter, everywhere.** After M-1, `assignee=none` (search/export) and `unassigned=true` (list) disagreed on the same parameter. One shared parser and one matcher now serve the list, the search and the export: both spellings mean the same queue on every endpoint, invalid values are loud 400s everywhere, and the contradictory `assignee=<name>&unassigned=true` stays a 400 while the redundant `assignee=none&unassigned=true` is allowed.

### Domain sign-in, read-only SQL and AD detections from the endpoint (2026-10-21)

- **Sign-in with domain accounts (AD-7).** With `-domain-auth <file>`, the engine arms `POST /api/auth/domain`: it verifies the operator's credentials with an LDAPS bind AS THE USER (the read-only connector's transport — organization CA, pinned server name, TLS 1.2 floor) and resolves the console role (admin/analyst/viewer) from the user's AD groups, admin > analyst > viewer. No service account is needed for sign-in: the authenticated user reads their own entry (memberOf; bind and search only, the read-only posture intact). Full contract in `docs/api/openapi.yaml` (`domainLogin`, `DomainLoginVerdict`) and a commented example in `domain-auth.example.yaml`; local console accounts remain as the fallback. The console login-page integration follows with the contract published; nested groups are not resolved, declared in the configuration.
- **Read-only SQL over the store (M-4).** New `POST /api/db/query`: a single SELECT (or WITH/VALUES) against the `-store` SQLite, for the analysis the curated endpoints do not cover. Opt-in (`-api-db-query` / `SF_API_DB_QUERY=1`, the same no-token veto outside loopback as writes), 501 without `-store`, and group-scoped accounts never reach it. Server-side limits: one statement with no write verb or side effect (comments included; `REPLACE()` falls with `REPLACE INTO`), `max_rows` 1–5000 (500 default) with a `truncated` hint, `timeout_ms` 100–30000 (10 s default) answered 408. Reads run on a dedicated `mode=ro` + `query_only` handle — the evidence stays append-only whatever the guard does — and every attempt (ok, refused, error) is audited in `query_audit` (remote address, statement up to 4 KiB, status, rows, duration, error; 1000-row cap).
- **The console proxy carries the SQL console.** `POST /api/db/query` joins the `/api/engine` write allowlist (SEG request once M-2/M-4 landed): administrators only, the same 64 KiB body cap as the engine, the body verbatim (the query carries no `by` attribution — the engine audits every attempt itself). The 405 hint now names the query surface, and the query UI (C-4) has its path cleared without touching `internal/`.
- **AD detections from the endpoint (O-2, endpoint half).** New pack `rules/windows/active-directory.yaml` with five rules for the AD techniques whose tooling runs on an endpoint the sensor already watches: raw SPN ticket requests (Kerberoasting without Rubeus, T1558.003), DRSUAPI/DCSync tooling beyond mimikatz and impacket (T1003.006), password-spray scripts (T1110.003), group changes via `net.exe` (T1098) and services whose binPath boots an interpreter into SYSTEM (T1543.003 — the high-precision core; the broad "any new service" signal stays out on purpose). Every rule ships with synthetic fire and silence evidence in `internal/rules/active_directory_test.go`, with the documented overlaps against `hacktools.yaml` and `privilege-escalation.yaml`; 119 rules shipped and the OPERATIONS inventory regenerated. The Security-log event IDs of the same techniques (4625, 4769, 4662, 4728/4732/4756, 7045) live on the domain controllers and arrive via WEF (M-7).
- **WEF subscription guide skeleton (draft).** New `docs/AD-WEF-SUSCRIPCION.md` sketches how the SOC will receive the domain controllers' Security log through Windows Event Forwarding with nothing installed on the sources: a source-initiated subscription deployed by GPO, a provisional event-ID filter tied to O-2, delivery into the engine's existing NDJSON ingest, retention/privacy notes and a lab test plan. The carrier → engine contract is left open on purpose until AG-1 defines it in M-7.

### Sensor: YARA on written files and honest telemetry (2026-10-21)

- **YARA over every written file, and on demand (S-2).** The ETW sensor compiles a directory of YARA rules (`yara-x`, pure Rust) and scans each file written to the host — strictly opt-in: without `--yara-rules` no file telemetry is consumed and no thread is added. A dedicated session (`bluetardigrade-sensor-file`, Kernel-File 12 Create / 16 Write) hands the Win32 path to a scanner thread outside the ETW callbacks: `stat` and dedupe by (path, size, mtime), a size cap (`--yara-max-mb`, 16 MiB default), a bounded queue of 512 files; what does not fit is counted in the heartbeat (`yara_dropped`) and never blocks. All `*.yar`/`*.yara` under the directory compile into one set — a broken file is skipped and reported without sinking the rest; an optional `bundle.json` names the batch version, and the directory is re-evaluated every minute by fingerprint, so a new batch lands without restarting the sensor. Matches emit `yara.match` (path, extension, size, SHA-256, rule, namespace, tags, bounded meta and strings); the heartbeat reports `yara_rules` (0 = off), `yara_rules_sha`, `yara_scans`, `yara_matches`, `yara_dropped` and `yara_errors`. A `scan <PATH>...` subcommand runs the same scanner on demand (NDJSON on stdout, exit 2 on matches; no ETW, no engine). Spool, log, token and the rules directory itself are always excluded. Dependency cost: `yara-x` 1.22 brings its WASM module runtime (`wasmtime`, a hard dependency of the crate); the CI sensor job stays well inside its 15 minutes.
- **Registry writes are named, attributed and carry their data (S-1).** An unknown registry root resolves through keys already opened under that base and, failing that, through the writer's user (`HKU\<SID>` from the process table); when the root is inferred, the event says so in `registry_root_inferred` instead of passing the guess off as fact, and with no known SID the `?` stays — the hive is never invented. Every `registry.set` carries the writer's SID in `user`, and the written value travels in `registry.value` (a zero-byte capture omits the field rather than sending an empty string). Rules and suppressions that need a written value must key on `registry.value`: there is no `registry.value_data` field.
- **The sensor can no longer stall forever on a wedged engine connection.** After the AUTH/TLS handshake the event stream was purely blocking, so an engine that accepted the TCP connection but stopped reading blocked the delivery thread inside `write_all` indefinitely — the stop flag never consulted, a shutdown losing the in-flight line, heartbeats frozen, false «sensor sin señal» alerts for a live sensor. Event writes now carry a 30 s ceiling (reads stay blocking; the sensor never reads after the handshake): a wedged write fails, `send_line` drops the socket, honors the stop flag and the queue spills to the spool as documented. Enrollment also flushes the credential file to disk (`sync_all`) before the atomic rename, so a power cut in the enrollment window can no longer leave a torn credential that bricks every later start.
- **The heartbeat reports what ETW lost.** Every minute the sensor asks both ETW sessions how many events and real-time buffers they lost (`ControlTraceW`) and sends the totals (`etw_events_lost`, `etw_buffers_lost`), plus the process starts that went out without their SHA-256 because the image-hash thread could not take them (`hash_dropped`; hashing off with `--no-hash` does not count). A sensor silently losing telemetry now shows up in the machine inventory instead of only in a log line.

### Hardening: redirects refused, shutdowns that drain, a cheaper hot path (2026-10-21)

- **Outbound alert sinks refuse redirects.** The SIEM webhook, the Slack and Telegram channels, the Elasticsearch and Splunk sinks and the reputation lookups all delivered through the default redirect policy: a receiver answering 3xx made the engine re-POST the alert payload — and, on a same-host redirect, its Bearer, ApiKey or HEC token with it — to whatever host the `Location` header named, including a downgrade to cleartext on the follow. Every one now hands the 3xx back unanswered (`ErrUseLastResponse`), so a redirect counts as one definitive failed delivery in the existing counters and nothing ever leaves for the redirect target. The reputation client had the sharpest edge: Go does not strip custom headers on cross-host redirects.
- **The remaining outbound clients refuse redirects too.** The scenario replay client (`getJSONInto`, which sends the engine bearer token) and the `apiHealthy` ingest probe both answer a 3xx as a definitive failure: the bearer can no longer ride a redirect to another port or host, and a hostile squatter of the ingest port cannot turn the health probe into a GET at a URL the engine never chose. Regression tests pin both.
- **Shutdown can no longer be stretched by one slow notification.** The notify drain's 2 s budget was only checked between frames — each delivery ran under `context.Background()` with no ceiling, so a wedged SMTP server (15 s) turned a 2 s graceful drain into a ~17 s engine shutdown with `nt.Wait()` blocking the stop sequence. The budget is now enforced per attempt: every delivery runs under a context that expires with the time the drain has left (the email channel applies the deadline to its socket and fails fast), and the frame popped when the budget is spent counts as dropped.
- **Notifications no longer die twice at shutdown.** A cancel landing while a notify channel's queue was busy sent half the queued alerts into instant doomed attempts (each counted as failed) instead of the documented best-effort drain. The worker now checks the context before every pop, so each queued frame gets exactly one drain attempt under a live context — bounded by the same 2 s shutdown deadline — and only frames the deadline leaves behind are counted as dropped.
- **The forensic bundle cap no longer taxes the hot path.** The first real nightly profile showed `evictOldFiles` (a ReadDir plus one stat per file plus a sort on every bundle write once the directory sits at the cap) taking ~29% of the hot alert-path CPU. The cap is now enforced with an in-memory FIFO of bundles written by this process — one unlink per alert in steady state — while the disk is still scanned exactly once per recorder lifetime to seed bundles left by previous runs. The cap (256 bundles, oldest evicted first) and its best-effort contract are unchanged.

### Console: the shared kit everywhere, honest warnings and the bilingual wave (2026-10-21)

- **The POL-7 kit reaches the rest of the views.** Incidentes, Equipos, Directorio, Informes, Supresiones, Intel and Ruido build their controls on the shared primitives (button, field, select, table, tabs). The kit gains a `solid` button variant (the `--primary-strong` accent fill the views repeated by hand, THEME-2) and a `Textarea` primitive with Input's token profile; the directory explorer's type switch becomes a WAI-ARIA tablist with roving tabindex, and the remaining hand-rolled data tables use the `Table*` primitives with their own caption (the printable sheet keeps the caption visible on purpose: it labels the table on paper). No behavior change; console suite, tsc and next build green.
- **An honest outdated-sensor warning (C-5).** The heartbeat carries the sensor version and the engine publishes its own in `/api/stats`; when they differ, Equipos shows an amber chip on the index rows and the sensor card, an amber band on the host page with both versions and how to update (`security-sensor.exe` from this install), and a count in the inventory tile. Honest criterion: outdated = "does not match the engine's", with no invented semver hierarchies; no warning when the engine does not publish a version or the sensor does not declare one.
- **Honest notification avisos.** Turning the notification bell on now says so when the browser prompt was dismissed or never answered (permission still `default`): both the header popover and Ajustes → Notificaciones state that no notification will appear until the permission is granted, instead of an armed toggle and silence. The alert tone also asks a suspended AudioContext to resume, so the autoplay policy no longer silently eats the sound after a page reload.
- **The bilingual wave (IDEA-10 phases 6–9).** Spanish byte-identical to what shipped, English a real translation, each phase pinning its ES strings in the parity test; the console suite climbed 581 → 589 tests, all green with tsc, next build and the DOM battery:
  - **Panel de operaciones (fase 6):** the whole dashboard (tabs, status notices, sensor activity, the investigation graph, ATT&CK matrix, donuts, triage flow, the last-hour line, hot hosts, risk evolution, the weekly grid, recent telemetry and pipeline health), the triage hero, the indicator tiles and the shared chart camera read from the typed ES/EN dictionaries. `pipelineIssues` returns structured problems and the copy lives in the dictionary.
  - **Directorio (fase 7):** header, connector strip, posture, trend, effective privileged accounts, findings and the snapshot explorer. Engine text (finding titles and remediations, connector notices, API hints) stays literal, as the file itself declares.
  - **Validación y probador (fase 8):** the detection-validation view (tiles, tactic filter, launches, success-rate trend, run history, live progress, per-scenario detail, library) and the rule tester (examples, honest client-side validation errors, headers, buttons, result). Fixture events and engine answers stay literal.
  - **Inteligencia, Supresiones y Cadenas (fase 9):** the three Detection-group views — Intel (tiles, list table with per-type breakdown, latest matches), operator Suppressions (live expirations) and kill-chain Cadenas (step graphs, alternatives, rule-less step notices). List names, operator-declared reasons and chain details stay literal.

### Launcher: notifications delivered and password prompts fixed; docs and profiling (2026-10-21)

- **Windows launchers deliver external notifications.** `sf-start`, `sf-console` and `start-engine` pass `-notify tools\config\notify.yaml` to the engine whenever the operator created that file — until today the flag existed but nothing on Windows ever handed the config over, so mail and Telegram could never arrive from a stock install (the missing piece behind the «alerta crítica, sin aviso» report). `notify.example.yaml` documents the channel schema at the repository root, and `sf-engine doctor` gains an external-notifications check that validates the file with the engine's own fail-loud loader — sending nothing and disclosing no secrets (only scheme://host or an `<endpoint>` placeholder reaches the report).
- **Console passwords at the terminal.** `sf-console -AddUser` (and the first-account prompt of `sf-start`) states the rules before asking — at least 12 characters, nothing echoed — and repeats the question up to three times when the two entries do not match or the password is too short, instead of failing the whole command; piped passwords are still read once.
- **Password questions on their own lines.** The two password questions left the prompt mid-line, and a line without its newline can stay buffered until Enter under Windows PowerShell — the operator typed blind without even seeing the question. Each question is now a whole flushed line of its own (`Contraseña para …:`, `Repite la contraseña:`); the typed characters stay hidden, a piped password is still read once, and the failure messages are unchanged.
- **OPERATIONS by chapters.** The 39 flat sections of the operations guide are grouped into eight parts with a contents index at the top; former sections and their subsections demote one heading level, so every heading text — and with it every anchor referenced from the README, GUIA-INICIO and TODO — keeps working. One pre-existing dead intra-doc anchor (`#alert-noise-control`) now points at the REP-1 section that actually documents the noise report.
- **The nightly bench profiles the hot path.** The engine gains an opt-in `-pprof-dir` flag (a CPU profile spanning the whole run plus heap and goroutine snapshots at clean shutdown; off by default and unchanged without it), and `bench_nightly.sh` profiles both passes — rings and sqlite — verifies the files are there and uploads them as the `bench-pprof` workflow artifact (14-day retention; locally, `BENCH_PPROF_DIR` keeps a copy). A profiled run that produces no profiles fails the nightly like a lost-alert run does.

### Console accounts, sign-in, host groups and a calmer replay (2026-10-20)

- **Accounts from the console.** Administrators manage console accounts in Ajustes → Cuentas: create, change the role, disable or enable, reset the password, remove the two-step sign-in, delete. A new account or a reset password gets a temporary password, shown once; its owner must choose their own at the next sign-in, after the second step if any, before any session opens. Disabling an account, or changing its role or password, ends its sessions. An administrator cannot change their own account there, and no change may leave the console without an enabled administrator. Every action is audited with the account it targeted, and the audit panel shows that account.
- **Change your own password.** Anyone signed in with an account changes their password from the session panel (the current one, then the new one twice); their other sessions end.
- **A sign-in page and real sessions.** With accounts (or the shared token), the browser gets a sign-in page at `/login` instead of its own Basic dialog, and a session cookie (HttpOnly, SameSite=Strict, Secure over HTTPS) that ends after 30 idle minutes, 12 hours, a sign-out from the session panel, or a change to the account's password or role. A page opened without a session comes back to where it was heading after signing in; an open console whose session ends returns to the sign-in page. Sign-ins and sign-outs are audited, and only the console's own page can submit them. Scripts keep using HTTP Basic; behind HTTPS the console sends HSTS.
- **Two-step sign-in for console accounts (TOTP).** An account can add a code from any authenticator app (RFC 6238) from the session panel: the console shows a QR code drawn on the server without a new dependency and the key typed out, then hands over 10 single-use recovery codes, stored hashed. Signing in then takes the password and a code, or a recovery code. `sf-console -RequireMfa admin,analyst` makes it compulsory for those roles, and `sf-console -ResetMfa <name>` removes it when a phone is lost. Five wrong codes in 15 minutes lock an account's second step; each code works once. Accounts with a second step cannot use HTTP Basic. `sf-engine doctor` validates the new fields and reports how many accounts have it.
- **Account tool fixes.** `console-user.mjs --file` now keeps every other field of the accounts file when it writes it, and compares account names without case, as the console does: adding `Ana` next to `ana` updates that account instead of writing a duplicate that locks the console.
- **Host groups.** The engine groups machines by host-name pattern, Active Directory OU or ingest credential (`-host-groups <file.yaml>`; the Windows launcher always passes `tools\config\host-groups.yaml`). `GET /api/groups` lists the groups with their machines, and `PUT /api/settings/groups` saves them (needs `-api-write`; refused with 409 after a hand edit). In the console, administrators edit the groups in Ajustes → Grupos, and Equipos shows each machine's groups and filters by group. `sf-engine doctor` validates the file.
- **Access by host group.** A console account that is not an administrator can be limited to some host groups (Ajustes → Cuentas, the "Equipos" column, also on account creation; `sf-console -SetGroups <account> -Groups <groups|none>`; `console-user.mjs --groups`): it then sees and acts on the machines of those groups only. The users file keeps `"groups"` per account, and changing them ends the account's sessions.
- **AD settings through the console.** The console's proxy now forwards `PUT /api/settings/ad` and `POST /api/ad/test` for administrators. It refused them before, so the console could not save or test the connector unless the browser talked to the engine directly.
- **A replayed backlog no longer turns the console upside down.** The service-mode sensor delivers its in-memory queue and disk spool at full speed when the engine returns (up to 50,000 events, hundreds per second for minutes): SSE event frames now merge in 500 ms batches (alerts stay per frame), the live entity graphs redraw at most every 3 s keeping the nodes already on screen pinned where they were, and the per-host risk score charges each alert to its triggering event's time — a replayed backlog decays as it would have live instead of landing as one burst of fresh points (20 six-hour-old high alerts used to score ~105, "critical"). The sensor tile «En cola de disco» becomes «Desbordados a disco»: the sensor reports a cumulative counter since it started, not the backlog still pending.

### Windows launcher, Go 1.26.10 and a readable architecture (2026-10-20)

- **`sf-start` / `sf-stop` / `sf-status`.** One command starts the engine, the hub, the web console and the ETW sensor service, then opens the browser; another stops them all. The sensor stops first, so it delivers what it holds to the still-running engine instead of queueing it for a replay at the next start (`sf-stop -KeepSensor` keeps it capturing). Changing the sensor service's state shows one UAC prompt and is skipped when there is nothing to change. `sf-console` and `sf-etw` keep working on their own.
- **Quieter installer.** go build, bun install and next build no longer print their output on screen: it goes to `%TEMP%\bluetardigrade-install.log`, whose path the summary shows. A failing step still prints its output in the error; `-ShowBuildOutput` (or `SF_INSTALL_VERBOSE=1` for `irm | iex` installs) shows everything live.
- **Go 1.26.10.** `go.mod` and the installer's portable Go move from 1.26.6/1.26.8 to 1.26.10: govulncheck reported nine reachable standard-library vulnerabilities (net/http, crypto/tls, net/textproto; GO-2026-6603 to 6611) on 1.26.6 and none on 1.26.10. The installer now requires the pinned patch release (the build runs with `GOTOOLCHAIN=local`), and it replaces a portable Go instead of extracting the new release over the old one, which left the older release's files mixed into the standard library. The nightly `FuzzHTMLAttribute` failure was in the test oracle, not the parser: an empty wanted name looped forever and `ToLower` missed `EqualFold`'s simple folding; both inputs are now seeds.
- **Readable architecture.** `docs/ARCHITECTURE.md` replaces a 30-node horizontal Mermaid chart (shrunk past legibility at GitHub's page width) and an outdated image (eBPF and Kernel-File capture that the sensor does not do) with two vertical Mermaid diagrams: endpoint to analyst, and inside the engine. The development round reports (`docs/agentes/`), the 2026-10-08 audit report and a tracked `node_modules` symlink into a developer cache left the tree; git history keeps them. The README's pinned-install example now names the published `v1.0.0-rc1` release.

### Active Directory, validation, reports, noise control and a bilingual console (2026-10-06)

- **Active Directory, read only (`-ad`, needs `-store`):**
  - **Connector:** reads users, groups, computers and OUs over LDAPS (or
    LDAP upgraded with StartTLS). It validates the domain controller
    against a configured CA, with TLS 1.2 or later and a pinned server
    name, and binds as a least-privilege service account.
  - **Paging:** objects are paged under a hard cap, and OUs can be
    included or excluded.
  - **Posture:** recomputed after every sync, with a 0–100 score and
    history:
    - effective privileged members;
    - `krbtgt` age;
    - unconstrained delegation;
    - accounts without Kerberos pre-authentication;
    - SPN accounts with RC4;
    - unsupported operating systems;
    - inactive accounts and passwords that never expire;
    - computers without a sensor;
    - orphaned `adminCount`.
  - **API:** `GET /api/ad/status`, `/objects/{kind}`, `/posture`,
    `/posture/history`.
  - **Credential:** the service-account password lives in an envelope
    (`engine secret-write`), DPAPI-encrypted on Windows and `0600`
    elsewhere. It is zeroed after every bind and never served or logged.
  - **Settings:** `GET/PUT /api/settings/ad` and `POST /api/ad/test`
    («Probar conexión»), behind `-api-write` and the API token.
    - A PUT validates first, then commits and swaps the connector
      synchronously in commit order.
    - A file changed by hand is protected with 409.
    - **The CA and credential paths can only be changed in the `-ad` file
      on the engine host:** a request that names other paths is refused
      with 400, and the probe needs `-ad`. Before this fix, the API
      credential could overwrite any file the engine can write, or read one
      and send it as a bind password to a chosen server.
- **Noise control and triage (v1.1):**
  - **Known software (`-known-software`):**
    - matched by image glob or SHA-256 and labelled
      `enrichment.known_software`;
    - events are never hidden;
    - the baseline and the noise report stop counting it, and a rule may
      opt out with `exclude_known_software`.
  - **Conditional suppressions:** a `when` list of event-field conditions,
    evaluated with the rule engine's operators, silences one exact use
    without disabling the rule.
  - **Triage verdict:** `false_positive`, `authorized_activity` or
    `confirmed_incident`, in the lifecycle, the API and the exports. The
    noise report ranks rules by their real false-positive rate.
  - **Per-host quotas** in the beacon and threshold tables and the
    in-memory rings, so one noisy host cannot wash the others out.
    `/api/stats` reports the rotation and the per-host pressure.
- **Platform status:** `/api/stats` publishes the engine version,
  ingest→alert latency (p50/p95/max), store size and the expiry of both TLS
  certificates.
- **Console:**
  - **Panel:** three tabs (Resumen, Detección, Equipos y actividad).
  - **Detection:**
    - «Validación» launches the inert scenario battery and shows its
      trend, with a searchable, paged library;
    - «Ruido» shows top processes, domains and rules, with one-click
      suppressions;
    - the ATT&CK matrix shows the scenarios that validate each tactic.
  - **«Directorio»:** posture, findings, trend, privileged accounts,
    domain-versus-sensor coverage and the object explorer.
  - **«Ajustes»:** the Active Directory form, with a write-only password
    and read-only file paths; the other sections show their real state.
  - **«Informes»:** catalog, printable PDF sheet and the console's charts.
  - **Incidents and onboarding:** incident playbooks and a first-run
    assistant.
  - **Language:** Spanish and English across the frame, the alerts,
    incidents, reports, NOC and status views. The panel, directory,
    validation and settings follow in the next round.
  - **Look:**
    - a zinc accent end to end;
    - shared tab, badge and table components;
    - motion fully still under `prefers-reduced-motion`;
    - production source maps.
  - **Fixes:**
    - the theme and NOC buttons no longer share an icon;
    - the risk history waits for the engine;
    - the triage flow explains a single state;
    - the English sidebar no longer repeats a group heading.
- **Security and quality:**
  - **Console CSP:** nonce-based, without `unsafe-inline`.
  - **API:** `nosniff` and `no-referrer` on every engine response.
  - **CSV:** console CSV exports neutralize formulas.
  - **Analyst:** the single-alert analyst cleans client-provided alerts.
  - **Active response:** a duplicate idempotency key is denied at commit.
  - **Enrollment:** the registry refuses duplicate token digests.
  - **Reports and noise:** they accept `7d`/`30d` and keep their truncation
    flags honest.
  - **Intel:** a list saved twice no longer glues a BOM to its first
    indicator (found by live fuzzing).
  - **Enrollment test:** it no longer depends on a fixed date.
- **Build and CI:**
  - `make` works again (recipe tabs restored, with a guard).
  - Test tooling installs with `--ignore-scripts --no-save
    --no-package-lock`.
  - Windows `vet` covers the whole module.
  - Nightly fuzzing runs every target, including the ingest first line.
  - The console palette and accessibility (axe-core, 18 views, both
    themes) are checked.
  - Lighthouse baseline: 97/100/96/100.
- **Windows launcher:**
  - `sf-console`/`start-engine` arm the Validation view (`-scenarios`)
    whenever the install ships `scenarios\`. The replay stays inside the
    engine and never reaches the alerts, the store or the risk score.
  - The AD connector (`-ad`) is armed only when the operator writes
    `tools\config\ad.yaml`.

### Detection validation, reports and the noise report (2026-10-05)

- **Detection validation with inert synthetic scenarios (`scenarios/`):**
  - 127 scenarios, one per shipped rule and kill chain, each with its
    ATT&CK techniques and the alerts it must raise.
  - `engine scenarios list|replay` replays them against a laboratory engine
    on loopback only.
  - Every event is tagged `simulation` and pinned to a `LAB-SIM-*` host, and
    every alert derived from simulated evidence carries the tag.
  - CI fails when a scenario stops detecting, when a detection loses its
    scenario, or when a simulated alert goes out untagged.
- **On-demand battery** on a lab engine started with `-scenarios <dir>`:
  - `GET /api/scenarios`, `POST /api/scenarios/run` (202, or 409 while a run
    is in flight), `GET /api/scenarios/runs` and `GET /api/scenarios/runs/{id}`.
  - Nothing a run raises reaches the live engine.
  - Run history persists with the store (last 200 runs) or in memory
    (last 50).
  - The start of a run is answered with a snapshot: answering with the
    record the run goroutine is writing was a data race under `-race`.
- **Reports and noise:**
  - `GET /api/reports` and `GET /api/reports/{kind}` generate an executive
    summary, an incident bundle, fleet coverage or SOC activity, as JSON or
    CSV, over 24h/7d/30d windows.
  - Reports say when they come from the in-memory rings or hit the scan cap.
  - `GET /api/noise?window=24h` ranks the processes, domains and rules that
    make the most events or alerts.
  - Reports only read: they never change alert lifecycle and never touch a
    host.
- **Enrollment:** identity names are unique by construction. A collision
  across re-enrollments used to save fine and then stop the engine at the
  next restart.

### Console: charts, platform status, incident analysis and the light theme (2026-10-05)

- **Dashboard charts:**
  - weekday × hour alert heatmap;
  - donuts for alerts by tactic and by source, and fleet by status;
  - triage flow (source → tactic → status);
  - lifecycle per tactic and per-host risk evolution, which records outages
    as gaps.
  - Every chart exports its data as CSV and itself as SVG or PNG.
- **«Estado de la plataforma»** (`g h`): the engine's runtime counters in six
  panels. What the API does not publish is shown as «no publicado», never as
  zero.
- **AI analyst:**
  - analyzes a whole incident or a multi-alert selection, with the case
    timeline and the forensic bundle as evidence;
  - streams the provider's answer as it is written;
  - providers without streaming still answer in one piece.
- **Light theme** next to the dark one:
  - system/light/dark selector;
  - the NOC wall stays dark;
  - the accent is a token family (`--primary*`);
  - palettes are validated for contrast and color blindness by
    `check_console_theme.py`.

### Quality, security and documentation (2026-10-05)

- **Security:**
  - `deps-audit` workflow: `govulncheck`, `osv-scanner` and `cargo audit` on
    every push, pull request and weekly;
  - a guard against package lifecycle scripts, and another one for workflow
    triggers;
  - Go 1.26.6 or later, which fixes five standard-library vulnerabilities
    reached by the engine (`net/url`, `net/http`, `crypto/tls`,
    `encoding/asn1`), and `golang.org/x/text` v0.39.0;
  - 83 advisories cleared from the website's dependency tree;
  - STRIDE threat model (`docs/MODELO-DE-AMENAZAS.md`) and a line-by-line
    audit of the enrollment protocol;
  - the console-service status page builds its pill from DOM nodes instead
    of `innerHTML`.
- **Fuzzing and bug fixes:**
  - 20 native Go fuzz targets over every input surface (ingest, identities,
    intel, rule and detector loaders, Sigma, mail, reputation indicators,
    API query filters);
  - three bugs they found or that were reported, now fixed:
    - a malformed intel domain could forge an intel hit;
    - a blank before the extension evaded the double-extension check;
    - the ingest auth banner named the wrong credential;
  - an advisory nightly fuzz job.
- **Code and naming:**
  - the correlator is split into five files by responsibility, with no
    behavior change;
  - the remaining old name («security-framework») is gone from the banner,
    OpenAPI and the Docker paths.
- **Documentation:**
  - complete flag, CLI and Prometheus-metric references;
  - the architecture diagram matches the pipeline;
  - `CONTRIBUTING.md`, issue and PR templates;
  - change notes travel as `changelog.d/` fragments until they are
    consolidated here.

### Fewer false alarms from a day in class (2026-10-05)

The laptop's risk score sat at 5–11 all day from three false alarms, all
legitimate and all confirmed in the engine's store.

- **Beaconing:** the Windows DNS Client (`svchost.exe`) talks to the
  configured resolver over TCP port 53 every ~64 s (135 connections in a
  morning). Its traffic to ports 53/853 no longer feeds the detector. DNS
  tunnels show in the query events, and any other process talking to
  port 53 is still tracked.
- **Beaconing:** profiles accept `exclude_domains`, for services whose
  keep-alives are regular by design. An entry covers the domain and its
  subdomains, never look-alikes, and IP-only connections are never
  excluded. The shipped profiles exclude WhatsApp, whose app polls
  `web.whatsapp.com` on 443 and 5222 every ~60 s.
- **«Consulta DNS a dominio generado (posible DGA)»:** a long label made
  only of hex digits is a hash, not a generated name. Examples are
  Microsoft network measurements (`<md5>.azr.footprintdns.com` from
  Edge/WebView2) and ad frames (`<md5>.safeframe.googlesyndication.com`).
  The rule now needs a letter beyond `a-f` in that label.
- A test loads the shipped `beacons.yaml` (a malformed one is fatal at
  startup). The enrollment test that checked a closed connection was
  forgotten now waits for its handler to return.

### Sensor enrollment with tokens and approval (2026-10-05)

- **Engine (`-enroll <file>`):** a new sensor joins with a token from the
  console instead of a hand-made identity.
  - It opens with `ENROLL <token> <host>` and receives a credential of its
    own, bound to that host; later connections use `AUTH`.
  - The host stays pending until an administrator approves it. The engine
    holds its connections off with `{"ack":"pending"}` before any event, and
    the sensor keeps its events in its spool meanwhile.
  - Tokens are single use by default, expire (1 hour to 30 days) and can
    auto-approve a hostname pattern.
  - A host that another identity already reports as is never approved
    automatically.
  - Rejecting or revoking a host closes its open connections at once.
  - `ENROLL` is only accepted over TLS or from loopback.
  - Only SHA-256 digests are kept, in a JSON file written atomically.
  - New API routes: `GET /api/enroll`, `POST /api/enroll/tokens`,
    `POST /api/enroll/tokens/{id}/revoke` and
    `POST /api/enroll/hosts/{name}/{action}`. The writes need an API token.
- **Sensor:** `--enroll-token` / `--enroll-token-file` / `SF_ENROLL_TOKEN`
  with `--token-file`.
  - It stores the credential and deletes the enrollment token file.
  - It retries an engine that is not reachable yet.
  - A pending host is waited for like an unreachable engine, so no events
    are lost.
  - `sf-etw -Install -EnrollToken <token>` does the same for the Windows
    service and keeps the credential across updates.
- **Console:**
  - Equipos → «Añadir equipos» has a token wizard. The token is shown once,
    next to the commands for the new machine.
  - A «Pendientes de aprobación» panel lets administrators approve or reject
    hosts, and shows name conflicts.
  - The host page shows how a machine joined and can revoke it.
  - The console proxy lets these writes through for administrators only,
    with the account name recorded and audited.
- **Windows launcher:** an ingest certificate pair opens the ingest to the
  network with TLS and enrollment. Without one, nothing changes: loopback
  only.

### ETW sensor as a Windows service (2026-10-05)

- `sf-etw -Install` registers the `bluetardigrade-sensor` service:
  - one UAC prompt, from a normal PowerShell;
  - it runs as SYSTEM, starts with Windows and restarts itself if it fails;
  - no elevated window is needed afterwards;
  - `sf-etw` shows the status (what the engine sees, and the log for
    administrators); `-Start`, `-Stop`, `-Restart`, `-Uninstall [-Purge]`.
- Install layout: the binary is copied to `Program Files` (a SYSTEM
  service must not run a user-writable file); spool, log and ingest token
  live in `ProgramData` with SYSTEM/Administrators-only permissions.
- The sensor gains `--service`, `--log <file>` (output to a rotated
  file) and `--token-file <file>` (the token stays out of the service's
  command line).
- A manual sensor refuses to start while the service runs (both would
  use the same ETW sessions).
- Heartbeats report `run_mode` (service or console). The engine and
  `/api/fleet` carry it, and the host page in Equipos shows it.
- The installer adds `sf-etw` and says when the service runs an older
  build after `sf-update`. The uninstaller refuses to delete files while
  the service is installed.

## [v1.0.0-rc1] — 2026-10-05 — first release candidate

The first candidate for 1.0. The Windows ETW sensor is verified on a real
laptop (Windows 11 25H2):
- process starts with image path and SHA-256;
- DNS queries with their answers;
- TCP connections with their domain;
- registry writes, with the alerts they raise.

The engine brings:
- 114 enabled rules;
- cross-host correlation chains, beaconing, thresholds, local threat intel
  and the per-host baseline;
- fleet heartbeats with silent-sensor alerts;
- forensic bundles and incidents.

The console adds per-analyst accounts and an audit trail.

All components report the same version now: engine `v1.0.0` (release
binaries report their tag), ETW sensor `1.0.0`, console and console service
`1.0.0`, API spec `1.0.0`.

Before `v1.0.0`:
- a 24–48 hour real-use run;
- test sheet sections 7 (accounts) and 4 (a second machine), in
  `docs/PRUEBAS-PENDIENTES.md`.

### Known limitations

- **Sensor:**
  - The ETW sensor is Windows-only and runs from an Administrator window
    (kernel ETW needs it). It runs as a Windows service from 1.1.
  - Endpoints are enrolled by hand (`ingest-identities.yaml`).
    Single-use enrollment tokens and an installer package are planned.
  - A registry key opened relative to a handle that predates the sensor
    shows an unknown root (`?\Software\...\Run`). The data written to a
    value is not captured.
  - About 10% of DNS events carry no answer (cached or failed lookups).
    A TCP connection carries its domain only when the sensor saw the
    lookup.
  - ETW lost events are not reported in the heartbeat yet.
- **Noise:**
  - Routine vendor software is not aggregated. On the test laptop, Lenovo
    Vantage starts four add-ins every minute: 43% of process starts at
    idle. Aggregation, a known-software list and conditional suppressions
    are planned for 1.1.
  - "Lectura del portapapeles desde la línea de comandos" also fires on
    legitimate tools that read the clipboard through PowerShell, such as
    developer assistants. Suppress it per host until conditional
    suppressions land.
- **Scale and deployment:**
  - One engine node on SQLite, measured on one real host and in the lab.
    There are no large-fleet measurements yet.
  - The console listens on loopback over HTTP. For analysts on other
    machines, put it behind an HTTPS reverse proxy.
  - Release assets are the engine and collector binaries. `install.ps1`
    builds the ETW sensor and the console from source (Rust and Bun).
- **By design:**
  - Threat intel comes only from local files; nothing is downloaded.
  - The console runs no actions on endpoints.

### Fleet after a laptop suspension (2026-10-05)

- The engine no longer reports "sensor sin señal" after it was itself
  suspended (a laptop with the lid closed): when its fleet check sees a
  wall-clock gap of more than three intervals, every sensor gets a fresh
  grace period.

### DNS rebinding guard for the tokenless engine API (2026-10-04)

Security

- A loopback engine API without `-api-token` now answers only to Host
  `localhost` or an IP literal (421 otherwise). Before, a web page the
  operator visited could rebind its own DNS name to 127.0.0.1 and, as a
  same-origin client, read every event and alert and close alerts (or
  write suppressions with `-api-write`). Engines with a token, or bound
  beyond loopback, are unchanged; reach a tokenless engine by name only
  after setting a token.

Tests

- `TestAlertStatusPersistErrorHidesPath` skips when run as root, where a
  read-only directory is still writable (container CI runners).

### First run on a real Windows host (2026-10-04)

- ETW sensor, found and verified on the first real run:
  - short-lived processes (`reg.exe`, `whoami.exe`, `conhost.exe`) had
    no image or hash: they exit within the ~1 s ETW delivery. The image
    now also comes from Microsoft-Windows-Kernel-Process event 1 (NT
    path mapped to the drive letter); after the fix 19 of 19 process
    starts carried it, and the hash of `whoami.exe` matched
    `Get-FileHash`.
  - every DNS query arrived with status 87 and no answer: Windows reports
    a query first with that status and then with the result, and the
    repeat suppression kept the first. After the fix 15 of 16 queries
    carried their answer.
  - not one registry write was reported: Kernel-Registry's SetValueKey
    names the key only by its kernel object (KeyName empty on all of
    them). Keys are now named from the OpenKey/CreateKey/CloseKey events;
    a handle opened relative to a base that predates the sensor keeps
    its known part under an unknown root (`?\Software\...\Run`).
    Verified: the HKCU Run-key write raised "Persistencia en clave Run via
    registro". `--debug-registry <fragment>` prints how keys are named.
  - the transport says when it reconnects (only failures were printed).
  - "Sensor sin señal" fired on its own while the sensor was stopped.
  - Ctrl+C closes both ETW sessions cleanly; 0.1-0.2 s of CPU and 15 MB
    of memory at idle, also with the registry key tracking.
- Beaconing: four false "C2 beacon web lento" alerts on the first real
  run, all legitimate polling: DNS lookups that Chrome and a web app repeat
  every ~64 s, and TCP to the router's DNS on a link-local address. DNS
  query events and loopback, link-local and multicast destinations no
  longer feed the detector; connections to routable addresses (with the
  domain the sensor attaches) still do.

### Second review round (2026-10-04)

- Fixes:
  - Cross-host chains followed built-in identities that exist on every
    machine: the ETW sensor reports SIDs (`S-1-5-18` is SYSTEM, which
    remote-execution tools run as), and localized or virtual accounts
    (`AUTORIDAD NT\Servicio de red`, `NT SERVICE\…`, `DWM-1`) slipped
    through, so routine remote administration could raise "Cuenta
    saltando entre equipos". Only user accounts and user SIDs are
    followed now.
  - Fleet restore: a sensor already reported silent before the restart
    showed as online for the grace period, and hosts without heartbeats
    briefly showed as online; the grace now only covers sensors that
    were healthy at shutdown.
  - Header drop-downs: keyboard focus moves into the panel when it
    opens, Tab past its last control returns to the chip.
- ETW sensor: the process name comes from the image path when it matches
  the kernel's name (the kernel cuts names at 14 characters; a reused
  PID is never mislabeled), also for the start-up rundown that names the
  processes of network and registry events.
- Intel hits on DNS events say "consulta DNS" / "respuesta DNS" instead
  of the raw field, and "proceso nuevo" alerts carry the image SHA-256
  in their enrichment (`image_sha256`).
- Sysmon sensor (`sf-sensor`): DNS queries never carried their answer.
  The parser expected an invented `A:1.2.3.4` form (and its self-test
  used it); Sysmon writes `type:  5 alias;::ffff:1.2.3.4;`. It now reads
  the real format, so IP intel lists match Sysmon DNS answers too. CI
  runs the sensor self-test on Windows PowerShell 5.1.
- `sf-engine doctor` validates `ingest-identities.yaml` with the engine's
  loader (a malformed file stops the engine at startup).

### Review round: fixes, observability and the host baseline (2026-10-04)

- Fixes:
  - ETW sensor: DNS repeats are suppressed with a sliding window. The
    fixed "once a minute" turned a fast poller into a perfectly regular
    60 s series that the beacon detector would flag as an implant.
  - ETW sensor: if the network/registry session cannot start with the
    DNS provider (ferrisetw aborts on the first failing provider), it is
    retried without DNS instead of losing network and registry too.
  - Engine: baseline entries and retired fleet hosts pending persistence
    are drained every 30 s even without `-store` (they used to grow).
  - `engine validate` and `sf-engine doctor` no longer report the steps
    with alternatives as missing rules; a step is dead only when none of
    its alternatives is loaded.
  - Console: the header drop-downs (critical-alert notifications and the
    new detectors menu) were clipped by the scrolling chip row; they now
    float above the page.
  - Console accounts: login failures are tracked for real accounts only
    (a flood of invented names could flush a real account's lockout).
  - `scripts/console-user.mjs`: the second password prompt was hidden on
    a terminal.
  - Windows launcher: deleting `console-users.json` and restarting in the
    same PowerShell left `CONSOLE_USERS_FILE` set, locking the console.
  - Engine: an invalid `SF_BASELINE_LEARN` is reported instead of
    silently ignored.
- `/api/stats` and `/metrics` carry threat-intel and baseline counters
  (OpenAPI documented, parity-tested).
- `GET /api/baseline?host=` and a *Línea base de procesos* card on each
  host page: learning window, known processes (filterable) and the
  host's novelties.
- Header: one **detectores** chip with a drop-down replaces the
  correlator, beacon and threshold chips (the row no longer overflows).
- Intel lists also accept `IP:port`, `domain:port`, defanged indicators
  (`evil[.]com`, `hxxps://`), wildcards and AdBlock rules.
- `sf-engine doctor` checks the intel folder, the `baseline.learn`
  setting and the console accounts file.

### Threat intel, baseline, cross-host chains, analyst accounts and sensor hashes (2026-10-04)

- **Offline threat intelligence** (`internal/intel`, `-intel`, default
  `./intel`): indicator lists the operator drops in a folder (IPs, CIDR
  ranges, domains with their subdomains, hosts-file lines, URLs, MD5 /
  SHA-1 / SHA-256). Every event is matched by destination/source IP,
  domain and process/file hash; a hit is a high `intel-match-<list>`
  alert, once per indicator and host every 10 minutes. Re-read on
  change, never downloads anything; a bad file is logged and retried
  instead of stopping the engine. `GET /api/intel` (OpenAPI documented).
- **Per-host process baseline** (`internal/baseline`, `-baseline-learn`,
  default 24 h): after its learning period a host running a process it
  never ran raises a low `baseline-new-process` alert, rate-limited to
  10 per host per hour. Persisted with `-store`.
- **Fleet inventory persistence**: with `-store` the machine inventory
  survives restarts, and restored sensors get a full grace period, so
  an engine restart raises no wave of silent-sensor alerts.
- **Cross-host kill chains**: sequences gain `scope: user` with
  `min_hosts` (follow one account across several machines) and steps
  with alternatives (`rules: [...]`). `sequences/lateral.yaml` ships two
  lateral-movement chains. `/api/sequences` reports `step_rules`,
  `scope` and `min_hosts`; the Cadenas view shows them.
- **Console accounts and roles** (`CONSOLE_USERS_FILE`, optional):
  per-analyst logins with viewer / analyst / admin roles enforced by the
  engine proxy, the account name written as `by` on triage, incidents
  and notes, an audit trail of every console write
  (`CONSOLE_AUDIT_FILE`, `data\console-audit.jsonl` on Windows) visible
  to administrators, and `scripts/console-user.mjs` to create entries
  (PBKDF2-SHA256). Without the file nothing changes.
- **Incident report export**: Markdown and a printable HTML page with
  the entity graph, from the incident page.
- **Detección -> Inteligencia** tab: loaded lists, counts per kind,
  baseline state and the latest hits. Reputation lookups now include
  the SHA-256 of the image (VirusTotal).
- **ETW sensor**: process starts carry the full image path and its
  SHA-256 (hashed off the ETW threads, cached, files over 100 MiB
  skipped; `--no-hash`); DNS queries from Microsoft-Windows-DNS-Client
  become `network.connect` with `protocol: dns`, and recent answers
  name the domain of the TCP connections that follow (`--no-dns`).
- Fixes: the incident graph only draws the case hosts' connections
  (it used to pull every host in the event buffer); clippy findings in
  the sensor (boxed TLS stream, `is_ok`). CI now runs the sensor's unit
  tests and clippy (host and Windows target).

### Remote fleet: machine inventory, sensor heartbeats and silent-sensor alerts (2026-10-04)

- `internal/fleet` keeps one record per reporting host: first and last
  seen, recent rate, sources, connection addresses, ingest identity and
  the sensor's last health report. Bounded, in memory, retires hosts
  after seven days.
- Sensors send `sensor.heartbeat` every 60 s: the Rust sensor (with the
  Windows version) and `sf-sensor`. The ingest consumes it into the
  inventory and never forwards it to rules, rings or storage.
- A sensor that stops its heartbeats past 3 x its interval (at least
  3 min) raises one `fleet-sensor-silent` alert per outage (high,
  T1562.001), through the suppression gate.
- `GET /api/fleet` (OpenAPI documented).
- **Equipos** becomes the fleet manager:
  - status counters and an online / silent / idle filter;
  - a status pill per machine;
  - a sensor card on the host page (sensor, OS, capture, last heartbeat,
    uptime, IPs, identity, spool/drops) with a warning when silent;
  - a sidebar badge counting silent sensors;
  - an enrollment assistant that writes the commands for a new machine.
  
  The console never connects to the machines.
- Windows launcher: the ingest listens beyond loopback only when
  `tools\config\ingest-identities.yaml` exists, with ingest TLS when a
  certificate pair sits next to it.
- `sf-sensor` (Sysmon) fix: its live loop called
  `EventLogWatcher.WaitForNextEvent()`, which .NET does not have, so every
  pass threw and reconnected. It now reads new records by EventRecordID
  every second.
- New docs:
  - `docs/FLOTA-REMOTA.md`: enrollment, identities, TLS certificate,
    firewall, boot task, maintenance;
  - `docs/PRUEBAS-PENDIENTES.md`: checklist for the real Windows host.

### Rust sensor: network connections and registry writes (2026-10-04)

- A second real-time ETW session adds two event types:
  - `network.connect` from Microsoft-Windows-Kernel-Network: TCP
    connection attempts, IPv4 and IPv6, with ports decoded from network
    byte order. Loopback is skipped.
  - `registry.set` from Microsoft-Windows-Kernel-Registry: value writes
    to the keys detections read.
- Event ids are filtered in the kernel and registry keys by a curated
  list. Paths and values follow Sysmon's format, so the existing rules
  fire on either sensor. This was verified with the rule tester on Run,
  ms-settings UAC bypass, RDP, IFEO and C2-port events.
- A PID -> name table, fed by process starts and the start-up rundown,
  names the process behind network and registry events.
- New flags: `--no-network`, `--no-registry`, `--registry-all`. When the
  extra session cannot start the sensor warns and keeps process events.
  Ctrl+C stops both sessions.

### Console: incidents, hosts, alert actions and NOC mode (2026-10-04)

- **Detección:** one section with tabs for Reglas, Cadenas, Supresiones
  and Probador. The old view ids and deep links keep working.
- **Probador:** paste an event (or pick an example) and see which live
  rules match and on which fields, with no alert and nothing stored.
- **Incidentes:** case list and detail.
  - Status, severity, owner and summary.
  - Affected hosts and the alerts of the case.
  - An incident graph and a timeline with notes.
- **Equipos:** one page per host, opening the riskiest one by default.
  - Risk and stat tiles.
  - Live process tree, entity graph and timeline.
  - Network destinations, and an "open incident with its alerts" action.
- **Alertas:**
  - Checkbox selection with select-all.
  - An action bar for the selection:
    - acknowledge, close or reopen with one note;
    - add to a new or existing incident;
    - suppress each rule on its host (reason and expiry required);
    - export JSONL or CSV;
    - send the most severe alert to the analyst.
  - Quick actions in the detail:
    - open the host page;
    - add to an incident;
    - suppress on this host;
    - contain the process (operator name and credential; the engine
      verifies and audits it);
    - on-demand IP reputation when a provider key is set.
- **Critical alert notifications:** a bell in the header turns on browser
  notifications and an optional tone for new open critical alerts.
  - Off by default and stored per browser.
  - The backlog is never replayed on open or on reconnect.
- **Modo NOC:** full-screen rotation for a wall monitor.
  - Three screens: situation, investigation graph, and coverage and hosts.
  - Arrows switch, Space pauses, Escape or leaving full screen exits.
  - Shell shortcuts are paused while it is open.
- The command palette ranks matches in a command's name first ("noc"
  finds Modo NOC before a description that contains the word).

### Windows launcher: token, writes and history (2026-10-04)

- `sf-console` and `sf-sensor` now start the engine with a bearer token
  on every install (generated once into `tools\config\api.token`, read
  by the engine, console, hub and `doctor`), `-api-write` so the console
  can create suppressions, and SQLite history in `data\sf-store.db`.
- Active response is armed only when `tools\config\respond-operators.yaml`
  exists (per-operator credentials from `sf-engine operator-credential`);
  the audit goes to `data\respond-audit.jsonl`.

### Incidents, rule tester and reputation lookups (2026-10-04)

- Incidents (`internal/incident`, `-incidents ./incidents.json`): cases
  grouping alerts with status, severity, owner, hosts and a timeline that
  records every change. REST under `/api/incidents` and an `incident` SSE
  frame per change; atomic JSON persistence, fatal on a malformed file,
  bounded store and fields.
- `POST /api/rules/test`: dry-run one event against the live rules and
  get the matches and matched fields, with no side effects.
- `GET /api/reputation`: opt-in, on-demand VirusTotal / AbuseIPDB
  lookups (`SF_VT_API_KEY`, `SF_ABUSEIPDB_API_KEY`). Private addresses
  refused, six-hour cache, per-provider rate limits, nothing looked up
  unless an analyst asks.
- OpenAPI documents the eight new operations (drift guard in sync).

### Detection coverage pack (2026-10-04)

- 39 new rules (75 -> 114) so 13 of the 14 ATT&CK tactics have
  detections:
  - initial access: webshells and xp_cmdshell, payloads run from mail
    attachments or archive caches, Equation Editor, unusual formats
    from Downloads;
  - privilege escalation: fodhelper/eventvwr/sdclt UAC bypasses, IFEO
    debuggers, accessibility binary replacement, Potato/PrintSpoofer,
    services in user-writable paths;
  - collection and exfiltration: password-protected archives, screen and
    clipboard capture, browser credential stores, PST/OST copies,
    rclone, curl/PowerShell/BITS uploads, scripted FTP;
  - discovery, lateral movement and C2: recon spawned by documents or
    script hosts, antivirus inventory, setspn, network scanners, remote
    sc services, WinRM, RDP enabled by registry, tunnels, interpreters
    on classic C2 ports, remote access tools;
  - evasion and impact: AMSI bypass, WMI subscriptions, PowerShell
    history and script block logging tampering, password hunting,
    backup/security services stopped, cipher /w, ransom notes;
  - reconnaissance: IDS active scanning, honeypot fingerprinting.
- 7 new kill chains (4 -> 11) in `sequences/campaigns.yaml`: data theft
  (archive + upload, archive + rclone), ransomware preparation, webshell
  with internal recon, credential theft then lateral movement, UAC
  bypass then LSASS dump, malicious document then download.
- Every new rule has an attack case and benign twins in
  `internal/rules/attack_coverage_test.go`; the scenario feed and the
  store/sequences E2E keep their canonical counts.
- `suppressions.example.yaml` documents host-scoped exceptions for the
  rules that legitimately fire in some organisations.

### Professional SOC console, README and brand (2026-10-03)

The previous console is preserved at the `console-v1` tag.

Console

- Every view redesigned on the neutral zinc design system of the first
  console, refined: glass panels with hairline borders, one blue accent,
  the original tardigrade mark in the sidebar (its halo breathes while the
  engine is live), view descriptions and a UTC clock in the header.
- React Bits motion, all frozen under `prefers-reduced-motion`:
  - CountUp on stat tiles, a rolling Counter on the critical hero;
  - AnimatedContent cascade when a view mounts, GlareHover on tiles;
  - plus the existing SpotlightCard, AnimatedList, DotGrid, BlurText,
    ShinyText, DecryptedText and StarBorder.
- Graphs:
  - investigation graph of the window (hosts, users, processes,
    detections, network destinations), with a deterministic force layout,
    neighbourhood highlight, flowing edges for open critical detections and
    observed connections, and click-through to the alert queue;
  - per-alert graph (radial: detection, host, user, process and parent,
    destination) in the alert detail;
  - process tree built from the forensic bundle, with the process that
    fired highlighted;
  - kill chains drawn as flows: steps, live connectors and a campaign node.
- Charts (dependency-free SVG kit in `src/components/charts`):
  - area with crosshair and an alert marker rail;
  - stacked columns, bar lists, part-to-whole bar, meters, sparklines;
  - ATT&CK tactic strip and a host x tactic heatmap.
  - Every chart has a table view or is a table, tooltips never gate a
    value, keyboard focus with arrow keys, honest unavailable states.
- Palettes validated with the dataviz six-checks script on the panel
  surface:
  - severity is a five-step status scale, always with an icon and a label;
  - categorical series use the validated adjacent order.
- Panel: triage hero, lifecycle split, stat tiles with sparklines from the
  polled `/api/stats` history, sensor activity, alerts by severity,
  investigation graph, hot hosts, top rules, detections of the last hour,
  telemetry mix, ATT&CK coverage, host x tactic heatmap and a pipeline
  health strip. Charts open the alert queue with the matching lens.
- Flujo en vivo: ingest rate, event-type mix and network destinations;
  the bars filter or search the feed.
- Alertas: severity strip that also filters the queue; fixed column layout
  so the alert name keeps room next to the detail panel.
- Reglas: coverage by ATT&CK tactic, severity and event type, each a filter.
- Supresiones: scope and expiry summary plus a proper table.
- Respuesta activa: audit decisions, denial codes and attempts per operator.
- Analista IA: panel headers, channel state, conversation bubbles.
- `src/lib/soc-metrics.ts` and `src/lib/entity-graph.ts` hold the pure
  aggregations and layouts, with tests.

Repository

- New README body (validated Windows quickstart, features, security
  model, architecture) under the original header and logo.
  `install.ps1` prints an ASCII tardigrade.
- Retired `docs/arquitectura-tecnica-v0.11.pdf` and its `scripts/arq_v04`
  generator: the PDF no longer matched the code.
- Console captures regenerated from a loopback lab engine with
  `docs/assets/src/capture_console.mjs`. The animated GIFs and the
  superseded captures were removed.

### Security, detection correctness and throughput review (2026-10-02)

Breaking for exposed consoles: a console allowed on non-loopback hosts
now needs `CONSOLE_ACCESS_TOKEN` (or `CONSOLE_ALLOW_UNAUTHENTICATED=1`),
and an analyst hub bound beyond loopback needs `HUB_ACCESS_TOKEN` (or
`HUB_ALLOW_UNAUTHENTICATED=1`). Loopback deployments are unchanged.

Security

- Stored evidence is append-only: an event id already stored with a
  different payload keeps the first copy (it was replaced, so one
  sensor could rewrite another host's evidence). Conflicts are counted
  (`store_id_conflicts`, `sf_store_id_conflicts_total`, console issue).
- Per-sensor ingest identities (`-ingest-identities`, `engine
  ingest-identity`): own token per sensor, bound to its hosts; events
  for other hosts are refused and counted
  (`ingest_identity_violations`); accepted events carry
  `attributes.ingest_identity`.
- Ingest: the first line is capped at 4 KiB while AUTH is pending (512
  unauthenticated connections could pin ~512 MiB); credentials are set
  before the listener starts serving (startup race).
- Console: `bun run dev/start` bind 127.0.0.1; `CONSOLE_ACCESS_TOKEN`
  gates every page, asset and API call with HTTP Basic auth. Host
  pinning alone did not stop `curl -H 'Host: localhost'` from the LAN
  reading the engine with the operator's token.
- Analyst hub: `HUB_ACCESS_TOKEN` authenticates every socket (the
  Origin allowlist only binds browsers); the console fetches it from
  the authenticated `/api/hub-token` route. The analyst analyzes the
  hub's own copy of an alert instead of the client payload.
- Active response: operators file version 2 with a credential per
  operator (`X-SF-Operator-Token`, `engine operator-credential`);
  version 1 still works with a startup warning.
- Sensor TLS trusts only the `--tls-ca` bundle (native-tls also trusted
  the system roots).
- API server: idle timeout, header cap, bounded 401 throttle map.
- Releases carry a Sigstore-signed SLSA build provenance attestation.

Detection correctness

- Kill chains: each step keeps the event time of its latest hit and the
  chain fires when max-min fits the window. A stale early hit no longer
  anchors the window (A, B, C within 2 minutes now fire a 5m chain) and
  an out-of-order event no longer stitches steps days apart. Dead
  chains are reclaimed, so a long uptime cannot fill the 8192-state
  cap and stop correlation for new hosts.
- Beaconing and thresholds run on event time (future timestamps clamped
  at +5 min): imported logs no longer fake bursts or hide beacons, and
  batching sensors no longer blur jitter. Clock steps back restart the
  affected key.

Performance

- Alert dedup expires keys through a FIFO queue: ~1.9 ms per alert with
  60k live keys before, constant now.
- `FieldMap` without the JSON round trip: 8.0 to 1.7 us per event, exact
  parity pinned by randomized and fuzz tests.
- With `-store`, drained event batches are persisted in one transaction
  before publication: ~8.3k to ~23.6k events/s on the same machine.
- Sensor: delivery moved off the ETW thread to a bounded queue with an
  optional on-disk spool (`--queue`, `--spool`, `--spool-max-mb`).

Rust ETW sensor fixes found on a real Windows host

- Every event inside a ~7 minute bucket carried the same timestamp:
  ferrisetw 1.2.0 rebuilds the FILETIME from the high dword twice. The
  sensor now decodes the raw record time itself.
- The sensor never reported command lines or parent PIDs: the
  Microsoft-Windows-Kernel-Process ProcessStart event has no
  CommandLine and names the parent ParentProcessID, so all 46 rule
  conditions on `process.command_line` were blind to it. It now reads
  the kernel Process/Start event (named system-logger session), which
  carries both; names truncated by the kernel are recovered from the
  command line, and `user` is the new process owner's SID instead of
  the account running the sensor. `process.image` is no longer
  reported (the kernel event has no full path).
- "Access denied" now says to run the sensor elevated.
- Ctrl+C (or closing the console) stops the kernel session; a session
  left by a killed run is stopped and the start retried, instead of
  failing with AlreadyExist.
- Ctrl+C no longer loses what the sensor holds in memory: the line it
  was sending and the queued ones get one delivery attempt each and
  otherwise go to the spool (counted as dropped when there is none); an
  interrupted spool replay keeps its file for the next start.
- The sensor starts even when the engine is not listening yet (boot
  order, engine restart): events wait in the queue/spool. Only
  configuration errors (CA bundle, TLS verification, rejected token)
  abort the start.
- `sf-console -Stop` no longer claims success when the processes were
  started from an Administrator window and could not be stopped.
- Installer: when another install (e.g. the old security-framework one)
  comes first on the user PATH, the new bin moves to the front instead
  of being appended behind it; the PATH is read and written through the
  registry API (keeps REG_EXPAND_SZ and non-ASCII folders) and the
  change is broadcast to new terminals. A leftover security-framework
  install is reported with how to remove it.
- Installer: an update stops with a clear message, before modifying
  anything, when the engine/collector binaries are still running (e.g.
  started from an Administrator window); a running sensor no longer
  aborts the end of the install.
- Installer: native tool output is no longer printed twice, and go, git,
  bun, Next and cargo output is decoded as UTF-8 (no more `Ô£ô`).
- Engine: hot-reload announces rules/sequences/beacons/thresholds only
  when a set changes (it printed four lines every 15 s), and a broken
  edit to any of them is now logged once instead of ignored.
- Ingest: error acks are written with a deadline. The Rust sensor never
  reads them after AUTH, so ~1000 refused lines (malformed JSON or a host
  outside the identity binding) used to park the connection handler for
  good; the connection is now closed and the refusals stay counted.

Also: tests for `internal/tlsutil`, 28 ATT&CK context notes for the
analyst, and cosmetic leftovers of the old product name replaced
(Splunk source, notification subject, Message-ID and ETW session name
kept on purpose).

### Deployment diagnostics, phishing and SOC reliability

- Add `engine doctor` with JSON/exit status, bounded authenticated probes,
  verified TLS, local rule validation, Sysmon checks and console/hub checks.
  Generated `bench` telemetry is labelled alongside scenario data.
- Expand offline EML inspection with six explainable phishing indicators
  and shipped rules (75 enabled rules total); do not visit URLs or execute attachments.
- Change console brand/navigation/chart accents to blue and make empty
  activity intervals actually empty.
- Add Windows Server boot tasks with protected installation files, shared
  credentials, SQLite and foreground process recovery; document unsigned
  build limitations under Smart App Control and provide a package signing tool.
- Expose failed SQLite writes through stats, Prometheus, doctor and the
  dashboard so retained evidence loss is visible to SOC operators.
- Reject native API writes from foreign browser origins while preserving
  originless CLI clients. Rebuild legacy SQLite search indexes transactionally
  once so retained alerts/events remain searchable by their complete identity.

### Installer and product telemetry

- Fix PowerShell collection/version parsing, validate reusable portable tools,
  require Node 20.9+, use baseline Bun and frozen console lockfiles.
- Preserve operator data in staged ZIP updates and use git fast-forwards
  with explicit refusal of local changes/divergence.
- Correct uninstall location and bin PATH cleanup, reject dangerous roots
  and detect same-path installer self-replacement.
- Honor NoConsole without Node/Bun provisioning; report console failures as
  incomplete and do not enable failed console autostart.
- Remove shipped demo generators/launchers/release binaries; install the
  observed-log collector. Scenario/bench helpers are tests-only, restricted
  to literal loopback targets. Keep historical evidence labels.
- Add Windows PowerShell 5.1 behavioral installer/update checks, including
  real engine/collector compilation in a temporary install.

### Added

- Six explicit SOC import formats in the operational Go `collector`: Suricata
  EVE, Zeek JSON conn, individual osquery differential rows, Cowrie JSONL,
  Windows Firewall W3C logs and offline EML. Verified remote TLS/auth,
  bounded records, explicit source timezone and no uncertain-write replay.
- Fourteen source-gated SOC rules (69 enabled total) and two volumetric
  thresholds for Cowrie logins and inbound firewall drops (four total).
  osquery readonly schedule in `configs/osquery-soc.conf`.
- `engine report` interactive/strict-notes workflow with exact API alert lookup,
  frozen evidence, human classification and exclusive Markdown/JSON output.
- Ten browser-local investigation reports with explicit save, detected stale
  revision protection, Markdown/JSON downloads and a saved snapshot catalog.
  Reports remain accessible after alert retention and do not change triage.
- Authenticated real collector/engine smoke plus parser, rule, TLS, report,
  DOM and Chromium regressions; test inputs remain labelled inert fixtures.

- A PowerShell syntax guard (`scripts/dev-tests/check_powershell_syntax.ps1`)
  parses every `.ps1` in the tree with the real PowerShell AST parser. It
  runs in CI twice — pwsh on Ubuntu and Windows PowerShell 5.1 on the
  Windows job, the parser that actually executes `irm | iex` on a stock
  box — and in `make ci` when pwsh is available.
- Browser-local saved searches in Alertas and Flujo: 20 bounded, validated
  filter presets with apply/update/delete, cross-tab updates, reload and
  browser Back support. Only filters are saved, including the query text.
- A whole-window source summary and persistent demo indicator when
  simulated events are mixed with Sysmon/ETW records; sources are declared
  by the sender, not attested. Added regressions and desktop/mobile captures.
- Six `file.write` alarms in `rules/windows/file-staging.yaml`: Office
  payloads, script-written DLLs, downloaded/extracted DLL candidates,
  PowerShell profiles, Office startup content and LSASS dump artifacts.
  That increment brought the pack to 55 enabled rules; medium signals document their
  legitimate uses and require investigation rather than automatic response.
- Full forensic snapshot downloads in JSON and versioned JSONL, retaining
  the alert, metadata, raw event fields, hashes and enrichment.
- A generated full-ID rule inventory with a CI/`make ci` drift check.
  Regenerate with `python3 scripts/dev-tests/check_rule_inventory.py --write`.
- An authenticated loopback smoke validates the real ingest → alarm →
  frozen-evidence path with inert fixtures, including the capture threshold
  and read authorization; no attack commands or active response are run.

### Fixed

- Direct and hub alert mappings retain source, observation attributes and
  network context; the hub preserves `info` severity. Ring and SQLite searches
  share source/attribute/flow fields. Distinct imported mail records no longer
  collapse into one observer/PID-zero dedup key.
- Bridge stop during probe/snapshot no longer opens a late stream; polling and
  header timers are released on failures, stream readers cancel on shutdown,
  and SSE frames/incomplete buffers are bounded.
- Source declaration summaries identify all six imported formats while
  retaining the demo label for mixed windows; source remains unattested.
- CLI stale rule counts and Makefile Go/staticcheck prerequisites corrected;
  collector included in future Linux/Windows release builds.

- The installer no longer dies on git's own progress banner: `git clone`
  always writes "Cloning into ..." to stderr, and under
  `$ErrorActionPreference='Stop'` Windows PowerShell 5.1 turns the first
  REDIRECTED stderr line into a terminating `NativeCommandError` — the
  `2>&1`/`2>$null` redirects materialize the ErrorRecord before
  discarding it. Every native call (git, go builds, reg, netsh, tool
  version probes) now goes through `Invoke-Native`, which runs with
  `EAP=Continue`, echoes progress, keeps the text for diagnostics and
  throws with the real exit code and detail. `go build` failures now
  surface the compiler error in the throw. A CI/`make ci` lint
  (`check_installer_native_stderr.py`, with `--self-test` fixtures from
  the original crash) keeps the pattern from returning. The system-Go
  probe also moved 1.22 → 1.26 to match `go.mod`.
- The Windows installer was un-runnable: `"cannot verify $Url: …"` in
  `Invoke-Download` is a PowerShell parse error
  (`InvalidVariableReferenceWithDrive` — `:` after a variable is read as
  a drive/scope qualifier), so `irm | iex` aborted before any step. Now
  `${Url}`. The Go toolchain pin also moved 1.22.10 → 1.26.8: `go.mod`
  requires 1.26.0 and the installer sets `GOTOOLCHAIN=local`, so a green
  parse still ended in a refused build.
- CSV escaping now covers every event/alert text column, including IDs,
  sources, rules, tags, destinations and registry keys. LF, fullwidth formula
  prefixes and leading whitespace are handled; JSONL and stored data remain
  exact. Numeric PID/port columns are preserved.
- Analyst progress no longer adds cosmetic delays or simulates token
  streaming after receiving a completed response. Steps describe local
  preparation/context lookup and the actual configured-provider request.
- All analyst alert/rule metadata is bounded inside JSON evidence blocks;
  an unbounded duplicate of process fields outside the prompt fences was
  removed. Provider failures produce no invented analysis.
- Feed typing now uses the same 120-character limit as the URL, avoiding
  changed results after reload. README/web copy distinguishes the real
  engine session from its demo records and collector verification limits.
- YAML graph validation detects cyclic aliases, bounds expansion before
  arithmetic can overflow, and checks composed flow depth even when quoted
  closers offset the raw pre-scan. The graph walk no longer recurses.
- Partial process telemetry preserves known identity. Parent lookup checks
  TTL immediately, engine-derived keys are recomputed, and dated events from
  an older PID incarnation cannot replace/terminate a newer tracked process.
- Startup detection uses the canonical filename when optional extension
  metadata is absent or inconsistent; its ATT&CK tag is now T1547.001.
- Forensic captures exclude unrelated future-dated events, retain an observed
  triggering event when truncating, and serialize empty timelines as arrays.
  The default evidence directory is excluded from Git.
- The forensic panel retries failed queries, validates returned evidence and
  alert identity, accepts older null collections, and resets on alert change.
  DOM and Chromium checks cover retries, stale responses and real downloads.
- Installation docs now require Go 1.26; rule counts and the roadmap reflect
  the delivered artifact detections and evidence export.

## [v0.2.0] — 2026-10-01 — the bluetardigrade round

A hardening, cleanup and rebranding release: every open finding from the
full external review of v0.1.0 landed, the repository lost ~19 MB of process
artifacts, and the project is now **bluetardigrade** (renamed from
`security-framework`; GitHub redirects old URLs, Windows shims keep their
`sf-*` names for upgrade compatibility).

### Added

- **Native TLS for the HTTP API** (`-api-cert` / `-api-key`): hot-rotated on
  file mtime change through the same reloader contract the ingest listener
  has had all along (reloader promoted to the shared `internal/tlsutil`).
- **YAML alias-bomb guard** (`internal/yamlcheck`): every loader now rejects
  reference bombs (billion laughs) and deep flow nesting before a typed
  decode can expand them — one guard for all nine YAML surfaces.
- **Ingest connection cap** (512): a pre-auth connection flood can no longer
  exhaust FD/RAM; rejections are counted in the existing `rejected` counter.
- **401 brute-force throttle** per remote address (30/min window, then 429)
  and an **SSE subscriber cap** (64) on the stream route.
- **Console-service rate limiter**: 10 analyst requests per rolling minute
  per connection, on top of the existing concurrency slots — sequential
  paid calls on the operator's API key are bounded now.
- `cargo` ecosystem in dependabot (the Rust sensor finally tracked).
- New live capture set (`console-live.gif` + six views) taken from a real
  engine session feeding the production console build.

### Changed

- **Renamed to bluetardigrade**: README, website (new animated landing with
  React Bits components, blue identity, tardigrade logo), console branding,
  installer defaults (`%LOCALAPPDATA%\bluetardigrade`, repo URL), docs.
- **CI unblocked**: staticcheck pinned to 2026.2.1 (2024.1.1 did not support
  the Go 1.26 line dependabot bumps to), Go module dependencies and base
  images absorbed from the pending dependabot PRs.
- **SQLite pool of 2 connections** with per-connection pragmas in the DSN:
  history scans no longer stall the detection loop's synchronous inserts.
- **install.ps1**: sha256 verification is fail-closed (an unreachable
  checksum source aborts instead of downloading blind), `-WebhookUrl` /
  `-WebhookToken` get the same strict charset whitelist as `-IngestToken`,
  and the banner is new (figlet + colors, still pure ASCII).
- **Windows one-command install** documented in the README and the website:
  `irm .../install.ps1 | iex`.

### Fixed

- **`sf-sensor` (Sysmon) auth**: the real sensor now sends the `AUTH <token>`
  handshake and exits loudly on rejection instead of silently looping forever
  — the "connected but zero events" failure mode.
- **Reconnection continuity for `sf-sensor`**: a record-id bookmark replays
  events emitted during a cut (armed watcher + backlog drain + monotonic
  dedupe), persisted every 16 events.
- **Prompt-injection containment in the AI analyst**: telemetry is fenced in
  delimiters, truncated (4 KiB events / 1 KiB rule conditions), declared
  untrusted in the system prompt, and the operator question is labeled as
  human-origin.
- CSP + security headers on both Next.js apps; the engine proxy no longer
  follows redirects (`redirect: 'manual'`).
- Alert manager `prepare` field race (captured under the mutex), `log.Fatalf`
  removed from `internal/siem` constructors (errors returned to the caller),
  lifecycle tmp file collisions (unique temp + rename), devsensor UUID
  entropy failure (fail loud), pidfile mode 0600, webhook dispatcher no
  longer follows cross-host redirects.
- Rule `powershell-encoded` no longer false-positives on `-Encoding` (regex
  with word boundary, case-insensitive); PsExec header comment corrected to
  T1021.002; thresholds doc says 17 operators; ARCHITECTURE.md synced to
  v0.11 / 17-36-86 guard numbers.
- Docker image: writable `WORKDIR`, `HEALTHCHECK` against `/api/health`, and
  tokens documented through `SF_API_TOKEN` / `SF_INGEST_TOKEN` env.

### Removed

- **Repository slimmed by ~19 MB**: the agent round records (`docs/agentes/`,
  249 files), eleven historical architecture PDFs (v0.1–v0.10, kept in
  GitHub Releases), the process reports and gap-analysis documents, the
  skills lock manifest, and ~700 lines of dead toast/notification code
  duplicated across both Next.js apps.

### Added — the detection & forensics round (v0.2.0, same release)

- **Forensic evidence layer** (`internal/forensic`): a per-host flight
  recorder plus evidence bundles frozen at detection time — every
  `high`/`critical` alert writes an atomic JSON bundle (the alert, the
  host's 5-minute event timeline, a counted summary) under
  `<forensics>/`, disk-capped at 256 bundles with oldest-first
  eviction. Served back via `GET /api/alerts/{id}/forensics` (distinct
  200/400/401/404/500/501 states) and rendered in the console's alert
  detail as an expandable "Línea de tiempo forense" panel. `-forensic`
  / `-forensic-dir` flags; off is off.
- **Parent-process tracking** (`internal/enrich`): the enricher keeps a
  bounded pid->identity map per host (LRU hosts, ring per host, TTL
  sweep, terminate-evicts) and annotates `parent_name` /
  `parent_image`, enabling EDR-style parent/child anomaly rules.
- **Attacker-tooling pack** (`rules/windows/hacktools.yaml`, 10 rules):
  Mimikatz family (incl. Invoke-Mimikatz markers), LaZagne,
  Pwdump/QuarksPwDump, Rubeus (kerberoast/asktgt), SharpHound,
  AdFind-with-AD-filters, CrackMapExec/NetExec/Impacket/Evil-WinRM,
  Meterpreter stagers, silent AnyDesk installs, and classic
  net/nltest domain recon.
- **LOLBAS pack** (`rules/windows/lolbas.yaml`, 8 rules): mshta remote
  or inline script, rundll32 `javascript:`, InstallUtil bypass flags,
  forfiles as an interpreter launcher, **Office editors spawning
  interpreters** (the macro-phishing signature, via parent tracking),
  script interpreters running from user staging paths, PowerShell
  download cradles, and **browsers spawning interpreters** (drive-by).
- **Anti-forensics pack** (`rules/windows/anti-forensics.yaml`, 8
  rules): PowerShell Clear-EventLog, wmic shadowcopy deletion, VSS
  storage shrinking (Resize-ShadowStorage/MaxSpace with an MB budget —
  UNBOUNDED stays out on purpose: it is the benign direction),
  bcdedit recovery sabotage, fsutil USN journal deletion, ntdsutil IFM
  domain-database dumps, timestamp forgery, and targeted deletion of
  Windows forensic artifacts. These are also the highest-value incident
  markers for the forensic timeline.
- 49 rules loaded total (23 seeded + 26 new), each with positive
  and negative tests pinned in `rules_packs_test.go` (benign twins must
  stay silent: `-Encoding UTF8`, `bcdedit /enum`, `fsutil usn
  queryjournal`, `net use`, UNBOUNDED resize...).

### Added & Fixed — the interface wave (PR #4 + PR #6, first shipped in v0.2.0)

#### Added — investigation shortcuts

- Dashboard shortcuts open critical alerts that remain open, or new,
  acknowledged and closed live alerts, directly from the operation summary.
- Interactive CLI searches accept terms across multiple fields and include
  alert IDs, event IDs and event types, with case-insensitive matching.
- Browser coverage of fresh triage lenses and history restoration; DOM
  checks of dashboard actions and offline disabled states.

#### Fixed — investigation context

- Dashboard triage shortcuts clear stale alert search, severity, history
  and selected-alert lenses while retaining feed, rule and audit context.
- Whitespace-only terminal searches no longer hide all rows; all query
  terms must match, and the severity filter remains an intersection.

#### Added — command palette and browser regressions
#### Added — command palette and browser regressions

- Searchable console commands on desktop and mobile; Ctrl+K / Meta+K,
  arrow selection, keyboard help and shared engine refresh.
- Chromium regression checks of the production console with isolated
  REST/SSE fixtures, keyboard/focus coverage and desktop/mobile captures.

#### Fixed — keyboard and modal focus

- Native modal dialogs keep background controls inert, restore focus,
  support Escape/backdrop close and release page scroll on cleanup.
- Navigation ignores consumed events, repeats, composition, editable
  ancestors and composite controls; changing focus clears the g prefix.
- Choosing the current view no longer creates duplicate history entries.
- The animated view title keeps identical server/client markup; reduced
  motion is applied in CSS without a React hydration error.

#### Added — historical alert investigations

- Live/history switch in the alert queue, lifecycle filters and shareable
  source/state lenses; 25-row pages with previous, next and refresh.
- Read-only `GET /api/alerts/search` with SQLite/memory source metadata,
  pinned insertion-sequence cursors, bounded lifecycle scans and cancellation.
- Historical triage updates through both SSE and successful POST responses;
  superseded queries are canceled and older engines show a capability error.

#### Added — alert handoff

- Alert ids join the free-text search surface on both backends (ring and
  store haystack mirrors): pasting an id from a handoff link finds its
  record whether it lives in the live ring, the memory page or SQLite.
- `?view=alertas&alert=<id>` pins the queue detail panel to a row, like
  `?regla=` does for rules. If the alert already rotated out of the shown
  window, the queue says so and offers the history search instead of
  rendering a ghost panel.

#### Fixed — alert investigation state

- Informational severity no longer renders as low or disappears from filters/KPIs.
- The alert list shows offline state instead of an endless loading skeleton.
- Legacy alert selection uses timestamp, event and rule identity consistently.
- Delayed lifecycle frames cannot undo newer close/reopen decisions.
- Export tooltips state the default limits and their independence from view filters.

#### Added

- Interactive alert and rule workspaces with search, severity filters,
  stable historical selection, details, pause and contextual help.
- Dashboard operation summary with pending critical triage, delivery
  issues, detector saturation, refresh and live-channel status.
- Regression coverage for terminal display, request boundaries, rolling
  activity, alert replay and operation summaries; Spanish start guide.

#### Fixed

- Console deep links and browser back/forward restore the requested view.
- Activity ages out during sensor inactivity; an empty sample peaks at zero.
- Offline KPIs no longer display fabricated zeroes; reconnect snapshots
  merge concurrent frames and SSE replay preserves triage decisions.
- Rules refresh with the poller; real 404s clear optional response state.
- Terminal control characters are neutralized only in human output;
  webhook banners redact credentials and structured evidence is preserved.
- IPv6 loopback proxy hosts work; invalid authorities fail closed and
  triage bodies are bounded before forwarding.
- Routed CLI commands reject ignored arguments and respect output writers.
- Sensor Makefile targets resolve their Cargo manifest from the repo root.

#### Added

**Sensors and telemetry**

- The Rust ETW sensor can encrypt the engine connection: `--tls-ca <ca.pem>`
  (or `SF_INGEST_CA`) upgrades every (re)connection to TLS with the engine's
  certificate verified against the given CA bundle — pinned CA only, no
  skip-verification mode. TLS sits below the AUTH handshake, so the wire
  protocol is unchanged; the handshake phase is bounded by the same 10 s
  deadline as AUTH. Completes transit encryption end to end with the engine's
  `-ingest-cert`/`-ingest-key` listener.

## [v0.1.0] - 2026-09-30

First tagged release of the framework as it exists in the tree today. Every
capability listed below is implemented and verified (CI: Go fmt/build/vet/test
with `-race`, console tests + typecheck + build, sensor `cargo check --locked`
on two targets, OpenAPI drift guard, and a behavioral Windows smoke of the
active-response handle path with real process kills).

### Added

**Sensors and telemetry**

- Windows-first ETW sensor in Rust (Sysmon-class telemetry: process create /
  terminate, process access, file write, network connect, image load, registry
  set) plus `sf-devsensor`, a deterministic simulated-TTP scenario generator so
  the full pipeline can be exercised on any platform without ETW.

**Detection engine (Go)**

- NDJSON-over-TCP ingest with 1 MiB per-line cap, identity-field truncation
  (host/user/id/network destination), field-separator stripping at the
  boundary, and shared-token authentication with constant-time comparison and
  a zero-downtime rotation window (`-token-previous`).
- Enrichment pipeline (user domain split, image origin system/userland,
  engine uptime) that never mutates raw evidence fields.
- YAML detection rules with hot reload, Sigma rule import (`engine sigma`,
  strict mode optional), and kill-chain sequence correlation with a tracked
  state cap.
- Risk scoring per host with decay, beaconing detector over `network.connect`
  (A3) with per-key state caps, and volumetric thresholds (A2: brute force,
  mass deletion, sprays) with per-key quotas.
- Alert lifecycle (acknowledged/closed + notes) persisted across restarts,
  and operator suppressions (rule/host pairs with expiry) hot-reloaded from
  YAML.
- Active response `kill_process` under layered authorization (R1-R8): bearer
  token mandatory even on loopback, operators allowlist, protected process
  defaults, host-pinning, PID/name match, per-PID cooldown, idempotency keys,
  synchronous result, and an append-only JSONL forensic audit (one line per
  attempt, denials included, fsync per line, 64 MiB rotation ceiling,
  `resolved_name` recorded).
- SQLite persistence (opt-in) for events and alerts beyond the in-memory
  rings, with retention sweeps.

**Interfaces**

- Local HTTP API (read-only by default) with bearer-token auth, RFC 7235
  challenges, SSE streams, bulk exports, Prometheus `/metrics`, and an
  OpenAPI specification with a CI drift guard (spec <-> code).
- SIEM delivery: Elasticsearch bulk indexing (daily indices, deterministic
  per-alert `_id` so retries never duplicate) and Splunk HEC, both with
  optional API-key/token headers; plus generic webhook (optional Bearer
  token) and external notifications (Slack, Telegram, email).
- Web console (Next.js) with real-time triage, rule/sequence/suppression
  management views, read-only active-response view, and the analyst AI view;
  fed by `sf-console-service`, the realtime telemetry hub.
- Dockerfile and installer scripts (PowerShell) for engine/sensor
  deployment, including firewall opt-in.

**Engineering**

- Continuous integration covering all three build surfaces (engine, console,
  sensor), the OpenAPI guard, a `-race` engine run, and a behavioral
  Windows smoke that executes real kills against its own disposable
  processes with a bounded single retry.
- Local verification battery: `make ci`, per-surface smokes
  (`scripts/dev-tests/`), and the agent verification guide
  (`docs/agentes/GUIA-VERIFICACION.md`).

[Unreleased]: https://github.com/Ruby570bocadito/security-framework/compare/v0.1.0...HEAD
[v0.1.0]: https://github.com/Ruby570bocadito/security-framework/releases/tag/v0.1.0
