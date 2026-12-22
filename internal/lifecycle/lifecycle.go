// Package lifecycle tracks the operator triage state of alerts
// (new -> acknowledged -> closed, with an optional note and an
// optional decision). It is the persistence behind
// POST /api/alerts/{id}/status and the status overlay merged into
// GET /api/alerts.
//
// Design notes:
//
//   - The store is the source of truth for STATUS; the alert ring
//     (internal/api, 256 entries) stays the source of truth for the
//     alert CONTENT. Merging happens at read time, so statuses
//     outlive ring eviction.
//   - Persistence is a single JSON file written atomically
//     (temp file + rename) on every mutation. Alert triage is a
//     human-paced, low-frequency operation, so write-through costs
//     nothing and buys crash safety: no shutdown hook can lose a
//     close note.
//   - Without a file path the store is memory-only: statuses survive
//     while the process lives and reset on restart. The engine flag
//     -lifecycle makes that explicit and configurable.
//   - Entries are capped (MaxEntries, FIFO eviction of the oldest).
//     When the SQLite store lands (roadmap phase 2) alerts and
//     lifecycle move into it together; until then the cap keeps the
//     file bounded.
package lifecycle

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Status is the triage state of one alert. "new" is implicit: an
// alert without an entry is new, so no entries are written for it.
type Status string

const (
	// StatusNew is the implicit state of an alert without a triage
	// entry: seen, not yet worked by an operator.
	StatusNew Status = "new"
	// StatusAcknowledged marks an alert an operator has picked up:
	// work in progress, still open.
	StatusAcknowledged Status = "acknowledged"
	// StatusClosed marks an alert an operator has resolved; closed
	// alerts stay in the store for the audit trail but leave the
	// risk score (the KPI models what the engine saw, not what the
	// operator decided).
	StatusClosed Status = "closed"
)

// MaxEntries bounds the store (and the persisted file). Past the cap,
// the OLDEST entries are evicted: triage state of the oldest alerts is
// the least valuable, and an unbounded file on a long-lived engine is
// a slow leak.
const MaxEntries = 10000

// Decision is the operator's verdict on an alert — WHAT the alert was,
// as opposed to Status, which is WHERE the alert sits in the workflow.
// It is the field the triage flow (VIZ-3) and the per-rule
// false-positive rate (/api/noise) have been waiting for: «falso
// positivo» stops being a console label and becomes an explicit,
// auditable engine decision. Empty means "no decision yet": an alert
// may be closed without a verdict, and the three values carry no
// workflow coupling — the operator may record the decision before
// closing, in the same request, or never.
type Decision string

const (
	// DecisionFalsePositive marks an alert as benign: the matched
	// logic fired on activity that is not what the rule exists to
	// catch (the classic false positive of the triage flow).
	DecisionFalsePositive Decision = "false_positive"
	// DecisionAuthorizedActivity marks an alert as real but
	// sanctioned: the activity happened and is approved (a pentest
	// window, a change ticket, an administrator's routine).
	DecisionAuthorizedActivity Decision = "authorized_activity"
	// DecisionConfirmedIncident marks an alert as a real incident.
	DecisionConfirmedIncident Decision = "confirmed_incident"
)

// DecisionValid reports whether d is a decision the API accepts. The
// zero value ("", absent) is valid: not every triage record carries a
// verdict. Anything else that is not one of the three documented
// values is a hard error — a typo like "false-positive" must never
// silently become "no decision".
func DecisionValid(d Decision) bool {
	switch d {
	case "", DecisionFalsePositive, DecisionAuthorizedActivity, DecisionConfirmedIncident:
		return true
	}
	return false
}

// Limits for the free-text fields: enough for a real investigation
// note, small enough that one hostile request cannot fatten the file.
// MaxAssigneeLen matches MaxByLen on purpose: the assignee is the
// same kind of value (a console account name forwarded by the proxy),
// and two limits mean one more thing to explain for no extra safety.
const (
	MaxNoteLen     = 2000
	MaxByLen       = 200
	MaxAssigneeLen = MaxByLen
)

// ErrPersistFailed marks the Set errors that mean "in-memory state
// updated but the file write failed": the API turns them into 500s
// while every other Set error is a client-side 400. Classification
// goes through errors.Is, never through message text — a message-
// matching router would let error wording (present or future) decide
// status codes.
var ErrPersistFailed = errors.New("lifecycle: persisted state NOT saved")

// Valid reports whether s is a status the API accepts. "new" is
// accepted as an explicit REOPEN: it removes any special-casing on
// the client side (reopen == set status new) and keeps the wire
// vocabulary to exactly the three documented states.
func Valid(s Status) bool {
	switch s {
	case StatusNew, StatusAcknowledged, StatusClosed:
		return true
	}
	return false
}

// Entry is one lifecycle record — the COMPLETE current triage state of
// one alert, not a delta: every Set replaces the entry for its alert,
// so omitted optional fields (decision, note, by) clear. At is
// RFC 3339 UTC (Nano precision).
//
// The assignment trio (Assignee, AssignedBy, AssignedAt) is the one
// exception to the replace doctrine, on purpose: assignment is a
// DIFFERENT concern from triage (TEAM-3). Recognizing or closing an
// alert must never silently unassign it — a mixed replace would make
// every triage write echo an assignee it does not know, which is the
// exact accidental-merge the replace semantics exist to prevent. The
// trio changes only through Assign (the /assign endpoints), which
// replaces all three together; assignee "" clears them.
//
// The response pair (FirstResponseAt, ClosedAt) is the store's own
// memory of the triage history, not part of the request, so a later
// Set never clears it by omission: FirstResponseAt is the first time
// the alert left "new" (acknowledged or closed) and never moves again,
// not even across a reopen; ClosedAt is when the alert was closed and
// stays put while it remains closed (a new note on a closed alert is
// not a second close), cleared when the alert is reopened. Without
// them, acknowledging and then closing an alert lost the moment it was
// first answered, and the response times of the SLA rest on exactly
// that moment.
type Entry struct {
	AlertID         string   `json:"alert_id"`
	Status          Status   `json:"status"`
	Decision        Decision `json:"decision,omitempty"`
	Note            string   `json:"note,omitempty"`
	By              string   `json:"by,omitempty"`
	At              string   `json:"at"`
	FirstResponseAt string   `json:"first_response_at,omitempty"`
	ClosedAt        string   `json:"closed_at,omitempty"`
	Assignee        string   `json:"assignee,omitempty"`
	AssignedBy      string   `json:"assigned_by,omitempty"`
	AssignedAt      string   `json:"assigned_at,omitempty"`
}

// deriveResponseTimes fills the response pair of an entry written by
// an engine that did not keep it, from the only facts that file holds:
// the current status and when it was set. An acknowledged or closed
// alert left "new" at the latest at that moment, and a closed one was
// closed then. When the alert had been acknowledged before it was
// closed, the earlier moment is gone: the derived first response is
// the close, which can only overstate a response time, never flatter
// it. Fields already present are kept as they are.
func deriveResponseTimes(e Entry) Entry {
	if e.FirstResponseAt == "" && (e.Status == StatusAcknowledged || e.Status == StatusClosed) {
		e.FirstResponseAt = e.At
	}
	if e.ClosedAt == "" && e.Status == StatusClosed {
		e.ClosedAt = e.At
	}
	return e
}

type fileFormat struct {
	Version int     `json:"version"`
	Entries []Entry `json:"entries"`
}

// Store holds the lifecycle entries. Safe for concurrent use.
type Store struct {
	mu      sync.Mutex
	path    string // empty = memory only
	entries map[string]Entry
	order   []string // alert ids in insertion order (oldest first)
}

// New creates a store, loading the JSON file when path is non-empty
// and the file exists. A malformed file is an ERROR, not a silent
// empty store: the operator closed alerts on purpose, and resurrecting
// them as "new" would quietly undo triage work (same standard as the
// suppressions file: fail loudly, never fail open).
func New(path string) (*Store, error) {
	s := &Store{path: path, entries: map[string]Entry{}}
	if path == "" {
		return s, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return s, nil // first run: nothing to load
		}
		return nil, fmt.Errorf("lifecycle: read %s: %w", path, err)
	}
	var f fileFormat
	if err := json.Unmarshal(data, &f); err != nil {
		return nil, fmt.Errorf("lifecycle: malformed JSON in %s: %w", path, err)
	}
	if f.Version != 1 {
		return nil, fmt.Errorf("lifecycle: %s: unsupported format version %d (want 1)", path, f.Version)
	}
	for _, e := range f.Entries {
		if e.AlertID == "" || !Valid(e.Status) {
			return nil, fmt.Errorf("lifecycle: %s: invalid entry (alert_id=%q status=%q)", path, e.AlertID, e.Status)
		}
		if !DecisionValid(e.Decision) {
			return nil, fmt.Errorf("lifecycle: %s: invalid entry (alert_id=%q decision=%q)", path, e.AlertID, e.Decision)
		}
		if _, dup := s.entries[e.AlertID]; dup {
			continue // first entry wins; a later duplicate never re-slots the order
		}
		s.entries[e.AlertID] = deriveResponseTimes(e)
		s.order = append(s.order, e.AlertID)
	}
	return s, nil
}

// now is the store's clock; a variable so the tests can pin the
// timestamps the response times are measured with.
var now = time.Now

// Persistent reports whether the store writes to a file: a memory-only
// store forgets every triage record on restart, which the reports must
// say when they measure response times across one.
func (s *Store) Persistent() bool { return s.path != "" }

// AtCap reports whether the store holds MaxEntries records: past that
// point every new record evicts the oldest one, so the triage history
// of the oldest alerts may be gone.
func (s *Store) AtCap() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.order) >= MaxEntries
}

// Set records the new triage record of one alert and persists the
// store. The entry REPLACES whatever the alert had before: omitted
// optional fields (decision, note, by) clear — the request is the
// full new state, never a partial patch, so two operators cannot
// accidentally merge their views. The assignment trio and the response
// pair are the documented exceptions: the trio survives untouched, the
// pair follows the transition (see Entry). Validation errors (status,
// decision, field lengths) are returned, not swallowed: the API turns
// them into 400s.
func (s *Store) Set(id string, st Status, decision Decision, note, by string) (Entry, error) {
	if id == "" {
		return Entry{}, errors.New("lifecycle: empty alert id")
	}
	if !Valid(st) {
		return Entry{}, fmt.Errorf("lifecycle: invalid status %q (valid: new, acknowledged, closed)", st)
	}
	if !DecisionValid(decision) {
		return Entry{}, fmt.Errorf("lifecycle: invalid decision %q (valid: false_positive, authorized_activity, confirmed_incident)", decision)
	}
	if len(note) > MaxNoteLen {
		return Entry{}, fmt.Errorf("lifecycle: note longer than %d characters", MaxNoteLen)
	}
	if len(by) > MaxByLen {
		return Entry{}, fmt.Errorf("lifecycle: by longer than %d characters", MaxByLen)
	}
	e := Entry{AlertID: id, Status: st, Decision: decision, Note: note, By: by, At: now().UTC().Format(time.RFC3339Nano)}

	s.mu.Lock()
	defer s.mu.Unlock()
	prev, exists := s.entries[id]
	if exists {
		// Assignment outlives triage writes: carry the trio over (see
		// Entry for why this is replace-safe rather than a patch).
		e.Assignee, e.AssignedBy, e.AssignedAt = prev.Assignee, prev.AssignedBy, prev.AssignedAt
		// The first response never moves, and a closed alert saved
		// again (a new note, a verdict) keeps the moment it was closed.
		e.FirstResponseAt = prev.FirstResponseAt
		if st == StatusClosed && prev.Status == StatusClosed {
			e.ClosedAt = prev.ClosedAt
		}
	} else {
		s.order = append(s.order, id)
	}
	if st != StatusNew && e.FirstResponseAt == "" {
		e.FirstResponseAt = e.At
	}
	if st == StatusClosed && e.ClosedAt == "" {
		e.ClosedAt = e.At
	}
	s.entries[id] = e
	// FIFO eviction BEFORE writing keeps the file at or under the cap
	// even when entries churn.
	for len(s.order) > MaxEntries {
		oldest := s.order[0]
		s.order = s.order[1:]
		delete(s.entries, oldest)
	}
	if err := s.persistLocked(); err != nil {
		// The in-memory state is already updated: serving the new
		// status is still correct while the process lives, but the
		// operator must know it will NOT survive a restart.
		return e, fmt.Errorf("%w: %w", ErrPersistFailed, err)
	}
	return e, nil
}

// Assign sets the assignment trio of one alert and persists the
// store: assignee is who owns the triage now, by is who performed the
// (re)assignment, at is the engine clock. An empty assignee CLEARS the
// assignment (unassign); the triage fields of the entry (status,
// decision, note, by) survive untouched — assigning is not triaging.
// An alert with no entry yet gets one with the implicit status "new",
// so an assignment is visible in List()-based reports without a
// triage write. Validation errors are returned, not swallowed: the
// API turns them into 400s.
func (s *Store) Assign(id, assignee, by string) (Entry, error) {
	if id == "" {
		return Entry{}, errors.New("lifecycle: empty alert id")
	}
	if len(assignee) > MaxAssigneeLen {
		return Entry{}, fmt.Errorf("lifecycle: assignee longer than %d characters", MaxAssigneeLen)
	}
	if len(by) > MaxByLen {
		return Entry{}, fmt.Errorf("lifecycle: by longer than %d characters", MaxByLen)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.assignLocked(id, assignee, by, now().UTC().Format(time.RFC3339Nano))
	s.evictLocked()
	if err := s.persistLocked(); err != nil {
		return e, fmt.Errorf("%w: %w", ErrPersistFailed, err)
	}
	return e, nil
}

// AssignBatch is Assign for a list of alerts with ONE write of the
// file: the store is rewritten whole on every persist, so a selection
// of hundreds assigned one by one meant hundreds of full rewrites (and
// as many fsyncs) with the mutex held. The entries come back in the
// order of ids. On ErrPersistFailed the in-memory state holds every
// assignment and none of them reached the disk.
func (s *Store) AssignBatch(ids []string, assignee, by string) ([]Entry, error) {
	if len(assignee) > MaxAssigneeLen {
		return nil, fmt.Errorf("lifecycle: assignee longer than %d characters", MaxAssigneeLen)
	}
	if len(by) > MaxByLen {
		return nil, fmt.Errorf("lifecycle: by longer than %d characters", MaxByLen)
	}
	for _, id := range ids {
		if id == "" {
			return nil, errors.New("lifecycle: empty alert id")
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	at := now().UTC().Format(time.RFC3339Nano)
	out := make([]Entry, 0, len(ids))
	for _, id := range ids {
		out = append(out, s.assignLocked(id, assignee, by, at))
	}
	s.evictLocked()
	if err := s.persistLocked(); err != nil {
		return out, fmt.Errorf("%w: %w", ErrPersistFailed, err)
	}
	return out, nil
}

// assignLocked applies one assignment in memory. Caller holds mu.
// Assigning is not answering: the response pair of the entry stays
// exactly as triage left it.
func (s *Store) assignLocked(id, assignee, by, at string) Entry {
	e, ok := s.entries[id]
	if !ok {
		e = Entry{AlertID: id, Status: StatusNew, At: at}
		s.order = append(s.order, id)
	}
	if assignee == "" {
		// unassign clears the WHOLE trio: an audit by/at without an
		// assignee would be a stale reference to an owner that is gone
		e.Assignee, e.AssignedBy, e.AssignedAt = "", "", ""
	} else {
		e.Assignee, e.AssignedBy, e.AssignedAt = assignee, by, at
	}
	s.entries[id] = e
	return e
}

// evictLocked drops the oldest entries past the cap. FIFO eviction
// BEFORE writing keeps the file at or under the cap even when entries
// churn (same rationale as Set). Caller holds mu.
func (s *Store) evictLocked() {
	for len(s.order) > MaxEntries {
		oldest := s.order[0]
		s.order = s.order[1:]
		delete(s.entries, oldest)
	}
}

// Get returns the entry for an alert, if any. No entry = the alert is
// implicitly new (callers render that default themselves).
func (s *Store) Get(id string) (Entry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.entries[id]
	return e, ok
}

// Count returns the number of tracked entries (all statuses).
func (s *Store) Count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.entries)
}

// List returns every entry oldest-first (insertion order). Read-only
// reporting view (REP-1 SOC activity): triage actions are human-paced,
// so a full copy per report request costs nothing and keeps the
// report builders free of store internals.
func (s *Store) List() []Entry {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Entry, 0, len(s.order))
	for _, id := range s.order {
		if e, ok := s.entries[id]; ok {
			out = append(out, e)
		}
	}
	return out
}

// syncFile flushes a file to stable storage; a variable so the tests
// can observe that every persist does it, and count them.
var syncFile = func(f *os.File) error { return f.Sync() }

// persistLocked writes the file atomically: temp file in the same
// directory + rename, so a crash mid-write leaves either the old file
// or the new one, never a truncated mix. Memory-only stores skip it.
func (s *Store) persistLocked() error {
	if s.path == "" {
		return nil
	}
	f := fileFormat{Version: 1, Entries: make([]Entry, 0, len(s.order))}
	for _, id := range s.order {
		if e, ok := s.entries[id]; ok {
			f.Entries = append(f.Entries, e)
		}
	}
	data, err := json.MarshalIndent(&f, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	// A unique temp name (create-then-rename) instead of the fixed
	// "<path>.tmp": a second writer iterating the same directory would
	// otherwise race on the same scratch file and a torn rename could
	// lose one store's state. The engine's single-instance guard makes
	// this rare, not impossible.
	tmp, err := os.CreateTemp(filepath.Dir(s.path), filepath.Base(s.path)+".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	// Flushed before the rename: a rename is durable as metadata long
	// before the data blocks it points at are, so after a power loss
	// the "new" file could be empty - and a triage file that does not
	// parse stops the engine at startup (New fails loud on purpose).
	if err := syncFile(tmp); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return err
	}
	if err := os.Chmod(tmpName, 0o600); err != nil {
		os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, s.path)
}
