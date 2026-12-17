package report

import (
	"fmt"
	"time"
)

// Holdings is what a data source can vouch for, gathered by the API
// layer before a report is built: where its continuous record starts
// and whether the triage history of its alerts is whole. Builders turn
// it into the Coverage block of a report and into the availability of
// the previous-period comparison, so neither ever presents partial data
// as complete.
type Holdings struct {
	Source string // store | ring

	// OldestRecord is the oldest record the source holds for the
	// caller (zero: it holds none).
	OldestRecord time.Time
	// DataFrom is the instant from which the source holds every record
	// it received (zero: it vouches for nothing yet). DataFromNote says
	// what that instant is, in words.
	DataFrom     time.Time
	DataFromNote string

	// TriageFrom is the instant from which the triage records of the
	// alerts are whole (zero: no limit): the engine start when the
	// lifecycle lives in memory only. TriageCapped reports a lifecycle
	// store at its record cap, which has been dropping its oldest
	// records. TriageNote explains either.
	TriageFrom   time.Time
	TriageCapped bool
	TriageNote   string
}

// Causes name, for a program, why a window is not covered or a
// comparison is not made: the reason fields say it in words, the cause
// fields let a console say it in its own language.
const (
	CauseNoRecords         = "no_records"         // the source holds nothing yet
	CauseDataStartsLater   = "data_starts_later"  // data_from is after the window start
	CauseCurrentTruncated  = "current_truncated"  // the report's own scan hit the cap
	CausePreviousTruncated = "previous_truncated" // the previous window's scan hit the cap
	CauseNotRead           = "not_read"           // the previous window was not scanned
	CauseTriageMemoryOnly  = "triage_memory_only" // memory-only lifecycle restarted inside the window
	CauseTriageCapped      = "triage_capped"      // lifecycle store at its record cap
)

// Coverage is the honesty block of a window report: how far back the
// data really reaches and whether that covers the window.
type Coverage struct {
	Source       string `json:"source"`                  // store | ring
	OldestRecord string `json:"oldest_record,omitempty"` // RFC 3339: the oldest record held (absent: none)
	DataFrom     string `json:"data_from,omitempty"`     // RFC 3339: every record since then is held (absent: nothing vouched for)
	// Complete is true only when DataFrom is at or before the window
	// start; Reason and Cause say why not otherwise.
	Complete bool   `json:"complete"`
	Reason   string `json:"reason,omitempty"`
	Cause    string `json:"cause,omitempty"` // no_records | data_starts_later
	// TriageComplete (alert reports only) is false when the triage
	// history of some of the window's alerts may be lost, which makes
	// response times and SLA figures partial; TriageReason and
	// TriageCause say why.
	TriageComplete *bool  `json:"triage_complete,omitempty"`
	TriageReason   string `json:"triage_reason,omitempty"`
	TriageCause    string `json:"triage_cause,omitempty"` // triage_memory_only | triage_capped
}

func stampOf(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339Nano)
}

// covers reports whether the source holds every record since from.
func (h Holdings) covers(from time.Time) bool {
	return !h.DataFrom.IsZero() && !h.DataFrom.After(from)
}

// gap explains why the source does not reach back to from.
func (h Holdings) gap(from time.Time, what string) (cause, reason string) {
	if h.DataFrom.IsZero() {
		return CauseNoRecords, fmt.Sprintf("the %s holds no records yet, so nothing before now can be vouched for", h.Source)
	}
	return CauseDataStartsLater, fmt.Sprintf("the %s holds records from %s only (%s); %s starts at %s",
		h.Source, stampOf(h.DataFrom), h.DataFromNote, what, stampOf(from))
}

// triageCovers reports whether the triage records of alerts raised
// since from are whole, and why not.
func (h Holdings) triageCovers(from time.Time) (ok bool, cause, reason string) {
	if h.TriageCapped {
		return false, CauseTriageCapped, h.TriageNote
	}
	if !h.TriageFrom.IsZero() && h.TriageFrom.After(from) {
		return false, CauseTriageMemoryOnly, h.TriageNote
	}
	return true, "", ""
}

// Coverage renders the block for window w; triage adds the triage
// fields (alert reports).
func (h Holdings) Coverage(w Window, triage bool) Coverage {
	c := Coverage{
		Source:       h.Source,
		OldestRecord: stampOf(h.OldestRecord),
		DataFrom:     stampOf(h.DataFrom),
		Complete:     h.covers(w.From),
	}
	if !c.Complete {
		c.Cause, c.Reason = h.gap(w.From, "the window")
	}
	if triage {
		ok, cause, why := h.triageCovers(w.From)
		c.TriageComplete = &ok
		c.TriageCause, c.TriageReason = cause, why
	}
	return c
}

// PreviousWindow is the window immediately before w, of the same
// length. Its Until is w.From, but the previous period is half-open:
// a record exactly at w.From belongs to w, never to both.
func PreviousWindow(w Window) Window {
	d := w.Until.Sub(w.From)
	return Window{Preset: w.Preset, From: w.From.Add(-d), Until: w.From}
}

// PreviousInputs is the record set of the previous window, as the API
// layer scanned it.
type PreviousInputs struct {
	Alerts    []AlertInput
	Truncated bool
}

// previousAvailability decides whether a comparison with the previous
// window can be honest: the source must hold all of it, the triage of
// its alerts must be whole, and neither scan may have hit its cap.
// Cause and reason are empty when it is available.
func previousAvailability(h Holdings, p Window, prev *PreviousInputs, currentTruncated bool) (cause, reason string) {
	switch {
	case !h.covers(p.From):
		return h.gap(p.From, "the previous window")
	case currentTruncated:
		return CauseCurrentTruncated, fmt.Sprintf("this window's scan reached its %d-record cap, so its own figures are partial and a comparison would be too", ScanCap)
	case prev == nil:
		return CauseNotRead, "the previous window was not read"
	case prev.Truncated:
		return CausePreviousTruncated, fmt.Sprintf("the previous window holds more than the %d records one scan reads, so its figures would be partial", ScanCap)
	}
	if ok, cause, why := h.triageCovers(p.From); !ok {
		return cause, why
	}
	return "", ""
}

// inPrevious is the half-open membership of the previous window.
func inPrevious(ts time.Time, p Window) bool {
	return !ts.Before(p.From) && ts.Before(p.Until)
}

// previousAlerts keeps the alerts that belong to the previous window.
func previousAlerts(alerts []AlertInput, p Window) []AlertInput {
	out := make([]AlertInput, 0, len(alerts))
	for _, a := range alerts {
		if ts, ok := a.Time(); ok && inPrevious(ts, p) {
			out = append(out, a)
		}
	}
	return out
}

// ScanCap is the per-request record cap of the API layer's scans; the
// reports name it when a truncated scan rules out a comparison.
const ScanCap = 10000
