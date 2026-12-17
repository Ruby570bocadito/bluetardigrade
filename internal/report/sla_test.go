package report

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/sla"
)

// slaAlerts covers every bucket under the default targets, as of the
// end of testWindow (2026-10-05 12:00 UTC).
func slaAlerts() []AlertInput {
	return []AlertInput{
		// critical (15m / 4h)
		{ID: "c1", RuleID: "R1", RuleName: "rule R1", Severity: "critical", Host: "PC-1", Timestamp: "2026-10-05T10:00:00Z",
			Status: "closed", FirstResponseAt: "2026-10-05T10:10:00Z", ClosedAt: "2026-10-05T11:30:00Z"},
		{ID: "c2", Severity: "critical", Host: "PC-1", Timestamp: "2026-10-05T09:00:00Z",
			Status: "acknowledged", FirstResponseAt: "2026-10-05T09:30:00Z"},
		{ID: "c3", RuleID: "R3", RuleName: "rule R3", Severity: "critical", Host: "PC-3", Timestamp: "2026-10-05T06:00:00Z", Status: "new"},
		// answered in time, then reopened: open past the close target
		{ID: "c4", RuleID: "R4", RuleName: "rule R4", Severity: "CRITICAL", Host: "PC-4", Timestamp: "2026-10-05T07:00:00Z",
			Status: "new", FirstResponseAt: "2026-10-05T07:05:00Z", StatusAt: "2026-10-05T08:00:00Z"},
		// high (1h / 24h)
		{ID: "h1", Severity: "high", Host: "PC-2", Timestamp: "2026-10-05T11:30:00Z", Status: "new"},
		{ID: "h2", Severity: "high", Host: "PC-2", Timestamp: "2026-10-04T13:00:00Z",
			Status: "acknowledged", FirstResponseAt: "2026-10-04T15:00:00Z"},
		// medium (4h / 72h): only the status time, the lifecycle derivation applies
		{ID: "m1", Severity: "medium", Host: "PC-5", Timestamp: "2026-10-04T12:30:00Z",
			Status: "acknowledged", StatusAt: "2026-10-04T13:00:00Z"},
		// low (24h / 168h): closed straight from new, status time only
		{ID: "l1", Severity: "low", Host: "PC-6", Timestamp: "2026-10-05T08:00:00Z",
			Status: "closed", StatusAt: "2026-10-05T09:00:00Z"},
		// not measured, and out of the window
		{ID: "i1", Severity: "info", Host: "PC-7", Timestamp: "2026-10-05T10:00:00Z", Status: "new"},
		{ID: "x1", Severity: "critical", Host: "PC-8", Timestamp: "2026-10-03T10:00:00Z", Status: "new"},
	}
}

func row(t *testing.T, s SLASection, sev string) SLARow {
	t.Helper()
	if sev == "all" {
		return s.Overall
	}
	for _, r := range s.BySeverity {
		if r.Severity == sev {
			return r
		}
	}
	t.Fatalf("no %s row in %+v", sev, s.BySeverity)
	return SLARow{}
}

func pct(p *float64) string {
	if p == nil {
		return "null"
	}
	return fmt.Sprint(*p)
}

func TestBuildSocActivitySLABuckets(t *testing.T) {
	w := testWindow()
	s := BuildSocActivity(SocInputs{Source: SourceStore, Alerts: slaAlerts()}, w, w.Until)
	sec := s.SLA
	if sec.Source != "default" || !sec.AsOf.Equal(w.Until) || len(sec.Targets) != 4 || sec.Targets[0].Respond != "15m" ||
		sec.Targets[0].CloseSeconds != 4*3600 || sec.Targets[3].Severity != "low" {
		t.Fatalf("section header = %+v", sec)
	}
	if sec.NotMeasured != 1 || s.Created != 9 {
		t.Fatalf("not measured %d of %d created", sec.NotMeasured, s.Created)
	}
	cases := []struct {
		sev                            string
		alerts, rIn, rLate, wPast, wIn int
		cIn, cLate, oPast, oIn         int
		respondPct, closePct           string
	}{
		{"critical", 4, 2, 1, 1, 0, 1, 0, 2, 1, "50", "33.3"},
		{"high", 2, 0, 1, 0, 1, 0, 0, 0, 2, "0", "null"},
		{"medium", 1, 1, 0, 0, 0, 0, 0, 0, 1, "100", "null"},
		{"low", 1, 1, 0, 0, 0, 1, 0, 0, 0, "100", "100"},
		{"all", 8, 4, 2, 1, 1, 2, 0, 2, 4, "57.1", "50"},
	}
	for _, c := range cases {
		r := row(t, sec, c.sev)
		got := []int{r.Alerts, r.RespondedInTime, r.RespondedLate, r.WaitingPastTarget, r.WaitingWithinTarget,
			r.ClosedInTime, r.ClosedLate, r.OpenPastTarget, r.OpenWithinTarget}
		want := []int{c.alerts, c.rIn, c.rLate, c.wPast, c.wIn, c.cIn, c.cLate, c.oPast, c.oIn}
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Fatalf("%s buckets = %v, want %v", c.sev, got, want)
		}
		if pct(r.RespondCompliancePct) != c.respondPct || pct(r.CloseCompliancePct) != c.closePct {
			t.Fatalf("%s compliance = %s / %s, want %s / %s", c.sev,
				pct(r.RespondCompliancePct), pct(r.CloseCompliancePct), c.respondPct, c.closePct)
		}
		// each alert lands in exactly one respond and one close bucket
		if r.RespondedInTime+r.RespondedLate+r.WaitingPastTarget+r.WaitingWithinTarget != r.Alerts ||
			r.ClosedInTime+r.ClosedLate+r.OpenPastTarget+r.OpenWithinTarget != r.Alerts {
			t.Fatalf("%s buckets do not add up to its alerts: %+v", c.sev, r)
		}
	}
	if sec.Breached != 4 {
		t.Fatalf("breached = %d, want 4 (c2 late, c3 waiting, c4 open, h2 late)", sec.Breached)
	}
	if sec.OverdueTotal != 2 || len(sec.Overdue) != 2 {
		t.Fatalf("overdue = %d %+v", sec.OverdueTotal, sec.Overdue)
	}
	first, second := sec.Overdue[0], sec.Overdue[1]
	// never answered: the respond target, even past the close one too
	if first.ID != "c3" || first.Target != "respond" || first.DueAt != "2026-10-05T06:15:00Z" ||
		first.OverSeconds != (5*time.Hour+45*time.Minute).Seconds() || first.RuleName != "rule R3" || first.Host != "PC-3" ||
		first.DetectedAt != "2026-10-05T06:00:00Z" || first.Status != "new" || first.Severity != "critical" {
		t.Fatalf("first overdue = %+v", first)
	}
	if second.ID != "c4" || second.Target != "close" || second.OverSeconds != 3600 || second.Severity != "critical" {
		t.Fatalf("second overdue = %+v", second)
	}
}

// The overdue list is capped and oldest first; the total still counts
// every overdue alert.
func TestSLAOverdueCapOldestFirst(t *testing.T) {
	w := testWindow()
	var alerts []AlertInput
	for i := 0; i < MaxSLAOverdue+5; i++ {
		ts := w.Until.Add(-time.Duration(i+1) * 20 * time.Minute)
		alerts = append(alerts, AlertInput{ID: fmt.Sprintf("a%02d", i), Severity: "critical",
			Timestamp: ts.Format(time.RFC3339Nano), Status: "new"})
	}
	sec := BuildSocActivity(SocInputs{Alerts: alerts}, w, w.Until).SLA
	if sec.OverdueTotal != MaxSLAOverdue+5 || len(sec.Overdue) != MaxSLAOverdue {
		t.Fatalf("overdue total %d, listed %d", sec.OverdueTotal, len(sec.Overdue))
	}
	if sec.Overdue[0].ID != "a24" || sec.Overdue[MaxSLAOverdue-1].ID != "a05" {
		t.Fatalf("not oldest first: %s .. %s", sec.Overdue[0].ID, sec.Overdue[MaxSLAOverdue-1].ID)
	}
}

// With nothing measured, compliance is null, never a 0 or a 100.
func TestSLAEmptyWindowIsNull(t *testing.T) {
	w := testWindow()
	sec := BuildSocActivity(SocInputs{}, w, w.Until).SLA
	if sec.Overall.RespondCompliancePct != nil || sec.Overall.CloseCompliancePct != nil || len(sec.BySeverity) != 4 {
		t.Fatalf("empty section = %+v", sec)
	}
	if sec.Overdue == nil {
		t.Fatal("overdue must be an empty list, not null")
	}
}

// The policy decides: a laxer high target turns h2's late answer into
// an answer in time, and the section says where the targets came from.
func TestSLAUsesThePolicy(t *testing.T) {
	p, err := sla.Parse("sla.yaml", []byte("version: 1\ntargets:\n  high: {respond: 3h, close: 2d}\n"))
	if err != nil {
		t.Fatal(err)
	}
	w := testWindow()
	sec := BuildSocActivity(SocInputs{Alerts: slaAlerts(), SLA: p}, w, w.Until).SLA
	r := row(t, sec, "high")
	if sec.Source != "file" || r.RespondedInTime != 1 || r.RespondedLate != 0 || sec.Targets[1].Respond != "3h" {
		t.Fatalf("high under a 3h target = %+v (source %s)", r, sec.Source)
	}
}

// The CSV keeps the day columns first and appends the SLA rows in their
// own columns; every line has the same number of fields.
func TestSocCSVCarriesSLARows(t *testing.T) {
	w := testWindow()
	tab := BuildSocActivity(SocInputs{Alerts: slaAlerts()}, w, w.Until).CSV()
	if strings.Join(tab.Header[:4], ",") != "day,created,acknowledged,closed" || tab.Header[4] != "sla_severity" {
		t.Fatalf("header = %v", tab.Header)
	}
	var days, slaRows int
	for _, r := range tab.Rows {
		if len(r) != len(tab.Header) {
			t.Fatalf("ragged row %v (header has %d)", r, len(tab.Header))
		}
		switch {
		case r[0] != "" && r[4] == "":
			days++
		case r[0] == "" && r[4] != "":
			slaRows++
		default:
			t.Fatalf("row mixes day and SLA cells: %v", r)
		}
	}
	if days != 2 || slaRows != 5 {
		t.Fatalf("%d day rows and %d SLA rows, want 2 and 5", days, slaRows)
	}
	last := tab.Rows[len(tab.Rows)-1]
	if last[4] != "all" || last[5] != "8" || last[2+4+6] != "57.1" || last[len(last)-1] != "50" {
		t.Fatalf("overall row = %v", last)
	}
	high := tab.Rows[len(tab.Rows)-4]
	if high[4] != "high" || high[6] != "3600" || high[len(high)-1] != "" {
		t.Fatalf("high row = %v (a null compliance is an empty cell)", high)
	}
}

// The executive headline is the SOC section's overall row, its breaches
// and the alerts overdue now, next to the critical+high count.
func TestExecutiveSLAHeadline(t *testing.T) {
	w := testWindow()
	e := BuildExecutive(ExecutiveInputs{Source: SourceStore, Alerts: slaAlerts()}, w, w.Until)
	sec := BuildSocActivity(SocInputs{Alerts: slaAlerts()}, w, w.Until).SLA
	h := e.SLA
	if h.Source != "default" || len(h.Targets) != 4 || h.Measured != 8 || h.Breached != 4 || h.OverdueNow != 2 {
		t.Fatalf("headline = %+v", h)
	}
	if pct(h.RespondCompliancePct) != pct(sec.Overall.RespondCompliancePct) || pct(h.CloseCompliancePct) != "50" {
		t.Fatalf("headline compliance %s/%s, section %s", pct(h.RespondCompliancePct), pct(h.CloseCompliancePct), pct(sec.Overall.RespondCompliancePct))
	}
	// c1 c2 c3 c4 critical, h1 h2 high; the out-of-window x1 is not counted
	if e.CriticalHigh != 6 {
		t.Fatalf("critical_high = %d, want 6", e.CriticalHigh)
	}
}

// The executive CSV appends its new metrics after the original rows,
// whose positions never move; an unavailable comparison names why.
func TestExecutiveCSVAppendsHeadline(t *testing.T) {
	w := testWindow()
	in := ExecutiveInputs{Source: SourceStore, Alerts: slaAlerts()}
	tab := BuildExecutive(in, w, w.Until).CSV()
	idx := map[string]int{}
	val := map[string]string{}
	for i, r := range tab.Rows {
		idx[r[0]] = i
		val[r[0]] = r[1]
	}
	if idx["critical_high"] <= idx["source"] || idx["source"] != idx["window_preset"]+1 {
		t.Fatalf("new rows must follow the original ones: %v", idx)
	}
	if val["critical_high"] != "6" || val["sla_respond_compliance_pct"] != "57.1" || val["sla_overdue_now"] != "2" ||
		val["coverage_complete"] != "false" || val["previous_available"] != "false" || val["previous_reason"] == "" {
		t.Fatalf("csv values = %v", val)
	}
	if _, has := val["previous_alerts_total"]; has {
		t.Fatal("an unavailable comparison must not print figures")
	}
}
