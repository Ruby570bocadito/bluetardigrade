// Package forensic is the engine's flight recorder and evidence
// capture layer. Two cooperating halves:
//
//   - a per-host ring of the most recent raw events (the flight
//     recorder), maintained continuously by the event loop;
//   - evidence bundles written when a high-signal alert fires: the
//     alert itself plus the host's event timeline that preceded it,
//     frozen to disk at the moment of detection.
//
// The design goal is answerability: when an operator (or the AI
// analyst) asks "what was happening on this host when it alerted",
// the answer must not depend on SQLite being enabled, on the ring
// not having rotated, or on the alert still being live. Bundles are
// written atomically, bounded on disk (LRU eviction), and readable
// back through the API for the lifetime of the retention window.
//
// Every bound in this file is a deliberate worst-case cap: memory is
// bounded by maxHosts x maxEventsPerHost events and, because one event
// can be as large as an ingest line, by maxHosts x maxBytesPerHost;
// disk by the bundle
// retention cap (the -forensic-retention flag, default
// defaultBundleFiles) x the serialized size of timelineCap events.
// There is no unbounded mode on purpose: an evidence directory that
// grows without limit fills the disk of the very host under
// investigation.
package forensic

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

// Recorder is the flight recorder plus bundle writer. The zero value
// is not usable: construct with New.
type Recorder struct {
	mu    sync.Mutex
	dir   string // bundle output directory; "" disables disk writes
	hosts map[string]*hostRing
	order []string // LRU order of hosts, order[0] = coldest

	// bundleCap is the bundle-directory retention cap: once this
	// many .json files live in dir, the oldest is unlinked after
	// each write (the -forensic-retention flag). Constructed with
	// New or NewWithRetention; never mutated afterwards, so readers
	// need no lock.
	bundleCap int

	// Expiración de bundles (noteBundle corre fuera de mu, tras la
	// escritura del bundle). Un FIFO en memoria con el orden de
	// escritura de este proceso hace cumplir la cota del directorio
	// con un solo unlink por alerta en régimen estacionario; el
	// disco solo se escanea una vez por vida del recorder para
	// sembrarlo (el primer purge tras un arranque sobre un
	// directorio con bundles de ejecuciones anteriores). Antes,
	// cada escritura en la cota pagaba un ReadDir completo, un
	// stat por fichero y una ordenación — el hotspot que el primer
	// perfil real del nightly señaló (≈29 % de la CPU del camino
	// de alertas).
	evMu    sync.Mutex
	written []string // FIFO: written[0] es el bundle más antiguo vivo
	seeded  bool     // el FIFO ya refleja el estado real del directorio
}

// hostRing is one host's recent events, oldest first, with the size
// each one was charged at admission (an event may gain enrichment
// later; the charge must come back exactly on eviction).
type hostRing struct {
	events []*model.Event
	sizes  []int
	bytes  int
}

// Bounds and constants. See the package comment: each one caps a
// specific worst case, and the numbers trade evidence depth against
// footprint on a long-lived engine.
const (
	maxHosts         = 64
	maxEventsPerHost = 256

	// maxBytesPerHost bounds one host's ring by size as well as by
	// count: an ingest line can reach 1 MiB, so 256 events alone allow
	// 256 MiB per host and ~16 GiB across maxHosts on a hostile feed.
	// Ordinary events are around a kilobyte, far under this; only
	// oversized ones shorten the ring (the newest event always stays).
	maxBytesPerHost = 4 << 20

	// CaptureWindow is how far back the timeline of a bundle reaches
	// from the alert timestamp.
	CaptureWindow = 5 * time.Minute

	// timelineCap bounds the events serialized into one bundle: a
	// saturated host under attack produces more than this inside the
	// window, and the tail (closest to the alert) is the part an
	// investigator reads first.
	timelineCap = 200

	// defaultBundleFiles is the default bundle-directory cap, the
	// value -forensic-retention starts from: oldest files are
	// evicted after a write crosses the configured cap. It trades
	// disk for evidence depth; the engine validates the operator's
	// number (>= 1) so a typo cannot turn retention off silently.
	defaultBundleFiles = 256

	// alertIDLen is the addressability contract of NewID (16 hex).
	alertIDLen = 16
)

// Bundle is the on-disk and on-the-wire evidence document.
//
// It holds instants from two clocks and says which is which, so a
// reader never has to compare them: CapturedAt is the engine's clock
// when the bundle was frozen, TriggerTime the host's clock when the
// triggering event happened (the instant the window is measured back
// from), and the Timeline is ordered by the host's own event times.
type Bundle struct {
	Alert      alert.Alert `json:"alert"`
	CapturedAt string      `json:"captured_at"`
	// TriggerTime is the original time of the triggering event as the
	// host reported it (RFC 3339 with nanoseconds, UTC). Empty when the
	// alert has no triggering event or its time is unknown; the window
	// then reaches back from the alert instead.
	TriggerTime string         `json:"trigger_time,omitempty"`
	Host        string         `json:"host"`
	Window      string         `json:"window"`
	Timeline    []*model.Event `json:"timeline"`
	Summary     Summary        `json:"summary"`
}

// Summary is the counted shape of the timeline: what an operator
// scans before reading a single event.
type Summary struct {
	Events          int      `json:"events"`
	ProcessCreates  int      `json:"process_creates"`
	NetworkConnects int      `json:"network_connects"`
	FileWrites      int      `json:"file_writes"`
	RegistrySets    int      `json:"registry_sets"`
	ProcessAccesses int      `json:"process_accesses"`
	Other           int      `json:"other"`
	DistinctUsers   int      `json:"distinct_users"`
	DistinctImages  []string `json:"distinct_images"`
}

// ErrDisabled is returned by Load when the recorder has no directory
// configured. The API surfaces it as a distinct "feature off" state
// instead of a misleading 404.
var ErrDisabled = errors.New("forensic capture disabled: start the engine without -forensic=false and see -forensic-dir")

// ErrNotFound is returned by Load when no bundle exists for the id.
var ErrNotFound = errors.New("no forensic bundle for this alert id (severity below capture threshold, evicted by retention, or engine restarted before capture)")

// New returns a Recorder writing bundles under dir, keeping the
// default bundle retention (defaultBundleFiles). An empty dir keeps
// the flight recorder in memory only (Load answers ErrDisabled).
func New(dir string) *Recorder {
	return NewWithRetention(dir, defaultBundleFiles)
}

// NewWithRetention is New with an explicit bundle-directory cap: the
// operator trades disk for a deeper evidence window. A retention
// below 1 falls back to the default instead of disabling eviction —
// the engine rejects such a value loudly at startup; the library
// tolerates it so a caller bug can never become unbounded disk.
func NewWithRetention(dir string, retention int) *Recorder {
	if retention < 1 {
		retention = defaultBundleFiles
	}
	return &Recorder{dir: dir, bundleCap: retention, hosts: make(map[string]*hostRing)}
}

// Dir reports the bundle directory ("" when disk capture is off).
func (r *Recorder) Dir() string { return r.dir }

// ObserveEvent feeds the flight recorder. It runs on the hot ingest
// path: no allocation beyond the slice append, no I/O, no clock read.
func (r *Recorder) ObserveEvent(ev *model.Event) {
	if ev == nil || ev.Host == "" {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	ring := r.hosts[ev.Host]
	if ring == nil {
		ring = &hostRing{}
		r.hosts[ev.Host] = ring
	}
	size := approxSize(ev)
	ring.events = append(ring.events, ev)
	ring.sizes = append(ring.sizes, size)
	ring.bytes += size
	drop := 0
	for len(ring.events)-drop > 1 &&
		(len(ring.events)-drop > maxEventsPerHost || ring.bytes > maxBytesPerHost) {
		ring.bytes -= ring.sizes[drop]
		drop++
	}
	if drop > 0 {
		// copy down instead of reslicing: a resliced head would keep
		// the dropped events reachable through the backing array
		n := copy(ring.events, ring.events[drop:])
		clear(ring.events[n:])
		ring.events = ring.events[:n]
		ring.sizes = ring.sizes[:copy(ring.sizes, ring.sizes[drop:])]
	}
	r.touchHost(ev.Host)
}

// approxSize estimates the memory one event holds: its variable-length
// text plus a flat allowance for the structs. It only has to be
// proportional (it feeds maxBytesPerHost), not exact.
func approxSize(ev *model.Event) int {
	n := 256 + len(ev.ID) + len(ev.Type) + len(ev.Source) + len(ev.Host) + len(ev.User)
	proc := func(p *model.Process) {
		if p == nil {
			return
		}
		n += len(p.Name) + len(p.CommandLine) + len(p.Image)
		for k, v := range p.Hashes {
			n += len(k) + len(v)
		}
	}
	proc(ev.Process)
	proc(ev.Target)
	if a := ev.Access; a != nil {
		n += len(a.GrantedAccess) + len(a.CallTrace)
	}
	if f := ev.File; f != nil {
		n += len(f.Path) + len(f.Extension)
		for k, v := range f.Hashes {
			n += len(k) + len(v)
		}
	}
	if nw := ev.Network; nw != nil {
		n += len(nw.Protocol) + len(nw.SourceIP) + len(nw.DestinationIP) + len(nw.Domain)
	}
	if g := ev.Registry; g != nil {
		n += len(g.Key) + len(g.ValueName) + len(g.Value) + len(g.Operation)
	}
	for _, t := range ev.Tags {
		n += len(t)
	}
	for k, v := range ev.Attributes {
		n += len(k) + len(v)
	}
	for k, v := range ev.Enrichment {
		n += len(k) + len(v)
	}
	return n
}

// touchHost moves host to the MRU end of the eviction order. Called
// with the lock held.
func (r *Recorder) touchHost(host string) {
	for i, h := range r.order {
		if h == host {
			if i == len(r.order)-1 {
				return
			}
			copy(r.order[i:], r.order[i+1:])
			r.order[len(r.order)-1] = host
			return
		}
	}
	r.order = append(r.order, host)
	if len(r.order) > maxHosts {
		delete(r.hosts, r.order[0])
		r.order = r.order[1:]
	}
}

// captureSeverity reports whether an alert freezes evidence. Every
// high/critical rule hit and every correlation campaign qualifies.
func captureSeverity(sev string) bool {
	switch sev {
	case "critical", "high":
		return true
	}
	return false
}

// Capture freezes the evidence bundle for an alert when its severity
// qualifies. It returns (path, true, nil) when a bundle was written
// and ("", false, nil) when the alert did not qualify or capture is
// off. A write failure is returned as an error — the caller logs it
// loudly, but detection never fails because of it.
func (r *Recorder) Capture(a alert.Alert, now time.Time) (string, bool, error) {
	if r == nil || r.dir == "" || !captureSeverity(a.Severity) {
		return "", false, nil
	}
	if len(a.ID) != alertIDLen || !isHex(a.ID) {
		// Alerts without a well-formed id cannot be addressed back
		// through the API: refuse to write an unreachable bundle.
		return "", false, fmt.Errorf("forensic: alert id %q is not addressable, bundle skipped", a.ID)
	}

	alerted, err := time.Parse(time.RFC3339, a.Timestamp)
	if err != nil {
		alerted = now // malformed timestamps degrade to "now", not to silence
	}

	b := &Bundle{
		Alert:      a,
		CapturedAt: now.UTC().Format(time.RFC3339Nano),
		Host:       a.Host,
		Window:     CaptureWindow.String() + " before the triggering event (before the alert when it has none)",
		Timeline:   make([]*model.Event, 0),
	}

	r.mu.Lock()
	var ring []*model.Event
	if hr := r.hosts[a.Host]; hr != nil {
		ring = hr.events
	}
	// The ring is stamped by the sensor, the alert by the engine. With
	// a skewed endpoint clock or an imported backlog the two disagree
	// by hours and a window measured from the engine's time holds
	// nothing but the trigger. The triggering event carries the
	// sensor's own notion of "when": anchor on it whenever it is known,
	// and write it down so the reader never has to reconcile the two.
	anchor := alerted
	if at, ok := triggerTime(ring, a); ok {
		anchor = at
		b.TriggerTime = at.UTC().Format(time.RFC3339Nano)
	}
	cutoff := anchor.Add(-CaptureWindow)
	for _, ev := range ring {
		if (!ev.Timestamp.Before(cutoff) && !ev.Timestamp.After(anchor)) || ev.ID == a.EventID {
			b.Timeline = append(b.Timeline, ev)
		}
	}
	r.mu.Unlock()

	// The ring is in arrival order, and arrival is not when things
	// happened: a batching sensor, a backlog delivered late or two
	// sources with different delays interleave it, and read in that
	// order an effect can precede its cause. Order by the events' own
	// times; the sort is stable, so events stamped with the same instant
	// keep the order they arrived in. Only a trigger can lack a time
	// here (the window keeps no other): it sorts at the anchor, where
	// the window ends.
	slices.SortStableFunc(b.Timeline, func(x, y *model.Event) int {
		return timelineTime(x, anchor).Compare(timelineTime(y, anchor))
	})

	// Keep the tail: the events closest to the alert are the ones an
	// investigator reads; the head of the window is context.
	if len(b.Timeline) > timelineCap {
		start := len(b.Timeline) - timelineCap
		var trigger *model.Event
		for _, ev := range b.Timeline[:start] {
			if ev.ID == a.EventID {
				trigger = ev
				break
			}
		}
		if trigger != nil {
			// Preserve the trigger when it predates the retained tail.
			b.Timeline = append([]*model.Event{trigger}, b.Timeline[start+1:]...)
		} else {
			b.Timeline = b.Timeline[start:]
		}
	}
	b.Summary = summarize(b.Timeline)

	path := filepath.Join(r.dir, a.ID+".json")
	if err := writeAtomic(path, b); err != nil {
		return "", false, err
	}
	r.noteBundle(path)
	return path, true, nil
}

// triggerTime is the original time of the alert's triggering event: the
// event_time the alert carries, else the time of the newest ring event
// with the trigger's id (the event loop records an event right before
// evaluating it, so a stale duplicate of the id can only be older). ok
// is false when neither knows: no triggering event, or one without a
// time.
func triggerTime(ring []*model.Event, a alert.Alert) (time.Time, bool) {
	if at, err := time.Parse(time.RFC3339Nano, a.EventTime); err == nil {
		return at, true
	}
	if a.EventID == "" {
		return time.Time{}, false
	}
	for i := len(ring) - 1; i >= 0; i-- {
		if ev := ring[i]; ev.ID == a.EventID && !ev.Timestamp.IsZero() {
			return ev.Timestamp, true
		}
	}
	return time.Time{}, false
}

// timelineTime is the instant an event sorts at in a bundle timeline:
// its own time, or anchor when it carries none.
func timelineTime(ev *model.Event, anchor time.Time) time.Time {
	if ev.Timestamp.IsZero() {
		return anchor
	}
	return ev.Timestamp
}

// summarize counts the shape of the timeline in one pass.
func summarize(timeline []*model.Event) Summary {
	s := Summary{Events: len(timeline)}
	users := map[string]struct{}{}
	images := map[string]struct{}{}
	imageList := []string{}
	for _, ev := range timeline {
		switch ev.Type {
		case model.TypeProcessCreate:
			s.ProcessCreates++
		case model.TypeNetworkConnect:
			s.NetworkConnects++
		case model.TypeFileWrite:
			s.FileWrites++
		case model.TypeRegistrySet:
			s.RegistrySets++
		case model.TypeProcessAccess:
			s.ProcessAccesses++
		default:
			s.Other++
		}
		if ev.User != "" {
			users[ev.User] = struct{}{}
		}
		if ev.Process != nil && ev.Process.Image != "" {
			if _, ok := images[ev.Process.Image]; !ok {
				images[ev.Process.Image] = struct{}{}
				imageList = append(imageList, ev.Process.Image)
			}
		}
	}
	s.DistinctUsers = len(users)
	s.DistinctImages = imageList
	return s
}

// writeAtomic serializes the bundle to a temp file in the target
// directory and renames it into place: a reader either sees the
// complete bundle or nothing, never a partial JSON document.
func writeAtomic(path string, b *Bundle) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("forensic: bundle dir: %w", err)
	}
	data, err := json.MarshalIndent(b, "", "  ")
	if err != nil {
		return fmt.Errorf("forensic: bundle encode: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".bundle-*")
	if err != nil {
		return fmt.Errorf("forensic: temp file: %w", err)
	}
	name := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(name)
		return fmt.Errorf("forensic: temp write: %w", err)
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return fmt.Errorf("forensic: temp close: %w", err)
	}
	if err := os.Rename(name, path); err != nil {
		os.Remove(name)
		return fmt.Errorf("forensic: rename into place: %w", err)
	}
	return nil
}

// noteBundle registra el bundle recién escrito y hace cumplir la cota
// del directorio. El orden de expiración es el FIFO de escritura de
// este proceso, que coincide con el orden por mtime para todo lo que
// escribe el motor: los bundles se crean secuencialmente (temp +
// rename) y sus mtimes son monótonos. Con el FIFO, el régimen
// estacionario en la cota cuesta un unlink por alerta en vez de un
// ReadDir más un stat por fichero más la ordenación.
//
// El disco se escanea exactamente una vez (la primera expiración de la
// vida del recorder): esa pasada siembra el FIFO desde el estado real
// del directorio, así los bundles de ejecuciones anteriores y los
// ficheros .json ajenos participan en la expiración igual que antes.
// La diferencia residual frente al escaneo por escritura es pequeña y
// acotada: un fichero ajeno añadido a mitad de vida con mtime más
// viejo no salta la cola hasta el siguiente arranque. A cambio la
// cota sigue cumpliéndose tras cada escritura y el coste por alerta
// pasa a ser O(1).
//
// Sigue siendo best-effort por diseño: un unlink que falla reintenta
// en la siguiente escritura, y un fichero borrado por fuera
// (ErrNotExist) se descuenta de la cola sin drama.
func (r *Recorder) noteBundle(path string) {
	r.evMu.Lock()
	defer r.evMu.Unlock()
	if !r.seeded {
		r.written = r.seedLocked(path)
		r.seeded = true
	}
	// El bundle recién escrito entra siempre: seedLocked lo excluye
	// del escaneo (skip) para no contarlo dos veces.
	r.written = append(r.written, path)
	for len(r.written) > r.bundleCap {
		if err := os.Remove(r.written[0]); err != nil && !errors.Is(err, os.ErrNotExist) {
			break // reintento en la siguiente escritura
		}
		r.written = r.written[1:]
	}
}

// seedLocked siembra el FIFO desde el directorio real: la misma pasada
// ReadDir + stat ordenada por mtime que hacía la expiración antigua,
// con dos diferencias — ordena con sort.Slice en vez de inserción y
// excluye el bundle recién escrito (skip), que el llamante añade al
// FIFO después. Solo se llama una vez por vida del recorder, con
// evMu tomado; devuelve los supervivientes más antiguos primero.
func (r *Recorder) seedLocked(skip string) []string {
	entries, err := os.ReadDir(r.dir)
	if err != nil {
		return nil
	}
	type aged struct {
		path string
		at   time.Time
	}
	files := make([]aged, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		p := filepath.Join(r.dir, e.Name())
		if p == skip {
			continue
		}
		files = append(files, aged{p, info.ModTime()})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].at.Before(files[j].at) })
	if len(files) > r.bundleCap {
		for _, f := range files[:len(files)-r.bundleCap] {
			_ = os.Remove(f.path)
		}
		files = files[len(files)-r.bundleCap:]
	}
	out := make([]string, len(files))
	for i, f := range files {
		out[i] = f.path
	}
	return out
}

// Load reads a bundle back by alert id. The id is validated before it
// touches the filesystem: bundle names are exactly the 16-hex alert
// id, so anything else is a client error, not a missing file.
func (r *Recorder) Load(alertID string) (*Bundle, error) {
	if r == nil || r.dir == "" {
		return nil, ErrDisabled
	}
	if len(alertID) != alertIDLen || !isHex(alertID) {
		return nil, fmt.Errorf("malformed alert id %q: want 16 lowercase hex characters", alertID)
	}
	data, err := os.ReadFile(filepath.Join(r.dir, alertID+".json"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("forensic: bundle read: %w", err)
	}
	var b Bundle
	if err := json.Unmarshal(data, &b); err != nil {
		return nil, fmt.Errorf("forensic: bundle decode (corrupt or foreign file): %w", err)
	}
	return &b, nil
}

// isHex accepts only lowercase hex: bundle filenames are generated by
// the engine from alert.NewID (lowercase hex) and Load must not be a
// path-traversal oracle for mixed-case or dotted ids.
func isHex(s string) bool {
	for _, c := range s {
		switch {
		case c >= '0' && c <= '9':
		case c >= 'a' && c <= 'f':
		default:
			return false
		}
	}
	return true
}

// CountBundles reports how many bundles the directory holds. It
// exists for tests and for the /api/stats gauge.
func (r *Recorder) CountBundles() int {
	if r == nil || r.dir == "" {
		return 0
	}
	entries, err := os.ReadDir(r.dir)
	if err != nil {
		return 0
	}
	n := 0
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			n++
		}
	}
	return n
}

// TrackedEvents reports the flight-recorder size (all hosts). It
// exists for tests and observability.
func (r *Recorder) TrackedEvents() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, ring := range r.hosts {
		n += len(ring.events)
	}
	return n
}
