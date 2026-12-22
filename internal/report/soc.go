package report

import (
	"math"
	"sort"
	"strconv"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/sla"
)

// SocActivity is the REP-1 triage-throughput report: how much the
// engine raised, how fast operators picked it up and closed it, and
// who acted. It reads the lifecycle overlay, whose store keeps the
// LATEST entry per alert (a single Set replaces the previous one), so
// the means and the operator counts describe the latest action of each
// alert, not a full audit history — the report says what the store
// knows, nothing more. Without triage activity the report is zeros.
//
// The SLA section is the exception that does not depend on the latest
// action: it measures each alert with the response pair the store keeps
// across writes (first_response_at, closed_at), so an alert answered
// and later closed counts its real response time. The older timing
// fields keep their documented latest-status meaning.
type SocActivity struct {
	Kind        string    `json:"kind"`         // "soc"
	GeneratedAt time.Time `json:"generated_at"` // UTC
	Window      Window    `json:"window"`
	Source      string    `json:"source"`
	Truncated   bool      `json:"truncated"`
	Created     int       `json:"created"` // alerts raised inside the window

	// Backlog is the CURRENT triage state of the alerts the window
	// created (new plus acknowledged are still open work).
	Backlog SocBacklog `json:"backlog"`

	// Mean handling time over the window's alerts whose LATEST status
	// is acknowledged/closed, in seconds from the alert timestamp to
	// the status timestamp; 0 means no alert reached that state.
	MeanTimeToAckSeconds   float64 `json:"mean_time_to_ack_seconds"`
	MeanTimeToCloseSeconds float64 `json:"mean_time_to_close_seconds"`
	// The same handling times as a distribution: a mean over a handful
	// of alerts swings with one old case, so the report also gives the
	// median, the 90th percentile and how many alerts they rest on.
	TimeToAck   SocTiming `json:"time_to_ack"`
	TimeToClose SocTiming `json:"time_to_close"`

	Days       []SocDay       `json:"days"`        // one row per UTC day that had activity
	ByOperator map[string]int `json:"by_operator"` // status_by -> latest triage actions inside the window

	// SLA measures the window's alerts against the triage service
	// levels (see SLASection).
	SLA SLASection `json:"sla"`

	// Coverage says how far back the data reaches and whether that
	// covers the window; Previous holds the same key figures for the
	// window before, or why no honest comparison exists.
	Coverage Coverage    `json:"coverage"`
	Previous SocPrevious `json:"previous"`
}

// SocPrevious is the window immediately before the report's, of the
// same length. Figures is present only when Available: a comparison the
// data cannot support is not made, and Reason says why.
type SocPrevious struct {
	Available bool        `json:"available"`
	Reason    string      `json:"reason,omitempty"`
	Cause     string      `json:"cause,omitempty"` // see the Cause constants
	Window    Window      `json:"window"`
	Figures   *SocFigures `json:"figures,omitempty"`
}

// SocFigures are the key figures of a SOC window, computed exactly as
// the report's own: created, time_to_ack and time_to_close (latest
// status), and the overall SLA row with its breached count, judged as of
// the report's generation like the current window.
type SocFigures struct {
	Created     int       `json:"created"`
	TimeToAck   SocTiming `json:"time_to_ack"`
	TimeToClose SocTiming `json:"time_to_close"`
	SLA         SLARow    `json:"sla"`
	Breached    int       `json:"breached"`
}

// SocTiming is the distribution of one handling time, in seconds, over
// the window's alerts that reached that state. Percentiles use the
// nearest rank, so every value is a time an alert really took. Zero
// samples means no alert reached the state and every figure is 0.
type SocTiming struct {
	Samples       int     `json:"samples"`
	MeanSeconds   float64 `json:"mean_seconds"`
	MedianSeconds float64 `json:"median_seconds"`
	P90Seconds    float64 `json:"p90_seconds"`
}

// timing builds a SocTiming from raw samples (sorted in place).
func timing(samples []float64) SocTiming {
	n := len(samples)
	if n == 0 {
		return SocTiming{}
	}
	sort.Float64s(samples)
	total := 0.0
	for _, s := range samples {
		total += s
	}
	rank := func(p float64) float64 {
		i := int(math.Ceil(p*float64(n))) - 1
		if i < 0 {
			i = 0
		}
		return samples[i]
	}
	return SocTiming{Samples: n, MeanSeconds: total / float64(n), MedianSeconds: rank(0.5), P90Seconds: rank(0.9)}
}

// SocBacklog mirrors the current status counts of the window's alerts.
type SocBacklog struct {
	New          int `json:"new"`
	Acknowledged int `json:"acknowledged"`
	Closed       int `json:"closed"`
}

// SocDay is one UTC day bucket. Acknowledged/Closed count the triage
// actions that HAPPENED that day (the entry timestamp), regardless of
// when the alert was raised — what a daily review reads.
type SocDay struct {
	Day          string `json:"day"` // 2026-10-04
	Created      int    `json:"created"`
	Acknowledged int    `json:"acknowledged"`
	Closed       int    `json:"closed"`
}

// LifecycleEvent is one triage action the API layer forwards from the
// lifecycle store (List): the latest entry of each alerted id.
type LifecycleEvent struct {
	AlertID string
	Status  string // new | acknowledged | closed (new = reopened)
	At      string // RFC 3339
	By      string
}

// SocInputs gathers the windowed alerts plus the lifecycle actions.
// SLA is the policy the section measures against (zero value: the
// defaults). Holdings is what the source vouches for and Previous the
// scan of the window before (nil when the holdings do not reach it).
type SocInputs struct {
	Alerts    []AlertInput
	Lifecycle []LifecycleEvent
	Source    string
	Truncated bool
	SLA       sla.Policy
	Holdings  Holdings
	Previous  *PreviousInputs
}

// BuildSocActivity buckets creation by UTC day and handling times from
// the alert timestamp to the status timestamp. A skewed clock must not
// poison the means: a negative elapsed time counts as zero.
func BuildSocActivity(in SocInputs, w Window, generated time.Time) SocActivity {
	out := SocActivity{
		Kind:        KindSoc,
		GeneratedAt: generated.UTC(),
		Window:      w,
		Source:      in.Source,
		Truncated:   in.Truncated,
		ByOperator:  map[string]int{},
	}
	var windowed []AlertInput

	// Triage actions inside the window drive the day buckets and the
	// operator tally; reopens (status "new") are not work done.
	for _, ev := range in.Lifecycle {
		at, err := time.Parse(time.RFC3339Nano, ev.At)
		if err != nil || at.Before(w.From) || at.After(w.Until) {
			continue
		}
		switch ev.Status {
		case "acknowledged":
			out.day(at).Acknowledged++
		case "closed":
			out.day(at).Closed++
		default:
			continue
		}
		if ev.By != "" {
			out.ByOperator[ev.By]++
		}
	}

	for _, a := range in.Alerts {
		ts, ok := a.Time()
		if !ok || ts.Before(w.From) || ts.After(w.Until) {
			continue
		}
		out.Created++
		out.day(ts).Created++
		switch a.Status {
		case "acknowledged":
			out.Backlog.Acknowledged++
		case "closed":
			out.Backlog.Closed++
		default:
			out.Backlog.New++
		}
		windowed = append(windowed, a)
	}
	ackSamples, closeSamples := handlingSamples(windowed)
	out.MeanTimeToAckSeconds = mean(ackSamples)
	out.MeanTimeToCloseSeconds = mean(closeSamples)
	out.TimeToAck = timing(ackSamples)
	out.TimeToClose = timing(closeSamples)
	sort.Slice(out.Days, func(i, j int) bool { return out.Days[i].Day < out.Days[j].Day })
	out.SLA = buildSLA(windowed, w, in.SLA, generated)
	out.Coverage = in.Holdings.Coverage(w, true)
	out.Previous = buildSocPrevious(in, w, generated)
	return out
}

// buildSocPrevious computes the previous window's key figures when the
// data supports a comparison.
func buildSocPrevious(in SocInputs, w Window, generated time.Time) SocPrevious {
	p := PreviousWindow(w)
	out := SocPrevious{Window: p}
	if cause, why := previousAvailability(in.Holdings, p, in.Previous, in.Truncated); cause != "" {
		out.Cause, out.Reason = cause, why
		return out
	}
	alerts := previousAlerts(in.Previous.Alerts, p)
	ack, closed := handlingSamples(alerts)
	sec := buildSLA(alerts, p, in.SLA, generated)
	out.Available = true
	out.Figures = &SocFigures{
		Created:     len(alerts),
		TimeToAck:   timing(ack),
		TimeToClose: timing(closed),
		SLA:         sec.Overall,
		Breached:    sec.Breached,
	}
	return out
}

// handlingSamples returns the handling times of alerts whose membership
// is already decided, in seconds from the alert timestamp to the
// timestamp of its LATEST status (acknowledged or closed), clamped at 0
// so a skewed clock cannot poison the figures.
func handlingSamples(alerts []AlertInput) (ack, closed []float64) {
	for _, a := range alerts {
		ts, ok := a.Time()
		if !ok || a.StatusAt == "" {
			continue
		}
		st, err := time.Parse(time.RFC3339Nano, a.StatusAt)
		if err != nil {
			continue
		}
		secs := st.Sub(ts).Seconds()
		if secs < 0 {
			secs = 0
		}
		switch a.Status {
		case "acknowledged":
			ack = append(ack, secs)
		case "closed":
			closed = append(closed, secs)
		}
	}
	return ack, closed
}

// mean of samples in their own order (0 without samples).
func mean(samples []float64) float64 {
	if len(samples) == 0 {
		return 0
	}
	total := 0.0
	for _, s := range samples {
		total += s
	}
	return total / float64(len(samples))
}

func (s *SocActivity) day(ts time.Time) *SocDay {
	d := ts.UTC().Format("2006-01-02")
	for i := range s.Days {
		if s.Days[i].Day == d {
			return &s.Days[i]
		}
	}
	s.Days = append(s.Days, SocDay{Day: d})
	return &s.Days[len(s.Days)-1]
}

// CSV flattens the activity into one rectangular table: one row per
// UTC day in the first four columns (unchanged since the report
// began), then the SLA rows — one per severity plus "all" — in the sla_
// columns appended after them. A day row leaves the sla_ columns
// empty and an SLA row leaves the day columns empty, so positional
// readers of the first four columns keep working and a strict CSV
// reader sees the same number of fields on every line.
func (s SocActivity) CSV() Tabular {
	dayCols := []string{"day", "created", "acknowledged", "closed"}
	header := append(append([]string{}, dayCols...), slaCSVHeader...)
	blankSLA := make([]string, len(slaCSVHeader))
	blankDay := make([]string, len(dayCols))
	slaRows := s.SLA.csvRows()
	rows := make([][]string, 0, len(s.Days)+len(slaRows))
	for _, d := range s.Days {
		row := []string{
			d.Day,
			strconv.Itoa(d.Created),
			strconv.Itoa(d.Acknowledged),
			strconv.Itoa(d.Closed),
		}
		rows = append(rows, append(row, blankSLA...))
	}
	for _, r := range slaRows {
		rows = append(rows, append(append([]string{}, blankDay...), r...))
	}
	return Tabular{Header: header, Rows: rows}
}
