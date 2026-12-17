package lifecycle

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSetGetAndValidation(t *testing.T) {
	s, err := New("") // memory-only
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if _, err := s.Set("abcdef0123456789", Status("bogus"), "", "", ""); err == nil {
		t.Fatal("invalid status accepted")
	}
	if _, err := s.Set("", StatusClosed, "", "", ""); err == nil {
		t.Fatal("empty id accepted")
	}
	long := strings.Repeat("x", MaxNoteLen+1)
	if _, err := s.Set("abcdef0123456789", StatusClosed, "", long, ""); err == nil {
		t.Fatal("oversized note accepted")
	}

	e, err := s.Set("abcdef0123456789", StatusAcknowledged, "", "visto en lab", "ana")
	if err != nil {
		t.Fatalf("Set: %v", err)
	}
	if e.Status != StatusAcknowledged || e.Note != "visto en lab" || e.By != "ana" {
		t.Fatalf("entry round-trip mismatch: %+v", e)
	}
	if e.At == "" {
		t.Fatal("At empty")
	}
	got, ok := s.Get("abcdef0123456789")
	if !ok || got.Status != StatusAcknowledged {
		t.Fatalf("Get = %+v ok=%v", got, ok)
	}
	if _, ok := s.Get("0000000000000000"); ok {
		t.Fatal("unknown id reported as present")
	}
	if s.Count() != 1 {
		t.Fatalf("Count = %d, want 1", s.Count())
	}
}

func TestReopenWithNewStatus(t *testing.T) {
	s, _ := New("")
	id := "abcdef0123456789"
	if _, err := s.Set(id, StatusClosed, "", "", ""); err != nil {
		t.Fatalf("close: %v", err)
	}
	e, err := s.Set(id, StatusNew, "", "falso positivo", "")
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	if e.Status != StatusNew {
		t.Fatalf("reopen entry status = %q", e.Status)
	}
	got, _ := s.Get(id)
	if got.Status != StatusNew || got.Note != "falso positivo" {
		t.Fatalf("reopened entry = %+v", got)
	}
	if s.Count() != 1 {
		t.Fatalf("reopen created a second entry (Count=%d)", s.Count())
	}
}

func TestPersistenceRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "lifecycle.json")
	s, err := New(path)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if _, err := s.Set("abcdef0123456789", StatusClosed, "", "campaña cerrada", "ops"); err != nil {
		t.Fatalf("Set: %v", err)
	}
	if _, err := s.Set("0123456789abcdef", StatusAcknowledged, "", "", ""); err != nil {
		t.Fatalf("Set: %v", err)
	}

	reloaded, err := New(path)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if reloaded.Count() != 2 {
		t.Fatalf("reloaded Count = %d, want 2", reloaded.Count())
	}
	if e, ok := reloaded.Get("abcdef0123456789"); !ok || e.Status != StatusClosed || e.Note != "campaña cerrada" || e.By != "ops" {
		t.Fatalf("reloaded entry = %+v ok=%v", e, ok)
	}
	// file shape: version 1, JSON object with entries (human-inspectable)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	var f fileFormat
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("file is not the documented format: %v", err)
	}
	if f.Version != 1 || len(f.Entries) != 2 {
		t.Fatalf("file = version %d, %d entries", f.Version, len(f.Entries))
	}
}

func TestMalformedFileIsAnError(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lifecycle.json")
	if err := os.WriteFile(path, []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := New(path); err == nil {
		t.Fatal("malformed JSON accepted: triage state would silently reset")
	}
	// well-formed JSON but garbage entries must fail too
	if err := os.WriteFile(path, []byte(`{"version":1,"entries":[{"alert_id":"","status":"closed"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := New(path); err == nil {
		t.Fatal("entry with empty alert_id accepted")
	}
	if err := os.WriteFile(path, []byte(`{"version":2,"entries":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := New(path); err == nil {
		t.Fatal("unsupported version accepted")
	}
	// missing file is NOT an error (first run)
	if _, err := New(filepath.Join(t.TempDir(), "absent.json")); err != nil {
		t.Fatalf("absent file rejected: %v", err)
	}
}

func TestCapEvictsOldest(t *testing.T) {
	s, _ := New("")
	// fill beyond the cap with distinguishable zero-padded ids
	oldest := "0000000000000001"
	last := ""
	for i := 1; i <= MaxEntries+10; i++ {
		last = fmt.Sprintf("%016x", i)
		if _, err := s.Set(last, StatusClosed, "", "", ""); err != nil {
			t.Fatalf("Set %d: %v", i, err)
		}
	}
	if s.Count() > MaxEntries {
		t.Fatalf("cap exceeded: %d entries", s.Count())
	}
	if _, ok := s.Get(oldest); ok {
		t.Fatal("oldest entry survived eviction")
	}
	if _, ok := s.Get(last); !ok {
		t.Fatal("newest entry evicted instead of the oldest")
	}
}

func TestDecisionValidationAndRoundTrip(t *testing.T) {
	s, err := New("")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	id := "abcdef0123456789"
	// the three documented decisions are accepted on any status; a
	// typo (hyphen instead of underscore) is a hard error, never a
	// silent "no decision"
	for _, d := range []Decision{DecisionFalsePositive, DecisionAuthorizedActivity, DecisionConfirmedIncident} {
		if _, err := s.Set(id, StatusClosed, d, "nota", "ana"); err != nil {
			t.Fatalf("Set decision %q: %v", d, err)
		}
	}
	if _, err := s.Set(id, StatusClosed, Decision("false-positive"), "", ""); err == nil {
		t.Fatal("typo decision accepted (hyphen): must be a 400-grade error")
	}
	if _, err := s.Set(id, StatusClosed, Decision("benign"), "", ""); err == nil {
		t.Fatal("undocumented decision accepted")
	}

	s2, _ := New("")
	e, err := s2.Set(id, StatusClosed, DecisionFalsePositive, "regla ruidosa", "ana")
	if err != nil {
		t.Fatalf("Set: %v", err)
	}
	if e.Decision != DecisionFalsePositive {
		t.Fatalf("entry decision = %q", e.Decision)
	}
	got, ok := s2.Get(id)
	if !ok || got.Decision != DecisionFalsePositive || got.Status != StatusClosed {
		t.Fatalf("Get = %+v ok=%v", got, ok)
	}
}

func TestDecisionClearsOnOmission(t *testing.T) {
	s, _ := New("")
	id := "abcdef0123456789"
	if _, err := s.Set(id, StatusClosed, DecisionFalsePositive, "fp", "ana"); err != nil {
		t.Fatalf("Set: %v", err)
	}
	// a later Set without decision REPLACES the record: the request is
	// the full new triage state (same semantics as note and by)
	e, err := s.Set(id, StatusAcknowledged, "", "reabierto", "bob")
	if err != nil {
		t.Fatalf("Set: %v", err)
	}
	if e.Decision != "" {
		t.Fatalf("omitted decision survived: %q", e.Decision)
	}
	got, _ := s.Get(id)
	if got.Decision != "" || got.Status != StatusAcknowledged || got.Note != "reabierto" || got.By != "bob" {
		t.Fatalf("record did not replace cleanly: %+v", got)
	}
}

func TestDecisionPersistenceAndBackwardsCompat(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lifecycle.json")
	s, err := New(path)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if _, err := s.Set("abcdef0123456789", StatusClosed, DecisionFalsePositive, "fp", "ana"); err != nil {
		t.Fatalf("Set: %v", err)
	}
	reloaded, err := New(path)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if e, ok := reloaded.Get("abcdef0123456789"); !ok || e.Decision != DecisionFalsePositive {
		t.Fatalf("decision did not survive the file: %+v ok=%v", e, ok)
	}

	// a PRE-DECISION file (entries without the decision key) loads
	// untouched: the format stays version 1 and old engines can still
	// read what this one writes
	old := `{"version":1,"entries":[{"alert_id":"0123456789abcdef","status":"closed","note":"antes","by":"ops","at":"2026-10-05T10:00:00Z"}]}`
	oldPath := filepath.Join(t.TempDir(), "old.json")
	if err := os.WriteFile(oldPath, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	s2, err := New(oldPath)
	if err != nil {
		t.Fatalf("pre-decision file rejected: %v", err)
	}
	if e, ok := s2.Get("0123456789abcdef"); !ok || e.Decision != "" || e.Status != StatusClosed {
		t.Fatalf("pre-decision entry = %+v ok=%v", e, ok)
	}

	// an INVALID decision in the file is the same hard error class as
	// an invalid status: fail loudly, never fail open
	bad := `{"version":1,"entries":[{"alert_id":"0123456789abcdef","status":"closed","decision":"no-se-sabe"}]}`
	badPath := filepath.Join(t.TempDir(), "bad.json")
	if err := os.WriteFile(badPath, []byte(bad), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := New(badPath); err == nil {
		t.Fatal("file with an invalid decision accepted")
	}
}

func TestAssignFlow(t *testing.T) {
	s, _ := New("") // memory-only
	id := "abcdef0123456789"

	// assign on an alert with no entry: an implicit-new entry is born
	// so the assignment is visible to List()-based reporting
	e, err := s.Assign(id, "ana", "carlos")
	if err != nil {
		t.Fatalf("Assign: %v", err)
	}
	if e.Assignee != "ana" || e.AssignedBy != "carlos" || e.AssignedAt == "" {
		t.Fatalf("assignment trio incomplete: %+v", e)
	}
	if e.Status != StatusNew || e.Decision != "" || e.Note != "" || e.By != "" {
		t.Fatalf("assign must not triage: %+v", e)
	}
	got, ok := s.Get(id)
	if !ok || got.Assignee != "ana" {
		t.Fatalf("Get after assign = %+v ok=%v", got, ok)
	}

	// triage write: replaces the triage fields AND KEEPS the trio
	// (recognizing must never silently unassign)
	if _, err := s.Set(id, StatusAcknowledged, "", "mirando", "ana"); err != nil {
		t.Fatalf("Set: %v", err)
	}
	got, _ = s.Get(id)
	if got.Status != StatusAcknowledged || got.Note != "mirando" {
		t.Fatalf("triage lost: %+v", got)
	}
	if got.Assignee != "ana" || got.AssignedBy != "carlos" || got.AssignedAt == "" {
		t.Fatalf("assignment did not survive the triage write: %+v", got)
	}

	// reassign: the trio is replaced together
	e, err = s.Assign(id, "bruno", "carlos")
	if err != nil {
		t.Fatalf("reassign: %v", err)
	}
	if e.Assignee != "bruno" || e.Status != StatusAcknowledged || e.Note != "mirando" {
		t.Fatalf("reassign damaged triage: %+v", e)
	}

	// unassign: trio cleared, triage intact
	e, err = s.Assign(id, "", "carlos")
	if err != nil {
		t.Fatalf("unassign: %v", err)
	}
	if e.Assignee != "" || e.AssignedBy != "" || e.AssignedAt != "" {
		t.Fatalf("unassign left traces: %+v", e)
	}
	got, _ = s.Get(id)
	if got.Assignee != "" || got.Status != StatusAcknowledged {
		t.Fatalf("unassign state = %+v", got)
	}

	// validation: lengths and empty id
	if _, err := s.Assign("", "ana", "carlos"); err == nil {
		t.Fatal("empty id accepted")
	}
	if _, err := s.Assign(id, strings.Repeat("x", MaxAssigneeLen+1), ""); err == nil {
		t.Fatal("oversized assignee accepted")
	}
	if _, err := s.Assign(id, "ana", strings.Repeat("x", MaxByLen+1)); err == nil {
		t.Fatal("oversized by accepted")
	}
}

func TestAssignPersistsAndReloads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lifecycle.json")
	s, err := New(path)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	id := "abcdef0123456789"
	if _, err := s.Set(id, StatusClosed, DecisionFalsePositive, "fp", "ana"); err != nil {
		t.Fatalf("Set: %v", err)
	}
	if _, err := s.Assign(id, "bruno", "carlos"); err != nil {
		t.Fatalf("Assign: %v", err)
	}
	reloaded, err := New(path)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	e, ok := reloaded.Get(id)
	if !ok {
		t.Fatal("entry lost after reload")
	}
	if e.Assignee != "bruno" || e.AssignedBy != "carlos" || e.AssignedAt == "" {
		t.Fatalf("assignment did not survive the file: %+v", e)
	}
	if e.Status != StatusClosed || e.Decision != DecisionFalsePositive {
		t.Fatalf("triage did not survive the file: %+v", e)
	}

	// a PRE-ASSIGNMENT file (entries without the trio) loads untouched:
	// the format stays version 1 and old engines can still read what
	// this one writes
	old := `{"version":1,"entries":[{"alert_id":"0123456789abcdef","status":"closed","by":"ops","at":"2026-10-05T10:00:00Z"}]}`
	oldPath := filepath.Join(t.TempDir(), "old.json")
	if err := os.WriteFile(oldPath, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	s2, err := New(oldPath)
	if err != nil {
		t.Fatalf("pre-assignment file rejected: %v", err)
	}
	if e, ok := s2.Get("0123456789abcdef"); !ok || e.Assignee != "" {
		t.Fatalf("pre-assignment entry = %+v ok=%v", e, ok)
	}
}

// Every persist flushes the temp file before the rename, and a batch of
// assignments is one persist, not one per alert.
func TestAssignBatchPersistsOnceAndSyncs(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lifecycle.json")
	s, err := New(path)
	if err != nil {
		t.Fatal(err)
	}
	syncs := 0
	prev := syncFile
	syncFile = func(f *os.File) error { syncs++; return prev(f) }
	defer func() { syncFile = prev }()

	if _, err := s.Set("a000000000000001", StatusAcknowledged, "", "mine", "ana"); err != nil {
		t.Fatal(err)
	}
	if syncs != 1 {
		t.Fatalf("a single write flushed %d times, want 1", syncs)
	}
	ids := make([]string, 300)
	for i := range ids {
		ids[i] = fmt.Sprintf("a%015d", i+1)
	}
	entries, err := s.AssignBatch(ids, "luis", "ana")
	if err != nil {
		t.Fatal(err)
	}
	if syncs != 2 {
		t.Fatalf("a batch of %d flushed the file %d times, want once", len(ids), syncs-1)
	}
	if len(entries) != len(ids) || entries[0].AlertID != ids[0] || entries[0].Assignee != "luis" {
		t.Fatalf("entries = %d, first %+v", len(entries), entries[0])
	}
	// triage survives the assignment, and everything reloads
	re, err := New(path)
	if err != nil {
		t.Fatal(err)
	}
	if re.Count() != len(ids) {
		t.Fatalf("reloaded %d entries, want %d", re.Count(), len(ids))
	}
	if e, _ := re.Get("a000000000000001"); e.Status != StatusAcknowledged || e.Assignee != "luis" || e.AssignedBy != "ana" {
		t.Fatalf("reloaded entry = %+v", e)
	}
	// unassign in bulk clears the trio
	if _, err := s.AssignBatch(ids[:2], "", "ana"); err != nil {
		t.Fatal(err)
	}
	if e, _ := s.Get(ids[1]); e.Assignee != "" || e.AssignedAt != "" {
		t.Fatalf("unassigned entry = %+v", e)
	}
	if _, err := s.AssignBatch(ids, strings.Repeat("x", MaxAssigneeLen+1), "ana"); err == nil {
		t.Fatal("an oversized assignee was accepted")
	}
}

// pinClock makes the store's clock return each instant in turn (the
// last one repeats), so the response pair can be asserted exactly.
func pinClock(t *testing.T, instants ...time.Time) {
	t.Helper()
	prev := now
	i := 0
	now = func() time.Time {
		at := instants[i]
		if i < len(instants)-1 {
			i++
		}
		return at
	}
	t.Cleanup(func() { now = prev })
}

func stamp(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

// Acknowledging and then closing used to keep only the close: the first
// answer is what the response target measures, so the store now keeps
// it across every later change, and the close time while the alert
// stays closed.
func TestResponseTimesSurviveLaterChanges(t *testing.T) {
	base := time.Date(2026, 12, 17, 8, 0, 0, 0, time.UTC)
	ack, closeAt, renote, reopen, reack, reclose := base.Add(5*time.Minute), base.Add(time.Hour),
		base.Add(2*time.Hour), base.Add(3*time.Hour), base.Add(4*time.Hour), base.Add(5*time.Hour)
	pinClock(t, ack, closeAt, renote, reopen, reack, reclose)
	s, _ := New("")
	id := "abcdef0123456789"

	e, err := s.Set(id, StatusAcknowledged, "", "mirando", "ana")
	if err != nil {
		t.Fatal(err)
	}
	if e.FirstResponseAt != stamp(ack) || e.ClosedAt != "" {
		t.Fatalf("after acknowledge: %+v", e)
	}
	e, _ = s.Set(id, StatusClosed, DecisionFalsePositive, "", "ana")
	if e.FirstResponseAt != stamp(ack) || e.ClosedAt != stamp(closeAt) {
		t.Fatalf("after close: first response %q closed %q", e.FirstResponseAt, e.ClosedAt)
	}
	// a new note on a closed alert is not a second close
	e, _ = s.Set(id, StatusClosed, DecisionFalsePositive, "nota nueva", "bob")
	if e.ClosedAt != stamp(closeAt) || e.At != stamp(renote) {
		t.Fatalf("re-saving a closed alert moved its close: %+v", e)
	}
	// a reopen clears the close and keeps the first response
	e, _ = s.Set(id, StatusNew, "", "", "bob")
	if e.ClosedAt != "" || e.FirstResponseAt != stamp(ack) {
		t.Fatalf("after reopen: %+v", e)
	}
	e, _ = s.Set(id, StatusAcknowledged, "", "", "bob")
	if e.FirstResponseAt != stamp(ack) || e.ClosedAt != "" {
		t.Fatalf("after acknowledging again: %+v", e)
	}
	e, _ = s.Set(id, StatusClosed, "", "", "bob")
	if e.FirstResponseAt != stamp(ack) || e.ClosedAt != stamp(reclose) {
		t.Fatalf("after closing again: %+v", e)
	}
	if got, _ := s.Get(id); got != e {
		t.Fatalf("stored entry differs from the returned one: %+v vs %+v", got, e)
	}
}

// Closing straight from "new" is both the first response and the close.
func TestCloseFromNewIsTheFirstResponse(t *testing.T) {
	at := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	pinClock(t, at)
	s, _ := New("")
	e, err := s.Set("abcdef0123456789", StatusClosed, "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if e.FirstResponseAt != stamp(at) || e.ClosedAt != stamp(at) {
		t.Fatalf("close from new: %+v", e)
	}
	// an explicit "new" on an untouched alert is no answer at all
	e, _ = s.Set("0123456789abcdef", StatusNew, "", "", "")
	if e.FirstResponseAt != "" || e.ClosedAt != "" {
		t.Fatalf("an explicit new must not count as a response: %+v", e)
	}
}

// Assigning is not answering: neither assigning an untouched alert nor
// reassigning a closed one touches the response pair.
func TestAssignLeavesResponseTimesAlone(t *testing.T) {
	assigned := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	closed, reassigned := assigned.Add(time.Hour), assigned.Add(2*time.Hour)
	pinClock(t, assigned, closed, reassigned)
	s, _ := New("")
	e, _ := s.Assign("abcdef0123456789", "ana", "carlos")
	if e.FirstResponseAt != "" || e.ClosedAt != "" {
		t.Fatalf("assigning counted as a response: %+v", e)
	}
	s2, _ := New("")
	if _, err := s2.Set("abcdef0123456789", StatusClosed, "", "", ""); err != nil {
		t.Fatal(err)
	}
	e, _ = s2.Assign("abcdef0123456789", "bruno", "carlos")
	if e.FirstResponseAt != stamp(closed) || e.ClosedAt != stamp(closed) || e.AssignedAt != stamp(reassigned) {
		t.Fatalf("reassignment moved the response pair: %+v", e)
	}
}

// A file written before the pair existed loads with the pair derived
// from the status and its time; present values are kept, and what the
// store writes back carries them.
func TestOldFileDerivesResponseTimes(t *testing.T) {
	old := `{"version":1,"entries":[
{"alert_id":"0000000000000001","status":"acknowledged","at":"2026-10-05T10:00:00Z"},
{"alert_id":"0000000000000002","status":"closed","at":"2026-10-05T11:00:00Z"},
{"alert_id":"0000000000000003","status":"new","at":"2026-10-05T12:00:00Z"},
{"alert_id":"0000000000000004","status":"closed","at":"2026-10-05T13:00:00Z","first_response_at":"2026-10-05T09:30:00Z","closed_at":"2026-10-05T12:45:00Z"}]}`
	path := filepath.Join(t.TempDir(), "lifecycle.json")
	if err := os.WriteFile(path, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := New(path)
	if err != nil {
		t.Fatalf("pre-response-times file rejected: %v", err)
	}
	for _, c := range []struct{ id, first, closed string }{
		{"0000000000000001", "2026-10-05T10:00:00Z", ""},
		{"0000000000000002", "2026-10-05T11:00:00Z", "2026-10-05T11:00:00Z"},
		{"0000000000000003", "", ""},
		{"0000000000000004", "2026-10-05T09:30:00Z", "2026-10-05T12:45:00Z"},
	} {
		e, ok := s.Get(c.id)
		if !ok || e.FirstResponseAt != c.first || e.ClosedAt != c.closed {
			t.Fatalf("%s: first response %q closed %q, want %q %q", c.id, e.FirstResponseAt, e.ClosedAt, c.first, c.closed)
		}
	}
	// the next write persists the derived pair, so a reload agrees
	if _, err := s.Set("0000000000000009", StatusNew, "", "", ""); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"first_response_at": "2026-10-05T10:00:00Z"`) {
		t.Fatalf("derived first response not written back:\n%s", data)
	}
	re, err := New(path)
	if err != nil {
		t.Fatal(err)
	}
	if e, _ := re.Get("0000000000000002"); e.ClosedAt != "2026-10-05T11:00:00Z" {
		t.Fatalf("reloaded entry = %+v", e)
	}
}

func TestPersistentAndAtCap(t *testing.T) {
	mem, _ := New("")
	if mem.Persistent() {
		t.Fatal("a memory-only store reports itself persistent")
	}
	disk, _ := New(filepath.Join(t.TempDir(), "l.json"))
	if !disk.Persistent() {
		t.Fatal("a file-backed store reports itself memory-only")
	}
	for i := 1; i <= MaxEntries; i++ {
		if _, err := mem.Set(fmt.Sprintf("%016x", i), StatusAcknowledged, "", "", ""); err != nil {
			t.Fatal(err)
		}
		if i == MaxEntries-1 && mem.AtCap() {
			t.Fatal("at cap one entry early")
		}
	}
	if !mem.AtCap() {
		t.Fatal("a full store does not report its cap")
	}
}
