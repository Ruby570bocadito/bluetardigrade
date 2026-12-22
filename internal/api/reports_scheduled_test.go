package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/report"
	"github.com/Ruby570bocadito/bluetardigrade/internal/reportsched"
)

// scheduledHub runs one scheduled report through the hub's own
// executive build and returns the hub, its address and the directory.
func scheduledHub(t *testing.T, spec string) (*Hub, string, string, *reportsched.Scheduler) {
	t.Helper()
	h, addr := newTestHub(t)
	seedAlert(t, h, "0123456789abcdef", "R1", "critical", "PC-1", time.Hour)
	dir := filepath.Join(t.TempDir(), "reports")
	sp, err := reportsched.Parse(spec)
	if err != nil {
		t.Fatal(err)
	}
	s := reportsched.New(reportsched.Config{Spec: sp, Dir: dir, Build: h.ExecutiveReport, Location: time.UTC})
	h.SetReportScheduler(s)
	return h, addr, dir, s
}

func TestScheduledReportsOffAnswer501(t *testing.T) {
	_, addr := newTestHub(t)
	for _, path := range []string{"/api/reports/scheduled", "/api/reports/scheduled/executive-20261217-0800.md"} {
		code, body, _ := get(t, "http://"+addr+path)
		if code != http.StatusNotImplemented || !strings.Contains(body, "-report-schedule") {
			t.Fatalf("%s without a scheduler = %d %s", path, code, body)
		}
	}
	h, addr2, _, _ := scheduledHub(t, "off")
	_ = h
	for _, path := range []string{"/api/reports/scheduled", "/api/reports/scheduled/executive-20261217-0800.md"} {
		code, body, _ := get(t, "http://"+addr2+path)
		if code != http.StatusNotImplemented {
			t.Fatalf("%s with the schedule off and no reports = %d %s", path, code, body)
		}
	}
}

func TestScheduledReportsListAndDownload(t *testing.T) {
	_, addr, dir, s := scheduledHub(t, "daily@08:00")
	due := time.Now().UTC().Truncate(time.Minute)
	if e := s.RunOnce(context.Background(), due); e.Error != "" {
		t.Fatalf("run = %+v", e)
	}
	code, body, _ := get(t, "http://"+addr+"/api/reports/scheduled")
	if code != http.StatusOK {
		t.Fatalf("list = %d %s", code, body)
	}
	var list scheduledReports
	if err := json.Unmarshal([]byte(body), &list); err != nil {
		t.Fatal(err)
	}
	if list.Schedule != "daily@08:00" || list.NextRun == "" || !list.DirConfigured || list.Truncated || len(list.Files) != 2 {
		t.Fatalf("list = %+v", list)
	}
	if _, err := time.Parse(time.RFC3339, list.NextRun); err != nil {
		t.Fatalf("next_run %q: %v", list.NextRun, err)
	}
	base := "executive-" + due.Format("20060102-1504")
	if list.Files[0].Name != base+".md" || list.Files[1].Name != base+".json" || !list.Files[0].Intact || list.Files[0].Kind != "executive" {
		t.Fatalf("files = %+v", list.Files)
	}

	for _, f := range list.Files {
		code, data, hdr := get(t, "http://"+addr+"/api/reports/scheduled/"+f.Name)
		if code != http.StatusOK {
			t.Fatalf("%s = %d %s", f.Name, code, data)
		}
		sum := sha256.Sum256([]byte(data))
		if got := hdr.Get("X-SF-SHA256"); got != hex.EncodeToString(sum[:]) || got != f.SHA256 {
			t.Fatalf("%s sha256 header %q, body %x, listed %s", f.Name, got, sum, f.SHA256)
		}
		if !strings.Contains(hdr.Get("Content-Disposition"), `attachment; filename="`+f.Name+`"`) || hdr.Get("Cache-Control") != "no-store" {
			t.Fatalf("%s headers = %v", f.Name, hdr)
		}
		wantType := "application/json"
		if strings.HasSuffix(f.Name, ".md") {
			wantType = "text/markdown; charset=utf-8"
		}
		if hdr.Get("Content-Type") != wantType {
			t.Fatalf("%s content type = %q", f.Name, hdr.Get("Content-Type"))
		}
		if strings.HasSuffix(f.Name, ".json") {
			var rep report.Executive
			if err := json.Unmarshal([]byte(data), &rep); err != nil || rep.AlertsTotal != 1 || rep.Window.Preset != "24h" {
				t.Fatalf("served json = %v %+v", err, rep)
			}
		}
	}

	// only names the scheduler wrote, never a path out of its directory
	if err := os.WriteFile(filepath.Join(dir, "executive-20200101-0000.md"), []byte("planted"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"executive-20200101-0000.md", "executive-20991231-2359.md", reportsched.AuditFile,
		"..%2F..%2Fsecret.json", "..%5C" + base + ".md", base + ".md%2F..%2F..%2Fx", "x" + base + ".md",
	} {
		code, body, _ := get(t, "http://"+addr+"/api/reports/scheduled/"+name)
		if code != http.StatusNotFound {
			t.Fatalf("%s = %d %s, want 404", name, code, body)
		}
	}

	// a report altered after it was written is never served as the report
	if err := os.WriteFile(filepath.Join(dir, base+".md"), []byte("# forged"), 0o600); err != nil {
		t.Fatal(err)
	}
	if code, body, _ := get(t, "http://"+addr+"/api/reports/scheduled/"+base+".md"); code != http.StatusConflict {
		t.Fatalf("altered file = %d %s", code, body)
	}
	_, body, _ = get(t, "http://"+addr+"/api/reports/scheduled")
	if !strings.Contains(body, `"intact":false`) {
		t.Fatalf("altered file listed as intact: %s", body)
	}
}

// With the schedule off, the reports earlier runs left stay listed and
// downloadable, with no next run.
func TestScheduledReportsSurviveTurningTheScheduleOff(t *testing.T) {
	h, addr, dir, s := scheduledHub(t, "weekly@mon@08:00")
	due := time.Now().UTC().Truncate(time.Minute)
	s.RunOnce(context.Background(), due)
	off, _ := reportsched.Parse("off")
	h.SetReportScheduler(reportsched.New(reportsched.Config{Spec: off, Dir: dir}))
	code, body, _ := get(t, "http://"+addr+"/api/reports/scheduled")
	if code != http.StatusOK {
		t.Fatalf("list = %d %s", code, body)
	}
	var list scheduledReports
	if err := json.Unmarshal([]byte(body), &list); err != nil {
		t.Fatal(err)
	}
	if list.Schedule != "off" || list.NextRun != "" || len(list.Files) != 2 || strings.Contains(body, "next_run") {
		t.Fatalf("list = %s", body)
	}
	if code, _, _ := get(t, "http://"+addr+"/api/reports/scheduled/"+list.Files[0].Name); code != http.StatusOK {
		t.Fatalf("download with the schedule off = %d", code)
	}
}

// A scheduled report covers the whole engine: an account limited to
// host groups never reads it.
func TestScheduledReportsRefuseScopedCallers(t *testing.T) {
	_, addr, _, s := scheduledHub(t, "daily@08:00")
	s.RunOnce(context.Background(), time.Now().UTC().Truncate(time.Minute))
	for _, path := range []string{"/api/reports/scheduled", "/api/reports/scheduled/executive-20261217-0800.md"} {
		req, _ := http.NewRequest(http.MethodGet, "http://"+addr+path, nil)
		req.Header.Set(ScopeHeader, "madrid")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusForbidden {
			t.Fatalf("scoped %s = %d", path, res.StatusCode)
		}
	}
}
