package reportsched

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/notify"
	"github.com/Ruby570bocadito/bluetardigrade/internal/report"
)

// ConsolePath is where the console shows the executive report; the
// notification links to it under the configured console address.
const ConsolePath = "/informes?vista=ejecutivo"

// missGrace is how late a due time may still run: a wake-up a few
// minutes late (a busy host, a short suspension) still produces the
// report, a due time found hours in the past is skipped, not backfilled.
const missGrace = 10 * time.Minute

// maxSleep bounds each wait between two looks at the wall clock, so a
// system suspension or a clock change is noticed within a minute.
const maxSleep = time.Minute

// BuildFunc builds the executive summary of a window, generated at a
// given instant (the API hub's ExecutiveReport).
type BuildFunc func(ctx context.Context, w report.Window, generated time.Time) (report.Executive, error)

// Notifier is the part of the notification channels a run uses.
type Notifier interface {
	Send(ctx context.Context, m notify.Message) []notify.Result
	ConsoleURL() string
	Summary() []string
}

// Config wires a Scheduler.
type Config struct {
	Spec   Spec
	Dir    string    // where the reports and the audit log live
	Build  BuildFunc // required when the schedule is on
	Notify Notifier  // nil: no channels
	Logf   func(format string, args ...any)
	// Location is the time zone of the schedule and of the file names
	// (nil: the engine's local time); Now is the clock (nil: time.Now).
	Location *time.Location
	Now      func() time.Time
}

// Scheduler runs the scheduled report and answers what the API asks
// about it. A Scheduler whose spec is off still names its directory, so
// the reports written by earlier runs stay downloadable.
type Scheduler struct {
	cfg      Config
	maxSleep time.Duration

	mu   sync.Mutex
	next time.Time
}

// New builds a Scheduler.
func New(cfg Config) *Scheduler {
	if cfg.Location == nil {
		cfg.Location = time.Local
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Logf == nil {
		cfg.Logf = func(string, ...any) {}
	}
	s := &Scheduler{cfg: cfg, maxSleep: maxSleep}
	if !cfg.Spec.Off() {
		s.next = cfg.Spec.Next(cfg.Now(), cfg.Location)
	}
	return s
}

// Spec is the schedule.
func (s *Scheduler) Spec() Spec { return s.cfg.Spec }

// Dir is the report directory ("" when none is configured).
func (s *Scheduler) Dir() string { return s.cfg.Dir }

// NextRun is the next due time; ok is false while the schedule is off.
func (s *Scheduler) NextRun() (time.Time, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.next, !s.next.IsZero()
}

func (s *Scheduler) setNext(t time.Time) {
	s.mu.Lock()
	s.next = t
	s.mu.Unlock()
}

// Run waits for each due time and runs the report, until ctx ends. It
// looks at the wall clock at least once a minute, so a suspension is
// noticed: a due time passed by less than missGrace still runs, an
// older one is logged as missed and the next one is computed from now.
func (s *Scheduler) Run(ctx context.Context) {
	if s.cfg.Spec.Off() {
		return
	}
	for {
		due, _ := s.NextRun()
		now := s.cfg.Now()
		if !now.Before(due) {
			if late := now.Sub(due); late <= missGrace {
				s.RunOnce(ctx, due)
			} else {
				s.cfg.Logf("[REPORTS] the run due at %s was missed by %s (the engine was suspended or its clock moved): not backfilled",
					due.Format(time.RFC3339), late.Round(time.Second))
			}
			s.setNext(s.cfg.Spec.Next(s.cfg.Now(), s.cfg.Location))
			continue
		}
		wait := due.Sub(now)
		if wait > s.maxSleep {
			wait = s.maxSleep
		}
		t := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
	}
}

// RunOnce builds, writes, notifies and audits the report due at due:
// the period of the schedule ending at that instant. It never
// overwrites a file and always leaves one audit line, an error included.
func (s *Scheduler) RunOnce(ctx context.Context, due time.Time) AuditEntry {
	generated := s.cfg.Now()
	w := report.Window{Preset: s.cfg.Spec.Preset(), From: due.Add(-s.cfg.Spec.Period()).UTC(), Until: due.UTC()}
	entry := AuditEntry{
		TS: generated.UTC(), Kind: report.KindExecutive, Due: due.UTC(), Window: w, Trigger: "schedule",
		Files: []FileRecord{}, Notified: []notify.Result{},
	}
	defer func() {
		if err := appendAudit(s.cfg.Dir, entry); err != nil {
			s.cfg.Logf("[REPORTS] audit line NOT written to %s: %v", s.cfg.Dir, err)
		}
	}()

	rep, err := s.cfg.Build(ctx, w, generated)
	if err != nil {
		entry.Error = "building the report failed: " + err.Error()
		s.cfg.Logf("[REPORTS] executive report due at %s FAILED: %v", due.Format(time.RFC3339), err)
		return entry
	}
	js, err := json.MarshalIndent(rep, "", "  ")
	if err != nil {
		entry.Error = "encoding the report failed: " + err.Error()
		s.cfg.Logf("[REPORTS] executive report due at %s FAILED: %v", due.Format(time.RFC3339), err)
		return entry
	}
	base := "executive-" + due.In(s.cfg.Location).Format("20060102-1504")
	for _, f := range []struct {
		name string
		data []byte
	}{
		{base + ".md", []byte(rep.Markdown(s.cfg.Location))},
		{base + ".json", append(js, '\n')},
	} {
		rec, err := writeFile(s.cfg.Dir, f.name, f.data)
		if err != nil {
			entry.Error = err.Error()
			s.cfg.Logf("[REPORTS] executive report due at %s NOT written: %v", due.Format(time.RFC3339), err)
			return entry
		}
		entry.Files = append(entry.Files, rec)
	}

	if s.cfg.Notify != nil && len(s.cfg.Notify.Summary()) > 0 {
		title, text := rep.Digest(s.cfg.Location)
		msg := notify.Message{Title: title, Text: text}
		if base := s.cfg.Notify.ConsoleURL(); base != "" {
			msg.Link = base + ConsolePath
		}
		entry.Notified = s.cfg.Notify.Send(ctx, msg)
	}
	failed := []string{}
	for _, r := range entry.Notified {
		if !r.OK {
			failed = append(failed, r.Name+": "+r.Error)
		}
	}
	names := make([]string, 0, len(entry.Files))
	for _, f := range entry.Files {
		names = append(names, f.Name)
	}
	s.cfg.Logf("[REPORTS] executive report (%s) written to %s: %s; notified %d channel(s)%s",
		w.Preset, s.cfg.Dir, strings.Join(names, ", "), len(entry.Notified)-len(failed), failedNote(failed))
	return entry
}

func failedNote(failed []string) string {
	if len(failed) == 0 {
		return ""
	}
	return fmt.Sprintf(", %d FAILED (%s)", len(failed), strings.Join(failed, "; "))
}
