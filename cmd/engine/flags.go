package main

import (
	"flag"
	"log"
	"os"
	"time"
)

// options carries every runtime knob of the engine. It is shared by
// the legacy single-dash path and the "run" subcommand so both accept
// identical flags with identical defaults.
type options struct {
	addr             string
	apiAddr          string
	scenariosDir     string
	rulesDir         string
	adConfig         string
	domainAuth       string
	hostGroupsFile   string
	seqDir           string
	beaconsFile      string
	thresholdsFile   string
	intelDir         string
	yaraDir          string
	baselineLearn    time.Duration
	verbose          bool
	reloadEvery      time.Duration
	webhookURL       string
	webhookToken     string
	notifyPath       string
	elasticURL       string
	elasticIndex     string
	elasticAPIKey    string
	splunkURL        string
	splunkToken      string
	apiToken         string
	apiCert          string
	apiKey           string
	token            string
	prevToken        string
	ingestIdentities string
	enrollFile       string
	ingestCert       string
	ingestKey        string
	suppressionsFile string
	knownFile        string
	lifecycleFile    string
	incidentsFile    string
	slaFile          string
	reportSchedule   string
	reportDir        string
	storePath        string
	storeRetention   time.Duration
	forensic         bool
	forensicDir      string
	forensicRetain   int
	pidFile          string
	pprofDir         string
	apiWrite         bool
	apiDBQuery       bool
	allowKill        bool
	// allowUnauthenticated lets a listener open beyond loopback
	// without authentication (refused at startup otherwise)
	allowUnauthenticated bool
	respondOperators     string
	respondProtected     string
	respondAudit         string
}

// newRunFlagSet builds the flag set for the engine runtime. Every
// runtime flag keeps its name, default and usage string verbatim from
// the pre-CLI binary (the usage strings are part of the classic
// output); -i and --interactive are the only CLI additions and both
// point to the same bool. errMode is ExitOnError for the legacy path
// (so error/exit semantics stay byte-for-byte) and ContinueOnError for
// the run subcommand (which translates errors into its own help).
func newRunFlagSet(name string, o *options, interactive *bool, errMode flag.ErrorHandling) *flag.FlagSet {
	fs := flag.NewFlagSet(name, errMode)
	// Loopback defaults: the bundled sensors (collector, sf-sensor, the
	// Rust collector) all dial 127.0.0.1, so exposing the ingest and
	// the read-only API on every interface would hand the whole LAN
	// an unauthenticated event feed and a copy of the alert data.
	// Remote-sensor deployments must opt in explicitly and bring
	// authentication: the engine refuses to start a listener beyond
	// loopback without it (checkBindAuth), e.g.
	//   sf-engine -addr 0.0.0.0:7777 -ingest-identities <file>
	// combined with the installer's -Firewall switch.
	fs.StringVar(&o.addr, "addr", "127.0.0.1:7777", "TCP listen address for sensor streams (use 0.0.0.0:7777 to accept remote sensors)")
	fs.StringVar(&o.apiAddr, "api", "127.0.0.1:7778", "local HTTP API for the console (stats/events/alerts/stream); 0 disables")
	fs.BoolVar(&o.allowUnauthenticated, "allow-unauthenticated", false,
		"start even when the ingest or the API listens beyond loopback without authentication (no -token/-ingest-identities/-enroll for the ingest, no -api-token for the API); without it the engine refuses to start. Only for an isolated network")
	fs.StringVar(&o.scenariosDir, "scenarios", "",
		"directory with the detection-validation scenarios (SIM-4: arms GET/POST /api/scenarios* to replay the inert library against the live rules and keep the run history); empty disables")
	fs.StringVar(&o.adConfig, "ad", "",
		"YAML config for the read-only Active Directory connector (AD-1: LDAPS or explicit StartTLS with a configured CA, a least-privilege service account, RFC 2696 paging and an object cap; the password lives in its own file; requires -store); empty disables")
	fs.StringVar(&o.domainAuth, "domain-auth", "",
		"YAML config for domain account sign-in (AD-7: POST /api/auth/domain verifies the user's own LDAPS bind and maps AD groups to console roles admin/analyst/viewer; local console accounts keep working; the password is never logged; empty disables)")
	fs.StringVar(&o.hostGroupsFile, "host-groups", "",
		"YAML file of host groups (F2: host-name patterns, AD OUs, ingest identities; GET /api/groups, and PUT /api/settings/groups with -api-write); a missing file is an empty list the console can fill, a malformed one stops the engine; empty disables")
	fs.StringVar(&o.rulesDir, "rules", "./rules", "directory with YAML rules")
	fs.StringVar(&o.seqDir, "sequences", "./sequences", "directory with YAML kill-chain sequences (correlator)")
	fs.StringVar(&o.intelDir, "intel", "./intel",
		"directory of offline threat-intelligence lists (*.txt/*.list: IPs, CIDRs, domains, URLs, file hashes), re-read when it changes; empty disables")
	fs.StringVar(&o.yaraDir, "yara-rules", "./yara-rules",
		"directory of YARA rule files (*.yar/*.yara) served as the distribution pack and verified via the sensors' heartbeat sha (contract S-2<->M-3); empty disables")
	fs.DurationVar(&o.baselineLearn, "baseline-learn", envDuration("SF_BASELINE_LEARN", 24*time.Hour),
		"per-host learning period before never-seen processes raise a low alert (0 disables; falls back to SF_BASELINE_LEARN)")
	fs.StringVar(&o.beaconsFile, "beacons", "./beacons.yaml", "YAML file with beacon detector profiles (C2 call-home detection over network.connect); empty disables")
	fs.StringVar(&o.thresholdsFile, "thresholds", "./thresholds.yaml", "YAML file with volumetric threshold definitions (A2: brute force, mass deletion, sprays); empty disables")
	fs.BoolVar(&o.verbose, "v", false, "print every event received")
	fs.DurationVar(&o.reloadEvery, "reload-every", 15*time.Second,
		"hot-reload interval for the rules directory (0 disables)")
	fs.StringVar(&o.webhookURL, "webhook", "",
		"POST every alert as JSON to this URL (SIEM/SOAR connector; falls back to SF_WEBHOOK_URL); empty disables")
	fs.StringVar(&o.webhookToken, "webhook-token", "",
		"Bearer token sent on every webhook delivery as 'Authorization: Bearer' (falls back to SF_WEBHOOK_TOKEN); empty disables the header")
	fs.StringVar(&o.notifyPath, "notify", "",
		"YAML config with external notification channels (slack, telegram, email, ntfy); an existing file loads fail-loud at startup, a missing one starts with no channels; the console edits it live (Ajustes -> Avisos externos, needs -api-write); empty disables")
	fs.StringVar(&o.elasticURL, "elastic", "",
		"Elasticsearch base URL for SIEM indexing (e.g. http://127.0.0.1:9200); alerts are bulk-indexed into <index>-YYYY.MM.DD with a deterministic _id per alert, so retries never duplicate; empty disables")
	fs.StringVar(&o.elasticIndex, "elastic-index", "sf-alerts",
		"index name prefix used with -elastic (daily suffix YYYY.MM.DD in UTC is appended)")
	fs.StringVar(&o.elasticAPIKey, "elastic-api-key", "",
		"Elasticsearch API key sent as 'Authorization: ApiKey' on every bulk request (falls back to SF_ELASTIC_API_KEY); empty disables the header")
	fs.StringVar(&o.splunkURL, "splunk", "",
		"Splunk HEC collector base URL (e.g. https://splunk.example:8088); alerts are POSTed to /services/collector/event; empty disables")
	fs.StringVar(&o.splunkToken, "splunk-token", "",
		"Splunk HEC ingestion token sent as 'Authorization: Splunk' on every event (falls back to SF_SPLUNK_TOKEN); empty disables the header")
	fs.StringVar(&o.apiToken, "api-token", "",
		"bearer token the local API requires on /api/* (falls back to SF_API_TOKEN); /api/health stays open; empty disables")
	fs.StringVar(&o.apiCert, "api-cert", "",
		"TLS certificate (PEM) for the HTTP API listener; requires -api-key; hot-rotated on file mtime change; empty keeps plain HTTP")
	fs.StringVar(&o.apiKey, "api-key", "",
		"TLS private key (PEM) for the HTTP API listener; requires -api-cert; empty keeps plain HTTP")
	fs.BoolVar(&o.apiWrite, "api-write", false,
		"arm POST/DELETE /api/suppressions (writes land on the -suppressions file; refused at startup when the API has no token beyond loopback; falls back to SF_API_WRITE=1)")
	fs.BoolVar(&o.apiDBQuery, "api-db-query", false,
		"arm POST /api/db/query: read-only SQL over the -store SQLite database (one SELECT statement, max 5000 rows and 30 s per query, every attempt audited in the store; requires -store; refused at startup when the API has no token beyond loopback; falls back to SF_API_DB_QUERY=1)")
	fs.BoolVar(&o.allowKill, "allow-kill", false,
		"arm POST /api/respond/kill (active response, kill_process, SIGKILL fixed); REQUIRES -api-token/SF_API_TOKEN even on loopback; requires -respond-audit to open, or the surface stays disabled; the process-name check protects against killing the wrong PID, not against malware disguising its identity - the kill decision belongs to a human operator (falls back to SF_ALLOW_KILL=1)")
	fs.StringVar(&o.respondOperators, "respond-operators", "./respond-operators.yaml",
		"YAML allowlist ({version: 1, names: [ana, beto]}, or {version: 2, operators: [{name, token_sha256}]} with per-operator credentials sent as X-SF-Operator-Token) of operators allowed to run active response actions; missing file = empty allowlist = every action denied; malformed file = fatal; hot-reloaded on the -reload-every ticker")
	fs.StringVar(&o.respondProtected, "respond-protected", "",
		"optional YAML ({version: 1, names: [...]}) with extra protected process names, merged with the platform defaults (Windows: csrss/smss/wininit/winlogon/services/lsass under System32, the product's own binaries next to the engine and every process the OS marks critical; a same-named binary elsewhere is NOT protected); missing file = defaults only; malformed file = fatal; hot-reloaded")
	fs.StringVar(&o.respondAudit, "respond-audit", "./respond-audit.jsonl",
		"append-only JSONL audit file, one line per attempt (denials included), fsync per line, 64 MiB ceiling (beyond it every action denies with audit_unavailable until the file is rotated)")
	fs.StringVar(&o.token, "token", "",
		"shared token sensors must send as 'AUTH <token>' on connect (falls back to SF_INGEST_TOKEN); empty disables auth")
	fs.StringVar(&o.prevToken, "token-previous", "",
		"previous ingest token, still accepted during a rotation window (falls back to SF_INGEST_TOKEN_PREVIOUS); requires -token")
	fs.StringVar(&o.ingestIdentities, "ingest-identities", "",
		"YAML file of per-sensor ingest identities (own token as sha256 + bound hosts; see 'engine ingest-identity'); events for hosts outside a sensor's binding are refused; hot-reloaded; falls back to SF_INGEST_IDENTITIES; empty disables")
	fs.StringVar(&o.enrollFile, "enroll", "",
		"JSON state file of sensor enrollment: sensors join with a token from the console ('ENROLL <token> <host>'), wait for approval and then connect with a credential of their own; only accepted over TLS or from loopback; every connection must then authenticate; falls back to SF_ENROLL; empty disables")
	fs.StringVar(&o.ingestCert, "ingest-cert", "",
		"TLS certificate (PEM) for the ingest listener; requires -ingest-key; empty keeps plain TCP")
	fs.StringVar(&o.ingestKey, "ingest-key", "",
		"TLS private key (PEM) for the ingest listener; requires -ingest-cert; empty keeps plain TCP")
	fs.StringVar(&o.suppressionsFile, "suppressions", "./suppressions.yaml",
		"operator allowlist YAML silencing rule/host pairs (expires supported); empty disables")
	fs.StringVar(&o.knownFile, "known-software", "./known-software.yaml",
		"known-software YAML (§2.2): events matching an entry carry enrichment.known_software, the baseline stops reporting them as novelties and the noise report stops counting them as noise; hot-reloaded; empty disables")
	fs.StringVar(&o.lifecycleFile, "lifecycle", "./alert-lifecycle.json",
		"JSON file persisting alert triage status (acknowledged/closed + notes); empty keeps statuses in memory only")
	fs.StringVar(&o.incidentsFile, "incidents", "./incidents.json",
		"JSON file persisting incidents (cases grouping alerts, with status, owner and timeline); empty keeps them in memory only")
	fs.StringVar(&o.reportSchedule, "report-schedule", "off",
		"write the executive report on a schedule (REP-2): off, daily@HH:MM or weekly@DAY@HH:MM (24-hour local time, DAY mon..sun); each run covers the last day or week, lands in -report-dir as Markdown and JSON, is audited in <dir>/reports-audit.jsonl and, with -notify channels, is announced with the console link; runs missed while the engine is down are not made up")
	fs.StringVar(&o.reportDir, "report-dir", defaultReportDir,
		"directory of the scheduled reports and their audit log (created 0700 on the first run; the default falls back to <engine dir>/../data/reports when only that one exists); GET /api/reports/scheduled lists what the scheduler wrote there")
	fs.StringVar(&o.slaFile, "sla", "",
		"YAML file with the triage service levels per severity (time to first response and to close, measured from detection); empty keeps the defaults critical 15m/4h, high 1h/24h, medium 4h/72h, low 24h/168h, info not measured; a malformed or missing file stops the engine")
	fs.StringVar(&o.storePath, "store", "",
		"SQLite file persisting events and alerts beyond the in-memory rings (e.g. ./sf-store.db); empty disables")
	fs.DurationVar(&o.storeRetention, "store-retention", 72*time.Hour,
		"delete stored events/alerts older than this on a 5-minute ticker (0 keeps everything)")
	fs.BoolVar(&o.forensic, "forensic", true,
		"freeze an evidence bundle (alert + 5m host timeline) for every high/critical alert; -forensic=false disables")
	fs.StringVar(&o.forensicDir, "forensic-dir", "",
		"directory for forensic evidence bundles (default: ./forensics of the working directory, or <engine dir>/../forensics when only that one exists; the Windows launchers run from the install root)")
	fs.IntVar(&o.forensicRetain, "forensic-retention", 256,
		"how many forensic evidence bundles -forensic-dir keeps, oldest evicted first; disk grows with this number (>= 1; default 256)")
	fs.StringVar(&o.pidFile, "pidfile", "",
		"write the process PID here at startup and remove it on shutdown (lets sf-console -Stop stop an engine it did not start)")
	fs.StringVar(&o.pprofDir, "pprof-dir", "",
		"write CPU, heap and goroutine profiles of the run into this directory (off when empty; the nightly bench passes it to profile the hot path, POL-3)")
	// CLI additions: single panel over the running engine.
	fs.BoolVar(interactive, "i", false, "interactive panel (TUI) on top of the running engine; needs a TTY")
	fs.BoolVar(interactive, "interactive", false, "alias of -i")
	return fs
}

// envDuration reads a duration from the environment, or def when unset
// or unparseable (with a warning: a typo must not pass silently).
func envDuration(key string, def time.Duration) time.Duration {
	if v := os.Getenv(key); v != "" {
		if d, err := time.ParseDuration(v); err == nil && d >= 0 {
			return d
		}
		log.Printf("[ENGINE] %s=%q is not a valid duration (examples: 30m, 24h, 0); using %s", key, v, def)
	}
	return def
}
