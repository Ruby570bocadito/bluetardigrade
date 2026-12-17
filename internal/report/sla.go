package report

import (
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/sla"
)

// MaxSLAOverdue caps the overdue list of an SLA section; OverdueTotal
// always counts every overdue alert, so a capped list never reads as
// the whole backlog.
const MaxSLAOverdue = 20

// SLASection measures the window's alerts against the triage service
// levels (internal/sla). Each measured alert lands in exactly one of
// four respond buckets — answered in time, answered late, still waiting
// past the target, still waiting within it — and in exactly one of four
// close buckets, so the counts of a row add up to its alerts. Response
// time runs from the alert timestamp to first_response_at, close time
// to closed_at; "still waiting" is judged as of AsOf, the moment the
// report was generated. An alert whose response or close time cannot
// be read is left out of that target's buckets rather than guessed.
//
// Compliance is in time / measured, where measured counts the alerts
// whose outcome is already known: answered (in time or late) plus the
// ones still waiting past the target, which have missed it whatever
// happens next. Alerts still within their target are pending and stay
// out of the ratio; with nothing measured the percentage is null, never
// a 0 or a 100 that nothing supports.
type SLASection struct {
	Source       string       `json:"source"`        // default | file
	Targets      []SLATarget  `json:"targets"`       // the targets in use, critical..low
	AsOf         time.Time    `json:"as_of"`         // instant the waiting/open checks were taken at (UTC)
	NotMeasured  int          `json:"not_measured"`  // window alerts of no measured severity (info, unknown)
	BySeverity   []SLARow     `json:"by_severity"`   // critical, high, medium, low: always four rows
	Overall      SLARow       `json:"overall"`       // the four severities together (severity "all")
	Breached     int          `json:"breached"`      // distinct alerts that missed a target (late or still past it)
	OverdueTotal int          `json:"overdue_total"` // alerts past a target right now
	Overdue      []SLAOverdue `json:"overdue"`       // the oldest MaxSLAOverdue of them, oldest first
}

// SLATarget is one severity's targets as the report applied them.
type SLATarget struct {
	Severity       string  `json:"severity"`
	Respond        string  `json:"respond"` // human form: 15m, 4h, 1d
	Close          string  `json:"close"`
	RespondSeconds float64 `json:"respond_seconds"`
	CloseSeconds   float64 `json:"close_seconds"`
}

// SLARow is the outcome of one severity (or of all of them).
type SLARow struct {
	Severity             string   `json:"severity"` // critical | high | medium | low | all
	Alerts               int      `json:"alerts"`   // alerts of the window measured in this row
	RespondedInTime      int      `json:"responded_in_time"`
	RespondedLate        int      `json:"responded_late"`
	WaitingPastTarget    int      `json:"waiting_past_target"`   // never answered, older than the respond target now
	WaitingWithinTarget  int      `json:"waiting_within_target"` // never answered, still within it
	RespondCompliancePct *float64 `json:"respond_compliance_pct"`
	ClosedInTime         int      `json:"closed_in_time"`
	ClosedLate           int      `json:"closed_late"`
	OpenPastTarget       int      `json:"open_past_target"`   // not closed, older than the close target now
	OpenWithinTarget     int      `json:"open_within_target"` // not closed, still within it
	CloseCompliancePct   *float64 `json:"close_compliance_pct"`
}

// SLAOverdue is one alert past a target right now. An alert never
// answered names the respond target, even when it is past its close
// target as well: the answer is the work it is waiting for.
type SLAOverdue struct {
	ID          string  `json:"id"`
	RuleID      string  `json:"rule_id"`
	RuleName    string  `json:"rule_name"`
	Host        string  `json:"host"`
	Severity    string  `json:"severity"`
	Status      string  `json:"status"`
	DetectedAt  string  `json:"detected_at"`  // the alert timestamp
	Target      string  `json:"target"`       // respond | close
	DueAt       string  `json:"due_at"`       // detection + that target (UTC)
	OverSeconds float64 `json:"over_seconds"` // how far past it, as of the report
}

// responseTimes returns the response pair of an alert. The API layer
// fills both from the lifecycle store; a caller that only has the
// status and its time gets the lifecycle's own derivation (the status
// time stands for the first response of an acknowledged or closed
// alert and for the close of a closed one), so the two never disagree.
func responseTimes(a AlertInput) (first, closed string) {
	first, closed = a.FirstResponseAt, a.ClosedAt
	if first == "" && (a.Status == "acknowledged" || a.Status == "closed") {
		first = a.StatusAt
	}
	if a.Status != "closed" {
		return first, ""
	}
	if closed == "" {
		closed = a.StatusAt
	}
	return first, closed
}

// elapsed reads stamp and returns its distance from ts, clamped at 0 (a
// skewed clock must not make an alert answered before it was raised
// count as faster than possible). ok is false when stamp is unreadable.
func elapsed(ts time.Time, stamp string) (time.Duration, bool) {
	at, err := time.Parse(time.RFC3339Nano, stamp)
	if err != nil {
		return 0, false
	}
	d := at.Sub(ts)
	if d < 0 {
		d = 0
	}
	return d, true
}

// buildSLA measures the window's alerts against the policy as of asOf.
func buildSLA(alerts []AlertInput, w Window, policy sla.Policy, asOf time.Time) SLASection {
	asOf = asOf.UTC()
	out := SLASection{
		Source:  policy.Source(),
		AsOf:    asOf,
		Overall: SLARow{Severity: "all"},
		Overdue: []SLAOverdue{},
	}
	rows := map[string]*SLARow{}
	for _, st := range policy.List() {
		out.Targets = append(out.Targets, SLATarget{
			Severity:       st.Severity,
			Respond:        sla.FormatDuration(st.Respond),
			Close:          sla.FormatDuration(st.Close),
			RespondSeconds: st.Respond.Seconds(),
			CloseSeconds:   st.Close.Seconds(),
		})
		out.BySeverity = append(out.BySeverity, SLARow{Severity: st.Severity})
	}
	for i := range out.BySeverity {
		rows[out.BySeverity[i].Severity] = &out.BySeverity[i]
	}

	type pastDue struct {
		row SLAOverdue
		at  time.Time // detection, the sort key
	}
	var overdue []pastDue
	for _, a := range alerts {
		ts, ok := a.Time()
		if !ok || ts.Before(w.From) || ts.After(w.Until) {
			continue
		}
		sev := strings.ToLower(strings.TrimSpace(a.Severity))
		target, measured := policy.Target(sev)
		row := rows[sev]
		if !measured || row == nil {
			out.NotMeasured++
			continue
		}
		row.Alerts++
		first, closed := responseTimes(a)
		breached := false
		var due string // the overdue target, "" while none is past
		var dueAt time.Time

		if first != "" {
			if d, ok := elapsed(ts, first); ok {
				if d <= target.Respond {
					row.RespondedInTime++
				} else {
					row.RespondedLate++
					breached = true
				}
			}
		} else if asOf.Sub(ts) > target.Respond {
			row.WaitingPastTarget++
			breached = true
			due, dueAt = "respond", ts.Add(target.Respond)
		} else {
			row.WaitingWithinTarget++
		}

		if closed != "" {
			if d, ok := elapsed(ts, closed); ok {
				if d <= target.Close {
					row.ClosedInTime++
				} else {
					row.ClosedLate++
					breached = true
				}
			}
		} else if asOf.Sub(ts) > target.Close {
			row.OpenPastTarget++
			breached = true
			if due == "" {
				due, dueAt = "close", ts.Add(target.Close)
			}
		} else {
			row.OpenWithinTarget++
		}

		if breached {
			out.Breached++
		}
		if due != "" {
			overdue = append(overdue, pastDue{at: ts, row: SLAOverdue{
				ID: a.ID, RuleID: a.RuleID, RuleName: a.RuleName, Host: a.Host,
				Severity: sev, Status: a.Status,
				DetectedAt:  a.Timestamp,
				Target:      due,
				DueAt:       dueAt.UTC().Format(time.RFC3339Nano),
				OverSeconds: asOf.Sub(dueAt).Seconds(),
			}})
		}
	}

	for i := range out.BySeverity {
		r := &out.BySeverity[i]
		r.compliance()
		o := &out.Overall
		o.Alerts += r.Alerts
		o.RespondedInTime += r.RespondedInTime
		o.RespondedLate += r.RespondedLate
		o.WaitingPastTarget += r.WaitingPastTarget
		o.WaitingWithinTarget += r.WaitingWithinTarget
		o.ClosedInTime += r.ClosedInTime
		o.ClosedLate += r.ClosedLate
		o.OpenPastTarget += r.OpenPastTarget
		o.OpenWithinTarget += r.OpenWithinTarget
	}
	out.Overall.compliance()

	sort.Slice(overdue, func(i, j int) bool {
		if !overdue[i].at.Equal(overdue[j].at) {
			return overdue[i].at.Before(overdue[j].at)
		}
		return overdue[i].row.ID < overdue[j].row.ID
	})
	out.OverdueTotal = len(overdue)
	if len(overdue) > MaxSLAOverdue {
		overdue = overdue[:MaxSLAOverdue]
	}
	for _, o := range overdue {
		out.Overdue = append(out.Overdue, o.row)
	}
	return out
}

// compliance fills the two percentages from the row's counts.
func (r *SLARow) compliance() {
	r.RespondCompliancePct = ratio(r.RespondedInTime, r.RespondedInTime+r.RespondedLate+r.WaitingPastTarget)
	r.CloseCompliancePct = ratio(r.ClosedInTime, r.ClosedInTime+r.ClosedLate+r.OpenPastTarget)
}

// ratio is part/whole as a one-decimal percentage, nil when whole is 0.
func ratio(part, whole int) *float64 {
	if whole == 0 {
		return nil
	}
	v := round1(float64(part) * 100 / float64(whole))
	return &v
}

// pctCell renders a nullable percentage for a CSV cell ("" for null).
func pctCell(p *float64) string {
	if p == nil {
		return ""
	}
	return strconv.FormatFloat(*p, 'f', -1, 64)
}

// csvRows renders the section as the SLA columns of a CSV table: one
// row per severity plus the overall one.
func (s SLASection) csvRows() [][]string {
	rows := make([][]string, 0, len(s.BySeverity)+1)
	targets := map[string]SLATarget{}
	for _, t := range s.Targets {
		targets[t.Severity] = t
	}
	for _, r := range append(append([]SLARow{}, s.BySeverity...), s.Overall) {
		respond, closeAfter := "", ""
		if t, ok := targets[r.Severity]; ok {
			respond = strconv.FormatFloat(t.RespondSeconds, 'f', -1, 64)
			closeAfter = strconv.FormatFloat(t.CloseSeconds, 'f', -1, 64)
		}
		rows = append(rows, []string{
			r.Severity, strconv.Itoa(r.Alerts), respond, closeAfter,
			strconv.Itoa(r.RespondedInTime), strconv.Itoa(r.RespondedLate),
			strconv.Itoa(r.WaitingPastTarget), strconv.Itoa(r.WaitingWithinTarget),
			pctCell(r.RespondCompliancePct),
			strconv.Itoa(r.ClosedInTime), strconv.Itoa(r.ClosedLate),
			strconv.Itoa(r.OpenPastTarget), strconv.Itoa(r.OpenWithinTarget),
			pctCell(r.CloseCompliancePct),
		})
	}
	return rows
}

// slaCSVHeader names the SLA columns of the SOC CSV.
var slaCSVHeader = []string{
	"sla_severity", "sla_alerts", "sla_respond_target_seconds", "sla_close_target_seconds",
	"sla_responded_in_time", "sla_responded_late", "sla_waiting_past_target", "sla_waiting_within_target",
	"sla_respond_compliance_pct",
	"sla_closed_in_time", "sla_closed_late", "sla_open_past_target", "sla_open_within_target",
	"sla_close_compliance_pct",
}
