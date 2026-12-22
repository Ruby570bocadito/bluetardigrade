package report

import (
	"strings"
	"testing"
	"time"
)

// holdingsFrom vouches for everything since from, with whole triage.
func holdingsFrom(from time.Time) Holdings {
	return Holdings{Source: SourceStore, DataFrom: from, DataFromNote: "the earliest record the store still holds", OldestRecord: from}
}

func TestCoverageCompleteAndPartial(t *testing.T) {
	w := testWindow()
	c := holdingsFrom(w.From.Add(-time.Hour)).Coverage(w, true)
	if !c.Complete || c.Reason != "" || c.TriageComplete == nil || !*c.TriageComplete || c.DataFrom == "" {
		t.Fatalf("covered window = %+v", c)
	}
	// a 30-day window over a store that holds 72 hours
	month := Window{Preset: "30d", From: w.Until.Add(-30 * 24 * time.Hour), Until: w.Until}
	c = holdingsFrom(w.Until.Add(-72*time.Hour)).Coverage(month, true)
	if c.Complete || !strings.Contains(c.Reason, "the store holds records from") || !strings.Contains(c.Reason, "the window starts") ||
		c.Cause != CauseDataStartsLater {
		t.Fatalf("30d over 72h = %+v", c)
	}
	// nothing held vouches for nothing
	c = Holdings{Source: SourceStore}.Coverage(w, false)
	if c.Complete || !strings.Contains(c.Reason, "no records yet") || c.Cause != CauseNoRecords || c.TriageComplete != nil || c.DataFrom != "" || c.OldestRecord != "" {
		t.Fatalf("empty store = %+v", c)
	}
}

func TestCoverageTriage(t *testing.T) {
	w := testWindow()
	h := holdingsFrom(w.From.Add(-time.Hour))
	h.TriageFrom, h.TriageNote = w.From.Add(time.Hour), "triage statuses live in memory only"
	c := h.Coverage(w, true)
	if !c.Complete || *c.TriageComplete || c.TriageReason != "triage statuses live in memory only" || c.TriageCause != CauseTriageMemoryOnly || c.Cause != "" {
		t.Fatalf("memory-only triage restarted inside the window = %+v", c)
	}
	h.TriageFrom = w.From.Add(-time.Minute)
	if c = h.Coverage(w, true); !*c.TriageComplete {
		t.Fatalf("triage that started before the window = %+v", c)
	}
	h.TriageCapped, h.TriageNote = true, "cap"
	if c = h.Coverage(w, true); *c.TriageComplete || c.TriageReason != "cap" || c.TriageCause != CauseTriageCapped {
		t.Fatalf("capped triage = %+v", c)
	}
}

func TestPreviousWindowIsHalfOpen(t *testing.T) {
	w := testWindow()
	p := PreviousWindow(w)
	if !p.Until.Equal(w.From) || p.Until.Sub(p.From) != w.Until.Sub(w.From) || p.Preset != w.Preset {
		t.Fatalf("previous of %+v = %+v", w, p)
	}
	if inPrevious(w.From, p) || !inPrevious(p.From, p) {
		t.Fatal("a record at the boundary belongs to the current window only")
	}
}

// prevAlerts: two alerts in the previous window, one at the boundary
// (current window), one older than both.
func prevAlerts(w Window) []AlertInput {
	p := PreviousWindow(w)
	return []AlertInput{
		{ID: "p1", Severity: "critical", Host: "PC-1", Timestamp: p.From.Add(time.Hour).Format(time.RFC3339Nano),
			Status: "closed", FirstResponseAt: p.From.Add(70 * time.Minute).Format(time.RFC3339Nano),
			ClosedAt: p.From.Add(2 * time.Hour).Format(time.RFC3339Nano), StatusAt: p.From.Add(2 * time.Hour).Format(time.RFC3339Nano)},
		{ID: "p2", Severity: "low", Host: "PC-2", Timestamp: p.From.Add(3 * time.Hour).Format(time.RFC3339Nano), Status: "new"},
		{ID: "edge", Severity: "high", Host: "PC-3", Timestamp: w.From.Format(time.RFC3339Nano), Status: "new"},
		{ID: "older", Severity: "high", Host: "PC-4", Timestamp: p.From.Add(-time.Hour).Format(time.RFC3339Nano), Status: "new"},
	}
}

func TestSocPreviousFigures(t *testing.T) {
	w := testWindow()
	in := SocInputs{
		Alerts:   slaAlerts(),
		Holdings: holdingsFrom(w.From.Add(-48 * time.Hour)),
		Previous: &PreviousInputs{Alerts: prevAlerts(w)},
	}
	s := BuildSocActivity(in, w, w.Until)
	prev := s.Previous
	if !prev.Available || prev.Reason != "" || prev.Figures == nil || !prev.Window.Until.Equal(w.From) {
		t.Fatalf("previous = %+v", prev)
	}
	f := prev.Figures
	if f.Created != 2 || f.TimeToClose.Samples != 1 || f.TimeToClose.MedianSeconds != 3600 || f.TimeToAck.Samples != 0 {
		t.Fatalf("previous figures = %+v", f)
	}
	// p1 answered in 10m and closed in 1h (critical 15m/4h); p2 (low,
	// 24h/168h) is judged as of the report like the current window:
	// unanswered for 45h, past its respond target, within its close one
	if f.SLA.Alerts != 2 || f.SLA.RespondedInTime != 1 || f.SLA.WaitingPastTarget != 1 || f.SLA.OpenWithinTarget != 1 ||
		f.Breached != 1 || *f.SLA.RespondCompliancePct != 50 || *f.SLA.CloseCompliancePct != 100 {
		t.Fatalf("previous SLA = %+v breached %d", f.SLA, f.Breached)
	}
	if !s.Coverage.Complete {
		t.Fatalf("coverage = %+v", s.Coverage)
	}
}

func TestPreviousUnavailableSaysWhy(t *testing.T) {
	w := testWindow()
	cases := []struct {
		name  string
		in    SocInputs
		want  string
		cause string
	}{
		{"data starts inside the previous window", SocInputs{
			Holdings: holdingsFrom(w.From.Add(-time.Hour)), Previous: &PreviousInputs{}}, "the previous window starts", CauseDataStartsLater},
		{"current scan capped", SocInputs{Truncated: true,
			Holdings: holdingsFrom(w.From.Add(-48 * time.Hour)), Previous: &PreviousInputs{}}, "this window's scan reached", CauseCurrentTruncated},
		{"previous scan capped", SocInputs{
			Holdings: holdingsFrom(w.From.Add(-48 * time.Hour)), Previous: &PreviousInputs{Truncated: true}}, "more than the 10000 records", CausePreviousTruncated},
		{"not read", SocInputs{Holdings: holdingsFrom(w.From.Add(-48 * time.Hour))}, "was not read", CauseNotRead},
		{"triage lost", SocInputs{Holdings: func() Holdings {
			h := holdingsFrom(w.From.Add(-48 * time.Hour))
			h.TriageFrom, h.TriageNote = w.From.Add(-time.Hour), "triage statuses live in memory only"
			return h
		}(), Previous: &PreviousInputs{}}, "memory only", CauseTriageMemoryOnly},
	}
	for _, c := range cases {
		prev := BuildSocActivity(c.in, w, w.Until).Previous
		if prev.Available || prev.Figures != nil || !strings.Contains(prev.Reason, c.want) || prev.Cause != c.cause {
			t.Fatalf("%s: previous = %+v, want unavailable saying %q (%s)", c.name, prev, c.want, c.cause)
		}
		e := BuildExecutive(ExecutiveInputs{Truncated: c.in.Truncated, Holdings: c.in.Holdings, Previous: c.in.Previous}, w, w.Until).Previous
		if e.Available || e.Figures != nil || !strings.Contains(e.Reason, c.want) || e.Cause != c.cause {
			t.Fatalf("%s: executive previous = %+v", c.name, e)
		}
	}
}

func TestExecutivePreviousFigures(t *testing.T) {
	w := testWindow()
	e := BuildExecutive(ExecutiveInputs{
		Source:   SourceStore,
		Alerts:   []AlertInput{alert("a1", "R1", "high", "PC-1", at("2026-10-05T10:00:00Z"), "new")},
		Holdings: holdingsFrom(w.From.Add(-48 * time.Hour)),
		Previous: &PreviousInputs{Alerts: prevAlerts(w)},
	}, w, w.Until)
	if !e.Coverage.Complete || e.Coverage.TriageComplete == nil {
		t.Fatalf("coverage = %+v", e.Coverage)
	}
	f := e.Previous.Figures
	if !e.Previous.Available || f == nil || f.AlertsTotal != 2 || f.CriticalHigh != 1 || f.HostsAffected != 2 ||
		f.Breached != 1 || f.RespondCompliancePct == nil || *f.RespondCompliancePct != 50 {
		t.Fatalf("executive previous = %+v %+v", e.Previous, f)
	}
}

func TestFleetCoverageHasNoTriage(t *testing.T) {
	w := testWindow()
	f := BuildFleetCoverage(FleetInputs{Source: SourceRing, Holdings: Holdings{Source: SourceRing, DataFrom: w.From.Add(time.Hour), DataFromNote: "the engine start"}}, w, w.Until)
	if f.Coverage.Complete || f.Coverage.TriageComplete != nil || !strings.Contains(f.Coverage.Reason, "the ring holds records from") {
		t.Fatalf("fleet coverage = %+v", f.Coverage)
	}
}
