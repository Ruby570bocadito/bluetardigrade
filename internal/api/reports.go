// REP-1 report surfaces: the catalog (GET /api/reports) and the
// per-kind data endpoint (GET /api/reports/{kind}). Read-only GETs
// like every telemetry route; they gather windowed records from the
// store (full retention) or the in-memory rings (recent slice, carried
// honestly in the report envelope) and delegate every number to the
// pure builders in internal/report. CSV responses reuse the export
// endpoints' spreadsheet formula escaping (report.SafeCell).

package api

import (
	"context"
	"encoding/csv"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
	"github.com/Ruby570bocadito/bluetardigrade/internal/incident"
	"github.com/Ruby570bocadito/bluetardigrade/internal/lifecycle"
	"github.com/Ruby570bocadito/bluetardigrade/internal/report"
	"github.com/Ruby570bocadito/bluetardigrade/internal/store"
	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

// reportScanLimit is the per-request record cap: one windowed scan of
// up to 10k records aggregates in milliseconds and bounds a hostile
// request's cost; reports whose scan hits the cap say so (truncated).
const reportScanLimit = report.ScanCap

func (h *Hub) registerReports(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/reports", h.handleReportCatalog)
	mux.HandleFunc("GET /api/reports/{kind}", h.handleReport)
	// scheduled reports (reports_scheduled.go): the literal path wins
	// over {kind}; engine-wide, so never for a scoped account
	const what = "Los informes programados"
	mux.HandleFunc("GET /api/reports/scheduled", unscopedOnly(what, h.handleScheduledReports))
	mux.HandleFunc("GET /api/reports/scheduled/{name}", unscopedOnly(what, h.handleScheduledReportFile))
}

type reportCatalog struct {
	Reports []report.CatalogEntry `json:"reports"`
}

func (h *Hub) handleReportCatalog(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, reportCatalog{Reports: report.Catalog()})
}

// handleReport serves GET /api/reports/{kind}?window=&format=&id=.
// Unknown kinds answer 404 naming the valid ones; a bad window or
// format answers 400 with the accepted values; the incident kind
// requires ?id= and rejects a window (a case bundle is point in time).
func (h *Hub) handleReport(w http.ResponseWriter, r *http.Request) {
	kind := r.PathValue("kind")
	if kind != report.KindExecutive && kind != report.KindFleet &&
		kind != report.KindSoc && kind != report.KindIncident {
		http.Error(w, fmt.Sprintf("unknown report kind %q: use executive, incident, fleet or soc (see GET /api/reports)",
			kind), http.StatusNotFound)
		return
	}
	format := r.URL.Query().Get("format")
	switch format {
	case "", "json":
	case "csv":
	default:
		http.Error(w, "invalid format: use json or csv", http.StatusBadRequest)
		return
	}

	if kind == report.KindIncident {
		if win := r.URL.Query().Get("window"); win != "" {
			http.Error(w, "the incident report is a point-in-time bundle: window does not apply", http.StatusBadRequest)
			return
		}
		h.reportIncident(w, r, format)
		return
	}

	window, err := report.ParseWindow(kind, r.URL.Query().Get("window"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	generated := time.Now()
	switch kind {
	case report.KindExecutive:
		h.reportExecutive(w, r, window, generated, format)
	case report.KindFleet:
		h.reportFleet(w, r, window, generated, format)
	case report.KindSoc:
		h.reportSoc(w, r, window, generated, format)
	}
}

// windowedAlerts gathers the window's alerts with their triage overlay
// (the AlertInput the report builders consume). Store mode serves the
// full retention; ring mode serves the alert ring and reports the
// oldest record it still holds, so the consumer can see whether the
// window is actually covered. On a store failure the 500 is written
// and ok comes back false.
//
// A caller limited to host groups (scope.go) gets its machines only,
// here and in windowedEvents.
func (h *Hub) windowedAlerts(w http.ResponseWriter, r *http.Request, window report.Window) (rows []report.AlertInput, truncated bool, oldest string, ok bool) {
	rows, truncated, oldest, err := h.alertRows(r.Context(), scopeFrom(r), window)
	if err != nil {
		h.storeQueryError(w, err)
		return nil, false, "", false
	}
	return rows, truncated, oldest, true
}

// alertRows is windowedAlerts without the HTTP answer: the scheduled
// reports call it too, unscoped (nil).
func (h *Hub) alertRows(ctx context.Context, sc *scope, window report.Window) (rows []report.AlertInput, truncated bool, oldest string, err error) {
	h.mu.Lock()
	st := h.store
	ring := h.alerts
	h.mu.Unlock()

	if st == nil {
		rows = make([]report.AlertInput, 0, len(ring))
		oldestAt := time.Time{}
		for i := range ring {
			a := ring[i]
			ts, parsed := alertTimestamp(a)
			if !parsed || ts.Before(window.From) || ts.After(window.Until) || !sc.allows(a.Host) {
				continue
			}
			rows = append(rows, h.alertInput(a))
			if oldestAt.IsZero() || ts.Before(oldestAt) {
				oldestAt = ts
			}
		}
		if !oldestAt.IsZero() {
			oldest = oldestAt.UTC().Format(time.RFC3339Nano)
		}
		return rows, false, oldest, nil
	}
	q, err := h.scopeAlertQuery(ctx, sc, store.AlertQuery{
		Since: window.From, Until: window.Until, Limit: reportScanLimit,
	})
	if err != nil {
		return nil, false, "", err
	}
	got, err := st.QueryAlerts(q)
	if err != nil {
		return nil, false, "", err
	}
	rows = make([]report.AlertInput, 0, len(got))
	for _, a := range got {
		rows = append(rows, h.alertInput(a))
	}
	return rows, len(got) >= reportScanLimit, "", nil
}

// ringStartNote and storeStartNote name what DataFrom is in the
// coverage block.
const (
	ringStartNote    = "the engine start: the in-memory ring has dropped nothing since"
	ringOldestNote   = "the oldest record still in the in-memory ring, which drops the oldest ones when full"
	storeHorizonNote = "the earliest record the store still holds; older ones were pruned by -store-retention or predate the store"
)

// alertHoldings says what the alert source can vouch for: the store's
// reception horizon, or the ring's (the engine start until the ring
// first drops an alert, the oldest alert it holds after that), plus
// whether the triage history behind the alerts is whole.
func (h *Hub) alertHoldings(ctx context.Context, sc *scope) (report.Holdings, error) {
	h.mu.Lock()
	st := h.store
	ring := h.alerts
	dropped := h.alertsTotal > len(h.alerts)
	started := h.started
	lc := h.lifecycle
	h.mu.Unlock()

	var hold report.Holdings
	if st == nil {
		hold.Source = report.SourceRing
		hold.DataFrom, hold.DataFromNote = started.UTC(), ringStartNote
		for i, a := range ring {
			ts, ok := alertTimestamp(a)
			if !ok {
				continue
			}
			if i == 0 && dropped {
				hold.DataFrom, hold.DataFromNote = ts.UTC(), ringOldestNote
			}
			if sc.allows(a.Host) && (hold.OldestRecord.IsZero() || ts.Before(hold.OldestRecord)) {
				hold.OldestRecord = ts.UTC()
			}
		}
	} else {
		hold.Source = report.SourceStore
		q, err := h.scopeAlertQuery(ctx, sc, store.AlertQuery{})
		if err != nil {
			return hold, err
		}
		if at, ok, err := st.OldestAlert(ctx, q); err != nil {
			return hold, err
		} else if ok {
			hold.OldestRecord = at
		}
		if at, ok, err := st.FirstReceived(ctx); err != nil {
			return hold, err
		} else if ok {
			hold.DataFrom, hold.DataFromNote = at, storeHorizonNote
		}
	}
	switch {
	case lc.AtCap():
		hold.TriageCapped = true
		hold.TriageNote = fmt.Sprintf("the triage store is at its %d-record cap and drops its oldest records, so the answers to some older alerts may be gone", lifecycle.MaxEntries)
	case !lc.Persistent():
		hold.TriageFrom = started.UTC()
		hold.TriageNote = fmt.Sprintf("triage statuses live in memory only (-lifecycle is unset): answers recorded before the engine started at %s are lost",
			started.UTC().Format(time.RFC3339))
	}
	return hold, nil
}

// eventHoldings is alertHoldings for the event source of the fleet
// report (no triage).
func (h *Hub) eventHoldings(ctx context.Context, sc *scope) (report.Holdings, error) {
	h.mu.Lock()
	st := h.store
	ring := h.events
	// an empty host is not tallied, so a full ring counts as dropping
	dropped := h.ringDrops.events > 0 || len(h.events) >= maxEvents
	started := h.started
	h.mu.Unlock()

	var hold report.Holdings
	if st == nil {
		hold.Source = report.SourceRing
		hold.DataFrom, hold.DataFromNote = started.UTC(), ringStartNote
		for i, ev := range ring {
			if i == 0 && dropped {
				hold.DataFrom, hold.DataFromNote = ev.Timestamp.UTC(), ringOldestNote
			}
			if sc.allows(ev.Host) && (hold.OldestRecord.IsZero() || ev.Timestamp.Before(hold.OldestRecord)) {
				hold.OldestRecord = ev.Timestamp.UTC()
			}
		}
		return hold, nil
	}
	hold.Source = report.SourceStore
	q, err := h.scopeEventQuery(ctx, sc, store.EventQuery{})
	if err != nil {
		return hold, err
	}
	if at, ok, err := st.OldestEvent(ctx, q); err != nil {
		return hold, err
	} else if ok {
		hold.OldestRecord = at
	}
	if at, ok, err := st.FirstReceived(ctx); err != nil {
		return hold, err
	} else if ok {
		hold.DataFrom, hold.DataFromNote = at, storeHorizonNote
	}
	return hold, nil
}

// previousRows scans the window before window when the holdings reach
// back to it; nil otherwise (the builder then says why there is no
// comparison).
func (h *Hub) previousRows(ctx context.Context, sc *scope, window report.Window, hold report.Holdings) (*report.PreviousInputs, error) {
	p := report.PreviousWindow(window)
	if hold.DataFrom.IsZero() || hold.DataFrom.After(p.From) {
		return nil, nil
	}
	rows, truncated, _, err := h.alertRows(ctx, sc, p)
	if err != nil {
		return nil, err
	}
	return &report.PreviousInputs{Alerts: rows, Truncated: truncated}, nil
}

// windowedEvents gathers the window's events for aggregation (fleet
// coverage counts, noise). Same store/ring duality and the same 500
// path as the alerts.
func (h *Hub) windowedEvents(w http.ResponseWriter, r *http.Request, window report.Window, host string) (events []*model.Event, truncated bool, source string, ok bool) {
	sc := scopeFrom(r)
	h.mu.Lock()
	st := h.store
	ring := h.events
	h.mu.Unlock()
	host = strings.ToLower(strings.TrimSpace(host))

	if st == nil {
		out := make([]*model.Event, 0, len(ring))
		for _, ev := range ring {
			if ev.Timestamp.Before(window.From) || ev.Timestamp.After(window.Until) {
				continue
			}
			if host != "" && strings.ToLower(ev.Host) != host {
				continue
			}
			if !sc.allows(ev.Host) {
				continue
			}
			out = append(out, ev)
		}
		return out, false, report.SourceRing, true
	}
	q, err := h.scopeEventQuery(r.Context(), sc, store.EventQuery{
		Since: window.From, Until: window.Until, Limit: reportScanLimit,
	})
	if err != nil {
		h.storeQueryError(w, err)
		return nil, false, "", false
	}
	got, err := st.QueryEvents(q)
	if err != nil {
		h.storeQueryError(w, err)
		return nil, false, "", false
	}
	// The truncated flag belongs to the SCAN, not to the filtered
	// set: narrowing by host first would report truncated=false when
	// the host's records simply fell beyond the cap — a report that
	// silently undercounts while claiming the whole window.
	truncated = len(got) >= reportScanLimit
	if host != "" {
		filtered := make([]*model.Event, 0, len(got))
		for _, ev := range got {
			if strings.ToLower(ev.Host) == host {
				filtered = append(filtered, ev)
			}
		}
		got = filtered
	}
	return got, truncated, report.SourceStore, true
}

// alertInput flattens one alert plus its lifecycle overlay.
func (h *Hub) alertInput(a alert.Alert) report.AlertInput {
	v := h.withLifecycle(a)
	return report.AlertInput{
		ID:        a.ID,
		RuleID:    a.RuleID,
		RuleName:  a.RuleName,
		Severity:  strings.ToLower(a.Severity),
		Host:      a.Host,
		EventType: a.EventType,
		Timestamp: a.Timestamp,
		Summary:   a.Summary,
		Tags:      a.Tags,
		Status:    v.Status,
		Decision:  v.Decision,
		StatusAt:  v.StatusAt,
		StatusBy:  v.StatusBy,

		FirstResponseAt: v.FirstResponseAt,
		ClosedAt:        v.ClosedAt,
	}
}

// reportExecutive builds the executive summary.
func (h *Hub) reportExecutive(w http.ResponseWriter, r *http.Request, window report.Window, generated time.Time, format string) {
	e, err := h.executiveFor(r.Context(), scopeFrom(r), window, generated)
	if err != nil {
		h.storeQueryError(w, err)
		return
	}
	writeReport(w, format, e.Kind, e, e.CSV())
}

// ExecutiveReport builds the executive summary of window over the whole
// engine (no host-group scope), exactly as GET /api/reports/executive
// would: the scheduled reports call it.
func (h *Hub) ExecutiveReport(ctx context.Context, window report.Window, generated time.Time) (report.Executive, error) {
	return h.executiveFor(ctx, nil, window, generated)
}

// executiveFor gathers and builds the executive summary for a caller.
// Incidents and the fleet snapshot are read outside the data lock: both
// stores take their own locking.
func (h *Hub) executiveFor(ctx context.Context, sc *scope, window report.Window, generated time.Time) (report.Executive, error) {
	rows, truncated, oldest, err := h.alertRows(ctx, sc, window)
	if err != nil {
		return report.Executive{}, err
	}
	hold, err := h.alertHoldings(ctx, sc)
	if err != nil {
		return report.Executive{}, err
	}
	prev, err := h.previousRows(ctx, sc, window, hold)
	if err != nil {
		return report.Executive{}, err
	}
	incStore := h.incidentStore()
	incidents := sc.visibleIncidents(incStore.List())
	open, _ := incStore.Counts()
	if sc != nil {
		open = 0
		for _, inc := range incidents {
			if inc.Status != incident.StatusClosed {
				open++
			}
		}
	}
	enabled, fleetHosts := h.fleetSnapshot(sc)
	return report.BuildExecutive(report.ExecutiveInputs{
		Alerts:          rows,
		Truncated:       truncated,
		OldestRecord:    oldest,
		Source:          h.dataSource(),
		Incidents:       mapIncidentTimes(incidents),
		IncidentOpen:    open,
		IncidentPersist: incStore.Persistent(),
		FleetEnabled:    enabled,
		FleetHosts:      fleetHosts,
		SLA:             h.slaPolicy(),
		Holdings:        hold,
		Previous:        prev,
	}, window, generated), nil
}

// reportFleet builds the coverage report: tracker snapshot plus the
// windowed per-host event counts from one scan.
func (h *Hub) reportFleet(w http.ResponseWriter, r *http.Request, window report.Window, generated time.Time, format string) {
	events, truncated, source, ok := h.windowedEvents(w, r, window, "")
	if !ok {
		return
	}
	hold, err := h.eventHoldings(r.Context(), scopeFrom(r))
	if err != nil {
		h.storeQueryError(w, err)
		return
	}
	counts := map[string]int{}
	for _, ev := range events {
		counts[ev.Host]++
	}
	enabled, hosts := h.fleetSnapshot(scopeFrom(r))
	f := report.BuildFleetCoverage(report.FleetInputs{
		Enabled:        enabled,
		Hosts:          hosts,
		EventsInWindow: counts,
		Source:         source,
		Truncated:      truncated,
		Holdings:       hold,
	}, window, generated)
	writeReport(w, format, f.Kind, f, f.CSV())
}

// reportSoc builds the triage-throughput report from the windowed
// alerts and the lifecycle entries (the store's latest action per
// alert; the builder documents that bound).
func (h *Hub) reportSoc(w http.ResponseWriter, r *http.Request, window report.Window, generated time.Time, format string) {
	rows, truncated, _, ok := h.windowedAlerts(w, r, window)
	if !ok {
		return
	}
	hold, err := h.alertHoldings(r.Context(), scopeFrom(r))
	if err != nil {
		h.storeQueryError(w, err)
		return
	}
	prev, err := h.previousRows(r.Context(), scopeFrom(r), window, hold)
	if err != nil {
		h.storeQueryError(w, err)
		return
	}
	// a scoped caller counts the triage of its own alerts only: those of
	// the window, the ones it can name
	var inScope map[string]bool
	if scopeFrom(r) != nil {
		inScope = make(map[string]bool, len(rows))
		for _, a := range rows {
			inScope[a.ID] = true
		}
	}
	entries := h.lifecycle.List()
	lc := make([]report.LifecycleEvent, 0, len(entries))
	for _, e := range entries {
		if inScope != nil && !inScope[e.AlertID] {
			continue
		}
		lc = append(lc, report.LifecycleEvent{AlertID: e.AlertID, Status: string(e.Status), At: e.At, By: e.By})
	}
	s := report.BuildSocActivity(report.SocInputs{
		Alerts: rows, Lifecycle: lc,
		Source: h.dataSource(), Truncated: truncated,
		SLA: h.slaPolicy(), Holdings: hold, Previous: prev,
	}, window, generated)
	writeReport(w, format, s.Kind, s, s.CSV())
}

// reportIncident bundles one case: the record, its timeline and the
// triage overlay of every alert it groups. Alert ids the engine can
// no longer resolve (ring eviction, retention) stay listed with
// found:false — the case history never hides what it grouped.
func (h *Hub) reportIncident(w http.ResponseWriter, r *http.Request, format string) {
	id := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("id")))
	if !incident.ValidID(id) {
		http.Error(w, "missing or malformed id: an incident id is 16 hex characters", http.StatusBadRequest)
		return
	}
	incStore := h.incidentStore()
	inc, err := incStore.Get(id)
	if err == nil && !scopeFrom(r).seesIncident(inc) {
		err = incident.ErrNotFound
	}
	if err != nil {
		if err == incident.ErrNotFound {
			http.Error(w, "no such incident: "+id, http.StatusNotFound)
			return
		}
		http.Error(w, "incident lookup failed (see engine log)", http.StatusInternalServerError)
		return
	}

	// Index the resolvable alerts once: the ring always, the store's
	// full history when attached (one scan instead of one query per id).
	byID := map[string]alert.Alert{}
	h.mu.Lock()
	for _, a := range h.alerts {
		byID[a.ID] = a
	}
	h.mu.Unlock()
	if st := h.storeOrNil(); st != nil {
		got, err := st.QueryAlerts(store.AlertQuery{Limit: reportScanLimit})
		if err != nil {
			h.storeQueryError(w, err)
			return
		}
		for _, a := range got {
			byID[a.ID] = a
		}
	}

	rows := make([]report.IncidentAlert, 0, len(inc.AlertIDs))
	sc := scopeFrom(r)
	for _, aid := range inc.AlertIDs {
		if a, found := byID[aid]; found && sc.allows(a.Host) {
			rows = append(rows, report.IncidentAlert{AlertInput: h.alertInput(a), Found: true})
			continue
		}
		missing := report.AlertInput{ID: aid, Status: "new"}
		if e, ok := h.lifecycle.Get(aid); ok {
			missing.Status = string(e.Status)
			missing.StatusAt = e.At
			missing.StatusBy = e.By
			missing.FirstResponseAt = e.FirstResponseAt
			missing.ClosedAt = e.ClosedAt
		}
		rows = append(rows, report.IncidentAlert{AlertInput: missing, Found: false})
	}
	timeline := make([]report.IncidentEntry, 0, len(inc.Timeline))
	for _, e := range inc.Timeline {
		timeline = append(timeline, report.IncidentEntry{At: e.At, By: e.By, Kind: e.Kind, Text: e.Text})
	}
	rep := report.BuildIncident(report.IncidentInputs{
		Case: report.IncidentCase{
			ID:        inc.ID,
			Title:     inc.Title,
			Summary:   inc.Summary,
			Severity:  inc.Severity,
			Status:    string(inc.Status),
			Owner:     inc.Owner,
			Hosts:     inc.Hosts,
			CreatedAt: inc.CreatedAt,
			UpdatedAt: inc.UpdatedAt,
			ClosedAt:  inc.ClosedAt,
		},
		Timeline: timeline,
		Alerts:   rows,
	}, time.Now())
	writeReport(w, format, rep.Kind, rep, rep.CSV())
}

// ------------------------------------------------------------- shared

// dataSource is the record-source label of the alert-backed reports
// (executive, soc): store when attached, ring otherwise.
func (h *Hub) dataSource() string {
	if h.storeOrNil() != nil {
		return report.SourceStore
	}
	return report.SourceRing
}

// alertTimestamp parses an alert's RFC 3339 stamp; ok false marks an
// unreadable timestamp (with a window set, such a record cannot prove
// membership and stays excluded — the export endpoints' standard).
func alertTimestamp(a alert.Alert) (time.Time, bool) {
	t, err := time.Parse(time.RFC3339Nano, a.Timestamp)
	if err != nil {
		return time.Time{}, false
	}
	return t, true
}

// fleetSnapshot copies the tracker view the reports run on.
//
// A caller limited to host groups gets its machines only.
func (h *Hub) fleetSnapshot(sc *scope) (bool, []report.FleetHostInput) {
	h.mu.Lock()
	t := h.fleet
	h.mu.Unlock()
	if t == nil {
		return false, nil
	}
	snap := t.Snapshot(time.Now())
	out := make([]report.FleetHostInput, 0, len(snap))
	for _, host := range snap {
		if !sc.allows(host.Host) {
			continue
		}
		version := ""
		if host.Sensor != nil {
			version = host.Sensor.Version
		}
		out = append(out, report.FleetHostInput{
			Host:          host.Host,
			Status:        host.Status,
			FirstSeen:     host.FirstSeen,
			LastSeen:      host.LastSeen,
			LastEventType: host.LastEventType,
			Events:        host.Events,
			SensorVersion: version,
			Identity:      host.Identity,
		})
	}
	return true, out
}

func (h *Hub) storeOrNil() *store.Store {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.store
}

func mapIncidentTimes(incidents []incident.Incident) []report.IncidentTimes {
	out := make([]report.IncidentTimes, 0, len(incidents))
	for _, inc := range incidents {
		out = append(out, report.IncidentTimes{CreatedAt: inc.CreatedAt, ClosedAt: inc.ClosedAt})
	}
	return out
}

// writeReport answers JSON (default) or CSV. The CSV filename carries
// the kind and a UTC stamp, same convention as the export endpoints.
func writeReport(w http.ResponseWriter, format, kind string, data any, table report.Tabular) {
	if format != "csv" {
		writeJSON(w, data)
		return
	}
	stamp := time.Now().UTC().Format("20060102-150405")
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition",
		fmt.Sprintf("attachment; filename=%s-%s.csv", kind, stamp))
	cw := csv.NewWriter(w)
	_ = cw.Write(escapedRow(table.Header))
	for _, row := range table.Rows {
		_ = cw.Write(escapedRow(row))
	}
	cw.Flush()
}

// escapedRow applies the spreadsheet formula escaping cell by cell.
func escapedRow(row []string) []string {
	out := make([]string, len(row))
	for i, cell := range row {
		out[i] = report.SafeCell(cell)
	}
	return out
}
