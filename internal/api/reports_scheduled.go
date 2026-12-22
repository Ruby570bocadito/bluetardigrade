// Scheduled reports (REP-2): the read side of the executive reports the
// engine writes on -report-schedule. Two GETs registered next to the
// other report routes, behind the same bearer gate:
//
//	GET /api/reports/scheduled         the schedule, its next run and the
//	                                   files written, newest first
//	GET /api/reports/scheduled/{name}  one file, as an attachment, with
//	                                   its sha256 in X-SF-SHA256
//
// Only files the scheduler wrote are served: the name must follow its
// strict pattern and be recorded in the audit log, the path never leaves
// the report directory, and a file whose bytes no longer match the hash
// recorded when it was written is refused (409) rather than passed off
// as the report. A scheduled report covers the whole engine, so an
// account limited to host groups gets 403, like the other engine-wide
// surfaces. While scheduling is off and the directory holds no report
// both answer 501 with the arming hint.

package api

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"path/filepath"
	"strconv"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/reportsched"
)

// scheduledOffHint is the 501 body: how to turn scheduled reports on.
const scheduledOffHint = "scheduled reports are off and the report directory holds none: start the engine with -report-schedule daily@HH:MM or weekly@mon@HH:MM (and -report-dir)"

// SetReportScheduler wires the scheduler the routes read (its schedule,
// next run and directory). A scheduler whose schedule is off still
// serves the reports earlier runs left in its directory.
func (h *Hub) SetReportScheduler(s *reportsched.Scheduler) {
	h.mu.Lock()
	h.reportSched = s
	h.mu.Unlock()
}

func (h *Hub) reportScheduler() *reportsched.Scheduler {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.reportSched
}

// scheduledReports is the GET /api/reports/scheduled body.
type scheduledReports struct {
	Schedule      string                 `json:"schedule"`           // off | daily@HH:MM | weekly@day@HH:MM
	NextRun       string                 `json:"next_run,omitempty"` // RFC 3339 in the engine's local time; absent while off
	DirConfigured bool                   `json:"dir_configured"`
	Files         []reportsched.FileInfo `json:"files"`
	Truncated     bool                   `json:"truncated"` // more files than one listing returns
}

// handleScheduledReports serves GET /api/reports/scheduled.
func (h *Hub) handleScheduledReports(w http.ResponseWriter, _ *http.Request) {
	s := h.reportScheduler()
	if s == nil {
		writeErr(w, http.StatusNotImplemented, scheduledOffHint)
		return
	}
	files, truncated, err := reportsched.List(s.Dir(), reportsched.MaxListed)
	if err != nil {
		log.Printf("[API] scheduled reports: listing %s failed: %v", oneLine(s.Dir()), err)
		writeErr(w, http.StatusInternalServerError, "the report directory could not be read (see engine log)")
		return
	}
	if s.Spec().Off() && len(files) == 0 {
		writeErr(w, http.StatusNotImplemented, scheduledOffHint)
		return
	}
	out := scheduledReports{Schedule: s.Spec().String(), DirConfigured: s.Dir() != "", Files: files, Truncated: truncated}
	if next, ok := s.NextRun(); ok {
		out.NextRun = next.Format(time.RFC3339)
	}
	writeJSON(w, out)
}

// handleScheduledReportFile serves GET /api/reports/scheduled/{name}.
func (h *Hub) handleScheduledReportFile(w http.ResponseWriter, r *http.Request) {
	s := h.reportScheduler()
	if s == nil {
		writeErr(w, http.StatusNotImplemented, scheduledOffHint)
		return
	}
	name := r.PathValue("name")
	data, sum, err := reportsched.Open(s.Dir(), name)
	switch {
	case errors.Is(err, reportsched.ErrUnknown):
		if s.Spec().Off() {
			if files, _, lerr := reportsched.List(s.Dir(), 1); lerr == nil && len(files) == 0 {
				writeErr(w, http.StatusNotImplemented, scheduledOffHint)
				return
			}
		}
		writeErr(w, http.StatusNotFound, "no scheduled report by that name (see GET /api/reports/scheduled)")
		return
	case errors.Is(err, reportsched.ErrAltered):
		log.Printf("[API] scheduled report %s REFUSED: its bytes (sha256 %s) no longer match the hash recorded when it was written", oneLine(name), sum)
		writeErr(w, http.StatusConflict, "the file no longer matches the hash recorded when the scheduler wrote it; it is not served")
		return
	case err != nil:
		log.Printf("[API] scheduled report %s: %v", oneLine(name), err)
		writeErr(w, http.StatusInternalServerError, "the scheduled report could not be read (see engine log)")
		return
	}
	ctype := "application/json"
	if filepath.Ext(name) == ".md" {
		ctype = "text/markdown; charset=utf-8"
	}
	hdr := w.Header()
	hdr.Set("Content-Type", ctype)
	hdr.Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", name))
	hdr.Set("Content-Length", strconv.Itoa(len(data)))
	hdr.Set("Cache-Control", "no-store")
	hdr.Set("X-SF-SHA256", sum)
	_, _ = w.Write(data)
}
