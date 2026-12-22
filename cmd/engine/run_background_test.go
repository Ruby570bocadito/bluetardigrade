package main

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
	"github.com/Ruby570bocadito/bluetardigrade/internal/baseline"
	"github.com/Ruby570bocadito/bluetardigrade/internal/fleet"
	"github.com/Ruby570bocadito/bluetardigrade/internal/store"
	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

func learnProcess(t *testing.T, tr *baseline.Tracker, host, name string) {
	t.Helper()
	tr.Observe(&model.Event{
		ID: "ev-" + name, Type: model.TypeProcessCreate, Host: host, Timestamp: time.Now(),
		Process: &model.Process{PID: 1, Name: name},
	}, time.Now())
}

func baselineValues(t *testing.T, st *store.Store) map[string]bool {
	t.Helper()
	entries, _, err := st.LoadBaseline()
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]bool{}
	for _, e := range entries {
		out[e.Value] = true
	}
	return out
}

// What a failed write did not save is retried on the next flush: the
// tracker hands its pending list over only once.
func TestLearnedFlusherKeepsWhatAFailedWriteDidNotSave(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sf.db")
	broken, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := broken.Close(); err != nil { // every write on it fails now
		t.Fatal(err)
	}
	base := baseline.New(time.Hour)
	f := &learnedFlusher{base: base, fleet: fleet.New(), st: broken}
	learnProcess(t, base, "pc-01", "excel.exe")
	f.flush(time.Now())
	if len(f.rows) != 1 {
		t.Fatalf("rows kept after a failed write = %d, want 1", len(f.rows))
	}
	learnProcess(t, base, "pc-01", "rclone.exe")

	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	f.st = st
	f.flush(time.Now())
	if got := baselineValues(t, st); !got["excel.exe"] || !got["rclone.exe"] {
		t.Fatalf("stored baseline = %v, want both the retried and the new entry", got)
	}
	if len(f.rows) != 0 {
		t.Fatalf("rows kept after a successful write = %d, want 0", len(f.rows))
	}
}

// Cancelling the context saves what was learned since the last tick.
func TestWatchFleetSilenceFlushesOnShutdown(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "sf.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	base := baseline.New(time.Hour)
	ctx, cancel := context.WithCancel(context.Background())
	watchFleetSilence(ctx, fleet.New(), base, st, func(alert.Alert) {})
	learnProcess(t, base, "pc-01", "excel.exe")
	cancel()
	deadline := time.Now().Add(5 * time.Second)
	for !baselineValues(t, st)["excel.exe"] {
		if time.Now().After(deadline) {
			t.Fatal("the baseline learned before shutdown was not saved")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// The schedule flags are checked before anything listens: a report the
// operator believes is scheduled must not silently never come.
func TestReportScheduleFlags(t *testing.T) {
	cases := []struct {
		schedule, dir, api string
		want               string // "" = accepted
	}{
		{"off", defaultReportDir, "127.0.0.1:7778", ""},
		{"off", "", "0", ""},
		{"daily@07:30", defaultReportDir, "127.0.0.1:7778", ""},
		{"weekly@mon@08:00", `D:\reports`, "127.0.0.1:7778", ""},
		{"daily@7:30", defaultReportDir, "127.0.0.1:7778", "daily@HH:MM"},
		{"sometimes", defaultReportDir, "127.0.0.1:7778", "daily@HH:MM"},
		{"daily@07:30", "", "127.0.0.1:7778", "needs -report-dir"},
		{"daily@07:30", defaultReportDir, "0", "needs the local API"},
	}
	for _, c := range cases {
		o := &options{reportSchedule: c.schedule, reportDir: c.dir, apiAddr: c.api}
		spec, err := reportSchedule(o)
		switch {
		case c.want == "" && err != nil:
			t.Fatalf("%+v rejected: %v", c, err)
		case c.want != "" && (err == nil || !strings.Contains(err.Error(), c.want)):
			t.Fatalf("%+v: error %v, want %q", c, err, c.want)
		case c.want == "" && spec.String() != c.schedule:
			t.Fatalf("%+v parsed as %s", c, spec)
		}
	}
}

// The default directory follows the installed layout; a directory the
// operator named is used as given, even before it exists.
func TestReportDirOf(t *testing.T) {
	named := filepath.Join(t.TempDir(), "not-yet")
	if got := reportDirOf(&options{reportDir: named}); got != named {
		t.Fatalf("named dir resolved to %q", got)
	}
	if got := reportDirOf(&options{reportDir: defaultReportDir}); got == "" {
		t.Fatal("the default dir resolved to nothing")
	}
}

// The flag defaults are the documented ones.
func TestReportFlagDefaults(t *testing.T) {
	o := &options{}
	interactive := false
	if err := newRunFlagSet("engine", o, &interactive, 0).Parse(nil); err != nil {
		t.Fatal(err)
	}
	if o.reportSchedule != "off" || o.reportDir != "data/reports" || o.slaFile != "" {
		t.Fatalf("defaults: schedule %q dir %q sla %q", o.reportSchedule, o.reportDir, o.slaFile)
	}
}
