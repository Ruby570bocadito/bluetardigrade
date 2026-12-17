package reportsched

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	_ "time/tzdata" // a real zone with daylight saving, on every platform

	"github.com/Ruby570bocadito/bluetardigrade/internal/notify"
	"github.com/Ruby570bocadito/bluetardigrade/internal/report"
)

func TestParseAcceptsOnlyTheDocumentedForms(t *testing.T) {
	for in, want := range map[string]string{
		"off":              "off",
		"daily@00:00":      "daily@00:00",
		"daily@07:30":      "daily@07:30",
		"daily@23:59":      "daily@23:59",
		"weekly@mon@08:00": "weekly@mon@08:00",
		"weekly@sun@19:05": "weekly@sun@19:05",
	} {
		s, err := Parse(in)
		if err != nil || s.String() != want {
			t.Fatalf("Parse(%q) = %v, %v", in, s, err)
		}
	}
	for _, bad := range []string{
		"", "OFF", "Off", " off", "daily", "daily@", "daily@7:30", "daily@24:00", "daily@07:60", "daily@0730",
		"daily@07:30 ", "Daily@07:30", "weekly@08:00", "weekly@monday@08:00", "weekly@Mon@08:00",
		"weekly@mon@8:00", "weekly@mon@08:00@x", "hourly@00:15", "daily@07:30:00", "daily@-1:00",
	} {
		if _, err := Parse(bad); err == nil || !strings.Contains(err.Error(), "daily@HH:MM") {
			t.Fatalf("Parse(%q) accepted or unclear: %v", bad, err)
		}
	}
	off, _ := Parse("off")
	daily, _ := Parse("daily@07:30")
	weekly, _ := Parse("weekly@mon@08:00")
	if !off.Off() || daily.Off() || daily.Period() != 24*time.Hour || daily.Preset() != "24h" ||
		weekly.Period() != 7*24*time.Hour || weekly.Preset() != "7d" {
		t.Fatalf("spec properties wrong: %v %v %v", off, daily, weekly)
	}
	if !off.Next(time.Now(), time.UTC).IsZero() {
		t.Fatal("an off schedule has no next run")
	}
}

func TestNext(t *testing.T) {
	utc := time.UTC
	at := func(s string) time.Time {
		v, err := time.Parse("2006-01-02 15:04:05", s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	daily, _ := Parse("daily@08:00")
	weekly, _ := Parse("weekly@mon@08:00") // 2026-12-14 is a Monday
	for _, c := range []struct {
		spec  Spec
		after string
		want  string
	}{
		{daily, "2026-12-17 07:59:59", "2026-12-17 08:00:00"},
		{daily, "2026-12-17 08:00:00", "2026-12-18 08:00:00"}, // strictly after
		{daily, "2026-12-31 09:00:00", "2027-01-01 08:00:00"},
		{weekly, "2026-12-14 07:00:00", "2026-12-14 08:00:00"},
		{weekly, "2026-12-14 08:00:00", "2026-12-21 08:00:00"},
		{weekly, "2026-12-17 12:00:00", "2026-12-21 08:00:00"},
		{weekly, "2026-12-20 23:59:00", "2026-12-21 08:00:00"},
	} {
		if got := c.spec.Next(at(c.after), utc); !got.Equal(at(c.want)) {
			t.Fatalf("%s after %s = %s, want %s", c.spec, c.after, got, c.want)
		}
	}

	// across daylight saving (Madrid: 2026-03-29 02:00 -> 03:00, 2026-10-25
	// 03:00 -> 02:00) the local hour stays put and nothing runs twice
	madrid, err := time.LoadLocation("Europe/Madrid")
	if err != nil {
		t.Fatal(err)
	}
	d830, _ := Parse("daily@08:30")
	got := d830.Next(time.Date(2026, 3, 28, 9, 0, 0, 0, madrid), madrid)
	if want := time.Date(2026, 3, 29, 8, 30, 0, 0, madrid); !got.Equal(want) || got.Sub(time.Date(2026, 3, 28, 8, 30, 0, 0, madrid)) != 23*time.Hour {
		t.Fatalf("spring forward: %s", got)
	}
	d0230, _ := Parse("daily@02:30")
	first := d0230.Next(time.Date(2026, 10, 25, 0, 0, 0, 0, madrid), madrid)
	second := d0230.Next(first, madrid)
	if second.Sub(first) < 23*time.Hour || second.In(madrid).Day() != 26 {
		t.Fatalf("fall back ran twice: %s then %s", first, second)
	}
	skipped := d0230.Next(time.Date(2026, 3, 29, 0, 0, 0, 0, madrid), madrid)
	if skipped.In(madrid).Day() != 29 || skipped.Before(time.Date(2026, 3, 29, 0, 0, 0, 0, madrid)) {
		t.Fatalf("a skipped local time must still run that day: %s", skipped)
	}
}

// fakeNotifier records the message and answers per channel.
type fakeNotifier struct {
	mu       sync.Mutex
	got      []notify.Message
	channels []string
	console  string
}

func (f *fakeNotifier) Send(_ context.Context, m notify.Message) []notify.Result {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.got = append(f.got, m)
	out := []notify.Result{}
	for _, c := range f.channels {
		r := notify.Result{Name: c, Type: "slack", OK: c != "down"}
		if !r.OK {
			r.Error = "receiver answered 503"
		}
		out = append(out, r)
	}
	return out
}
func (f *fakeNotifier) ConsoleURL() string { return f.console }
func (f *fakeNotifier) Summary() []string  { return f.channels }

// fixedExecutive is a report the fake build returns, with a hostile
// rule name to prove the Markdown escaping is in the file.
func fixedExecutive(w report.Window, generated time.Time) report.Executive {
	return report.BuildExecutive(report.ExecutiveInputs{
		Source: report.SourceStore,
		Alerts: []report.AlertInput{{ID: "a1", RuleID: "R1", RuleName: "=cmd|' /C calc'!A0", Severity: "critical", Host: "PC-1",
			Timestamp: w.Until.Add(-time.Hour).Format(time.RFC3339Nano), Status: "new"}},
		Holdings: report.Holdings{Source: report.SourceStore, DataFrom: w.From.Add(-time.Hour)},
	}, w, generated)
}

func readAudit(t *testing.T, dir string) []AuditEntry {
	t.Helper()
	f, err := os.Open(filepath.Join(dir, AuditFile))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out []AuditEntry
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var e AuditEntry
		if err := json.Unmarshal(sc.Bytes(), &e); err != nil {
			t.Fatalf("audit line is not JSON: %v: %s", err, sc.Text())
		}
		out = append(out, e)
	}
	return out
}

func TestRunOnceWritesNotifiesAndAudits(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data", "reports")
	spec, _ := Parse("daily@08:00")
	due := time.Date(2026, 12, 17, 8, 0, 0, 0, time.UTC)
	var built report.Window
	nt := &fakeNotifier{channels: []string{"soc-slack", "down"}, console: "https://soc.example.org"}
	s := New(Config{
		Spec: spec, Dir: dir, Location: time.UTC, Notify: nt,
		Now: func() time.Time { return due.Add(2 * time.Second) },
		Build: func(_ context.Context, w report.Window, generated time.Time) (report.Executive, error) {
			built = w
			return fixedExecutive(w, generated), nil
		},
	})
	e := s.RunOnce(context.Background(), due)
	if e.Error != "" || len(e.Files) != 2 {
		t.Fatalf("entry = %+v", e)
	}
	if built.Preset != "24h" || !built.Until.Equal(due) || !built.From.Equal(due.Add(-24*time.Hour)) {
		t.Fatalf("window = %+v", built)
	}
	md, err := os.ReadFile(filepath.Join(dir, "executive-20261217-0800.md"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(md), "# Informe ejecutivo (24 h)") || !strings.Contains(string(md), "'=cmd\\|' /C calc'!A0") {
		t.Fatalf("markdown file:\n%s", md)
	}
	var back report.Executive
	js, err := os.ReadFile(filepath.Join(dir, "executive-20261217-0800.json"))
	if err != nil || json.Unmarshal(js, &back) != nil || back.Kind != "executive" || back.AlertsTotal != 1 {
		t.Fatalf("json file: %v %+v", err, back)
	}
	for _, f := range e.Files {
		data, _ := os.ReadFile(filepath.Join(dir, f.Name))
		sum := sha256.Sum256(data)
		if f.SHA256 != hex.EncodeToString(sum[:]) || f.Bytes != int64(len(data)) {
			t.Fatalf("file record %+v does not match the bytes", f)
		}
		if runtime.GOOS != "windows" {
			if info, _ := os.Stat(filepath.Join(dir, f.Name)); info.Mode().Perm() != 0o600 {
				t.Fatalf("%s mode %v, want 0600", f.Name, info.Mode().Perm())
			}
		}
	}

	if len(nt.got) != 1 || nt.got[0].Title != "Informe ejecutivo (24 h)" || nt.got[0].Link != "https://soc.example.org"+ConsolePath ||
		!strings.Contains(nt.got[0].Text, "Alertas: 1 (críticas+altas: 1)") {
		t.Fatalf("notification = %+v", nt.got)
	}
	audit := readAudit(t, dir)
	if len(audit) != 1 {
		t.Fatalf("audit lines = %d", len(audit))
	}
	a := audit[0]
	if a.Trigger != "schedule" || a.Kind != "executive" || !a.Due.Equal(due) || a.Window.Preset != "24h" ||
		len(a.Files) != 2 || a.Files[0].Name != "executive-20261217-0800.md" ||
		len(a.Notified) != 2 || !a.Notified[0].OK || a.Notified[1].OK || a.Notified[1].Error == "" || a.Error != "" {
		t.Fatalf("audit = %+v", a)
	}

	// the same due again never overwrites: the run fails, says why and
	// leaves its own audit line
	again := s.RunOnce(context.Background(), due)
	if again.Error == "" || !strings.Contains(again.Error, "already exists") || len(readAudit(t, dir)) != 2 {
		t.Fatalf("second run = %+v", again)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, "executive-20261217-0800.md")); string(data) != string(md) {
		t.Fatal("the first report was overwritten")
	}
	if len(nt.got) != 1 {
		t.Fatal("a failed run must not announce a report")
	}
}

func TestRunOnceBuildFailureIsAudited(t *testing.T) {
	dir := t.TempDir()
	spec, _ := Parse("weekly@mon@08:00")
	due := time.Date(2026, 12, 14, 8, 0, 0, 0, time.UTC)
	nt := &fakeNotifier{channels: []string{"soc-slack"}}
	s := New(Config{Spec: spec, Dir: dir, Location: time.UTC, Notify: nt, Now: func() time.Time { return due },
		Build: func(context.Context, report.Window, time.Time) (report.Executive, error) {
			return report.Executive{}, errors.New("store query failed")
		}})
	e := s.RunOnce(context.Background(), due)
	if !strings.Contains(e.Error, "store query failed") || len(e.Files) != 0 || len(nt.got) != 0 {
		t.Fatalf("entry = %+v (notified %d)", e, len(nt.got))
	}
	audit := readAudit(t, dir)
	if len(audit) != 1 || audit[0].Error == "" || audit[0].Window.Preset != "7d" || audit[0].Files == nil || audit[0].Notified == nil {
		t.Fatalf("audit = %+v", audit)
	}
}

// Without channels there is nothing to send, and the audit says so with
// an empty list rather than a missing field.
func TestRunOnceWithoutChannels(t *testing.T) {
	dir := t.TempDir()
	spec, _ := Parse("daily@06:00")
	due := time.Date(2026, 12, 17, 6, 0, 0, 0, time.UTC)
	s := New(Config{Spec: spec, Dir: dir, Location: time.UTC, Notify: &fakeNotifier{}, Now: func() time.Time { return due },
		Build: func(_ context.Context, w report.Window, g time.Time) (report.Executive, error) {
			return fixedExecutive(w, g), nil
		}})
	s.RunOnce(context.Background(), due)
	raw, err := os.ReadFile(filepath.Join(dir, AuditFile))
	if err != nil || !strings.Contains(string(raw), `"notified":[]`) {
		t.Fatalf("audit = %s (%v)", raw, err)
	}
}

func TestListAndOpenServeOnlyWhatTheSchedulerWrote(t *testing.T) {
	dir := t.TempDir()
	spec, _ := Parse("daily@08:00")
	day1 := time.Date(2026, 12, 16, 8, 0, 0, 0, time.UTC)
	clock := day1
	s := New(Config{Spec: spec, Dir: dir, Location: time.UTC, Now: func() time.Time { return clock },
		Build: func(_ context.Context, w report.Window, g time.Time) (report.Executive, error) {
			return fixedExecutive(w, g), nil
		}})
	s.RunOnce(context.Background(), day1)
	clock = day1.Add(24 * time.Hour)
	s.RunOnce(context.Background(), clock)

	// a file with a scheduler-like name the scheduler never wrote
	if err := os.WriteFile(filepath.Join(dir, "executive-20261201-0800.md"), []byte("planted"), 0o600); err != nil {
		t.Fatal(err)
	}
	files, truncated, err := List(dir, MaxListed)
	if err != nil || truncated || len(files) != 4 {
		t.Fatalf("list = %+v %v %v", files, truncated, err)
	}
	if files[0].Name != "executive-20261217-0800.md" || files[1].Name != "executive-20261217-0800.json" ||
		files[3].Name != "executive-20261216-0800.json" || !files[0].Intact || files[0].Kind != "executive" {
		t.Fatalf("not newest first: %+v", files)
	}
	for _, f := range files {
		if strings.Contains(f.Name, "1201") {
			t.Fatalf("a planted file was listed: %+v", f)
		}
	}
	if capped, more, _ := List(dir, 3); len(capped) != 3 || !more {
		t.Fatalf("capped list = %d, truncated %v", len(capped), more)
	}

	data, sum, err := Open(dir, "executive-20261216-0800.md")
	digest := sha256.Sum256(data)
	if err != nil || sum != hex.EncodeToString(digest[:]) || !strings.HasPrefix(string(data), "# Informe ejecutivo") {
		t.Fatalf("open = %q %s %v", data, sum, err)
	}
	for _, name := range []string{
		"executive-20261201-0800.md", // planted, not in the audit
		"executive-20261218-0800.md", // not written
		"../" + AuditFile, AuditFile, "executive-20261216-0800.md/../../x", `..\executive-20261216-0800.md`,
		"executive-20261216-0800.txt", "",
	} {
		if _, _, err := Open(dir, name); !errors.Is(err, ErrUnknown) {
			t.Fatalf("Open(%q) = %v, want ErrUnknown", name, err)
		}
	}

	// altered after it was written: listed as not intact, never served
	if err := os.WriteFile(filepath.Join(dir, "executive-20261216-0800.json"), []byte(`{"kind":"executive","forged":true}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := Open(dir, "executive-20261216-0800.json"); !errors.Is(err, ErrAltered) {
		t.Fatalf("altered file served: %v", err)
	}
	files, _, _ = List(dir, MaxListed)
	for _, f := range files {
		if f.Name == "executive-20261216-0800.json" && f.Intact {
			t.Fatalf("altered file listed as intact: %+v", f)
		}
	}
	// removed: gone from the list, unknown to Open
	if err := os.Remove(filepath.Join(dir, "executive-20261217-0800.md")); err != nil {
		t.Fatal(err)
	}
	if files, _, _ = List(dir, MaxListed); len(files) != 3 {
		t.Fatalf("a removed file is still listed: %+v", files)
	}
	if _, _, err := Open(dir, "executive-20261217-0800.md"); !errors.Is(err, ErrUnknown) {
		t.Fatalf("removed file: %v", err)
	}
	if files, _, err := List("", MaxListed); err != nil || len(files) != 0 {
		t.Fatalf("no directory: %v %v", files, err)
	}
	if files, _, err := List(filepath.Join(dir, "absent"), MaxListed); err != nil || len(files) != 0 {
		t.Fatalf("absent directory: %v %v", files, err)
	}
}

// The loop runs a due time once, skips one found long past instead of
// backfilling it, and stops with its context.
func TestRunLoopRunsOnceAndSkipsMissedRuns(t *testing.T) {
	dir := t.TempDir()
	spec, _ := Parse("daily@08:00")
	start := time.Date(2026, 12, 17, 7, 59, 0, 0, time.UTC)
	var now atomic.Int64
	now.Store(start.UnixNano())
	var builds atomic.Int32
	var logMu sync.Mutex
	var logs []string
	s := New(Config{Spec: spec, Dir: dir, Location: time.UTC,
		Now: func() time.Time { return time.Unix(0, now.Load()).UTC() },
		Logf: func(format string, args ...any) {
			logMu.Lock()
			logs = append(logs, fmt.Sprintf(format, args...))
			logMu.Unlock()
		},
		Build: func(_ context.Context, w report.Window, g time.Time) (report.Executive, error) {
			builds.Add(1)
			return fixedExecutive(w, g), nil
		}})
	s.maxSleep = 2 * time.Millisecond
	if next, ok := s.NextRun(); !ok || !next.Equal(start.Add(time.Minute)) {
		t.Fatalf("first due = %s %v", next, ok)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()

	waitUntil := func(what string, cond func() bool) {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for !cond() {
			if time.Now().After(deadline) {
				t.Fatalf("timed out waiting for %s", what)
			}
			time.Sleep(time.Millisecond)
		}
	}
	time.Sleep(20 * time.Millisecond)
	if builds.Load() != 0 {
		t.Fatal("ran before its due time")
	}
	now.Store(start.Add(90 * time.Second).UnixNano()) // 08:00:30
	waitUntil("the due run", func() bool { return builds.Load() == 1 })
	waitUntil("the next due time", func() bool {
		next, _ := s.NextRun()
		return next.Equal(time.Date(2026, 12, 18, 8, 0, 0, 0, time.UTC))
	})
	time.Sleep(20 * time.Millisecond)
	if builds.Load() != 1 {
		t.Fatalf("ran %d times for one due time", builds.Load())
	}

	// suspended through the next due time: three hours late is skipped
	now.Store(time.Date(2026, 12, 18, 11, 0, 0, 0, time.UTC).UnixNano())
	waitUntil("the skip", func() bool {
		next, _ := s.NextRun()
		return next.Equal(time.Date(2026, 12, 19, 8, 0, 0, 0, time.UTC))
	})
	if builds.Load() != 1 {
		t.Fatal("a missed run was backfilled")
	}
	logMu.Lock()
	joined := strings.Join(logs, "\n")
	logMu.Unlock()
	if !strings.Contains(joined, "missed") || !strings.Contains(joined, "not backfilled") {
		t.Fatalf("logs = %s", joined)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the loop did not stop with its context")
	}
	if entries := readAudit(t, dir); len(entries) != 1 {
		t.Fatalf("audit lines = %d", len(entries))
	}
}

func TestOffScheduleDoesNotRun(t *testing.T) {
	spec, _ := Parse("off")
	s := New(Config{Spec: spec, Dir: t.TempDir()})
	if _, ok := s.NextRun(); ok {
		t.Fatal("an off schedule reports a next run")
	}
	done := make(chan struct{})
	go func() { s.Run(context.Background()); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Run with the schedule off must return at once")
	}
}

// A damaged line in the audit log is skipped, not fatal, and an
// oversized log is read from its newest part: the latest reports stay
// listed.
func TestAuditLogDamageAndSize(t *testing.T) {
	dir := t.TempDir()
	spec, _ := Parse("daily@08:00")
	due := time.Date(2026, 12, 16, 8, 0, 0, 0, time.UTC)
	clock := due
	s := New(Config{Spec: spec, Dir: dir, Location: time.UTC, Now: func() time.Time { return clock },
		Build: func(_ context.Context, w report.Window, g time.Time) (report.Executive, error) {
			return fixedExecutive(w, g), nil
		}})
	s.RunOnce(context.Background(), due)
	f, err := os.OpenFile(filepath.Join(dir, AuditFile), os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString("not json at all\n" + strings.Repeat("x", 2<<20) + "\n{\"files\":[{\"name\":\"../../etc/passwd\"}]}\n"); err != nil {
		t.Fatal(err)
	}
	f.Close()
	clock = due.Add(24 * time.Hour)
	s.RunOnce(context.Background(), clock)
	files, _, err := List(dir, MaxListed)
	if err != nil || len(files) != 4 {
		t.Fatalf("list over a damaged log = %d files, %v", len(files), err)
	}

	prev := maxAuditBytes
	maxAuditBytes = 1 << 10 // only the newest kilobyte: the last run's line
	defer func() { maxAuditBytes = prev }()
	files, _, err = List(dir, MaxListed)
	if err != nil || len(files) != 2 || files[0].Name != "executive-20261217-0800.md" {
		t.Fatalf("list of the newest part = %+v, %v", files, err)
	}
}
