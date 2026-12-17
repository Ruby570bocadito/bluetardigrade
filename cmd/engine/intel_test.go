package main

import (
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/baseline"
	"github.com/Ruby570bocadito/bluetardigrade/internal/fleet"
	"github.com/Ruby570bocadito/bluetardigrade/internal/intel"
	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

func TestIntelAlertNamesTheListAndIndicator(t *testing.T) {
	ev := &model.Event{ID: "e1", Host: "PC-01", Type: "network.connect", Source: "etw",
		Process: &model.Process{Name: "rundll32.exe"}, Network: &model.Network{DestinationIP: "203.0.113.7"}}
	a := intelAlert(ev, intel.Hit{List: "bloqueo", Kind: intel.KindIP, Value: "203.0.113.7", Field: "network.destination_ip"}, time.Now())
	if a.RuleID != "intel-match-bloqueo" || a.Severity != "high" || a.Network == nil {
		t.Fatalf("alert: %+v", a)
	}
	if !strings.Contains(a.Summary, "IP 203.0.113.7") || !strings.Contains(a.Summary, "«bloqueo»") || !strings.Contains(a.Summary, "rundll32.exe") {
		t.Fatalf("summary: %s", a.Summary)
	}
	if a.Tags[len(a.Tags)-1] != "intel" || a.Tags[0] != "attack.command-and-control" {
		t.Fatalf("tags: %v", a.Tags)
	}
	odd := intelAlert(ev, intel.Hit{List: "x", Kind: "otro", Value: "v", Field: "f"}, time.Now())
	if !strings.HasPrefix(odd.Summary, "Indicador v") {
		t.Fatalf("unknown kinds still render: %s", odd.Summary)
	}
}

func TestNoveltyAlertIsLowAndExplainsTheBaseline(t *testing.T) {
	learned := time.Date(2026, 10, 1, 8, 0, 0, 0, time.UTC)
	ev := &model.Event{ID: "e2", Host: "PC-CONTA", Type: model.TypeProcessCreate,
		Process: &model.Process{Name: "rclone.exe", Image: `C:\Users\Public\rclone.exe`}}
	a := noveltyAlert(ev, &baseline.Novelty{Host: "PC-CONTA", Kind: baseline.KindProcess, Value: "rclone.exe", LearnedOn: learned}, time.Now())
	if a.RuleID != noveltyRuleID || a.Severity != "low" || a.EventID != "e2" {
		t.Fatalf("alert: %+v", a)
	}
	if !strings.Contains(a.Summary, `C:\Users\Public\rclone.exe`) || !strings.Contains(a.Summary, "2026-10-01 08:00 UTC") {
		t.Fatalf("summary: %s", a.Summary)
	}
}

func TestIntelAlertOnDNSNamesTheQuestionAndTheAnswer(t *testing.T) {
	ev := &model.Event{ID: "e3", Host: "PC-01", Type: "network.connect", Process: &model.Process{Name: "chrome.exe"},
		Network: &model.Network{Protocol: "dns", Domain: "cdn.mal.example.com", DestinationIP: "203.0.113.7"}}
	if a := intelAlert(ev, intel.Hit{List: "l", Kind: intel.KindIP, Value: "203.0.113.7", Field: "network.destination_ip"}, time.Now()); !strings.Contains(a.Summary, "(respuesta DNS, chrome.exe)") {
		t.Fatalf("answer: %s", a.Summary)
	}
	if a := intelAlert(ev, intel.Hit{List: "l", Kind: intel.KindDomain, Value: "mal.example.com", Field: "network.domain"}, time.Now()); !strings.Contains(a.Summary, "(consulta DNS, chrome.exe)") {
		t.Fatalf("question: %s", a.Summary)
	}
}

// Intel and baseline alerts keep the original time of the event they
// describe next to the engine's detection time; a silent sensor has no
// triggering event and carries none.
func TestEventAlertsKeepTheEventTime(t *testing.T) {
	at := time.Date(2026, 11, 2, 7, 15, 0, 500, time.FixedZone("UTC+1", 3600))
	now := at.Add(90 * time.Second)
	ev := &model.Event{ID: "e5", Host: "PC-01", Type: model.TypeProcessCreate, Timestamp: at,
		Process: &model.Process{Name: "rclone.exe"}, Network: &model.Network{DestinationIP: "203.0.113.7"}}
	const want = "2026-11-02T06:15:00.0000005Z"
	in := intelAlert(ev, intel.Hit{List: "l", Kind: intel.KindIP, Value: "203.0.113.7", Field: "network.destination_ip"}, now)
	nov := noveltyAlert(ev, &baseline.Novelty{Host: "PC-01", Kind: baseline.KindProcess, Value: "rclone.exe"}, now)
	for _, a := range []struct {
		name      string
		eventTime string
		timestamp string
	}{{"intel", in.EventTime, in.Timestamp}, {"novelty", nov.EventTime, nov.Timestamp}} {
		if a.eventTime != want {
			t.Errorf("%s: event_time = %q, want %q", a.name, a.eventTime, want)
		}
		if a.timestamp != now.UTC().Format(time.RFC3339Nano) {
			t.Errorf("%s: timestamp = %q, want the engine clock", a.name, a.timestamp)
		}
	}
	last := time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC)
	silent := silentSensorAlert(fleet.Host{Host: "PC-01", Sensor: &fleet.Sensor{Kind: "etw", LastHeartbeat: last}}, last.Add(4*time.Minute))
	if silent.EventTime != "" {
		t.Errorf("a silent sensor has no triggering event, got event_time %q", silent.EventTime)
	}
}

func TestNoveltyAlertCarriesTheImageHash(t *testing.T) {
	ev := &model.Event{ID: "e4", Host: "PC", Type: model.TypeProcessCreate, Enrichment: map[string]string{"image_dir": `C:\Temp`},
		Process: &model.Process{Name: "x.exe", Hashes: model.Hashes{"sha256": strings.Repeat("AB", 32)}}}
	a := noveltyAlert(ev, &baseline.Novelty{Host: "PC", Kind: baseline.KindProcess, Value: "x.exe"}, time.Now())
	if a.Enrich["image_sha256"] != strings.Repeat("ab", 32) || a.Enrich["image_dir"] != `C:\Temp` {
		t.Fatalf("enrichment: %v", a.Enrich)
	}
	if _, shared := ev.Enrichment["image_sha256"]; shared {
		t.Fatal("the event's own enrichment map must not change")
	}
}
