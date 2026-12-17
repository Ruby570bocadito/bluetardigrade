package main

import (
	"bufio"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

// replayLibrary is two scenarios sent one after the other: the first
// mixes events without a time with one whose time is declared.
const replayLibrary = `
- name: "Primero"
  id: "sim-replay-a"
  description: "Dos eventos sin hora y uno con hora declarada."
  host: "LAB-SIM-REPLAY"
  expected: [{rule: "r-replay"}]
  events:
    - {type: process.create, process: {pid: 1, name: "a.exe"}}
    - {type: process.create, timestamp: "2026-01-02T03:04:05Z", process: {pid: 2, name: "b.exe"}}
    - {type: process.create, process: {pid: 3, name: "c.exe"}}
- name: "Segundo"
  id: "sim-replay-b"
  description: "Se envia despues del primero."
  host: "LAB-SIM-REPLAY"
  expected: [{rule: "r-replay"}]
  events:
    - {type: process.create, process: {pid: 4, name: "d.exe"}}
    - {type: process.create, process: {pid: 5, name: "e.exe"}}
`

// labDouble stands in for a laboratory engine on loopback: an ingest
// that decodes every NDJSON line it receives, and an API that serves a
// one-rule catalog and, for any host, one tagged alert of that rule.
type labDouble struct {
	ingest string
	api    string
	events chan model.Event
}

func newLabDouble(t *testing.T) *labDouble {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	lab := &labDouble{ingest: ln.Addr().String(), events: make(chan model.Event, 64)}
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				lines := bufio.NewScanner(conn)
				for lines.Scan() {
					var ev model.Event
					if json.Unmarshal(lines.Bytes(), &ev) == nil {
						lab.events <- ev
					}
				}
			}()
		}
	}()
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/rules":
			io.WriteString(w, `[{"id":"r-replay"}]`)
		case "/api/sequences":
			io.WriteString(w, `[]`)
		case "/api/alerts":
			json.NewEncoder(w).Encode([]apiAlert{{RuleID: "r-replay", Host: r.URL.Query().Get("host"), Tags: []string{"simulation"}}})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(api.Close)
	lab.api = api.URL
	return lab
}

// received waits for n events and indexes them by the library id,
// returning the id suffix the run added to all of them.
func (l *labDouble) received(t *testing.T, n int) (map[string]model.Event, string) {
	t.Helper()
	byID := map[string]model.Event{}
	run := ""
	deadline := time.After(5 * time.Second)
	for len(byID) < n {
		select {
		case ev := <-l.events:
			cut := strings.LastIndex(ev.ID, "-")
			if cut < 0 {
				t.Fatalf("event id %q carries no run suffix", ev.ID)
			}
			if run == "" {
				run = ev.ID[cut+1:]
			} else if ev.ID[cut+1:] != run {
				t.Fatalf("one run sent two id suffixes: %s and %s", run, ev.ID[cut+1:])
			}
			byID[ev.ID[:cut]] = ev
		case <-deadline:
			t.Fatalf("the ingest received %d events, want %d", len(byID), n)
		}
	}
	return byID, run
}

// A replay stamps the events that declare no time when their scenario
// is sent (the library is loaded once, before the first scenario), with
// the spacing the loader gave them, and keeps a declared time. Every
// run sends its own event ids: a second run into an engine that stored
// the first is new evidence, not a refused id conflict.
func TestReplayStampsAtSendTimeAndGivesEachRunItsOwnIDs(t *testing.T) {
	t.Setenv("SF_INGEST_TOKEN", "")
	t.Setenv("SF_API_TOKEN", "")
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "replay.yaml"), []byte(replayLibrary), 0o600); err != nil {
		t.Fatal(err)
	}
	lab := newLabDouble(t)
	o := replayOptions{dir: dir, ingest: lab.ingest, api: lab.api, hostSuffix: hostSuffixNone,
		interval: 15 * time.Millisecond, timeout: 5 * time.Second}
	replay := func() (map[string]model.Event, string, time.Time, time.Time) {
		before := time.Now()
		var report strings.Builder
		if err := runScenariosReplay(&report, o); err != nil {
			t.Fatalf("replay: %v\n%s", err, report.String())
		}
		after := time.Now()
		got, run := lab.received(t, 5)
		if !strings.Contains(report.String(), "REPLAY completo") || !strings.Contains(report.String(), "-"+run) {
			t.Fatalf("the report does not close the run or name its id suffix %q:\n%s", run, report.String())
		}
		return got, run, before, after
	}

	first, run1, before, after := replay()
	a0, a1, a2 := first["sim-replay-a-0000"], first["sim-replay-a-0001"], first["sim-replay-a-0002"]
	b0, b1 := first["sim-replay-b-0000"], first["sim-replay-b-0001"]
	if !a1.Timestamp.Equal(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)) {
		t.Fatalf("declared time sent as %s", a1.Timestamp)
	}
	for _, ev := range []model.Event{a0, a2, b0, b1} {
		if ev.Timestamp.Before(before) || ev.Timestamp.After(after) {
			t.Fatalf("%s stamped %s, outside the run [%s, %s]", ev.ID, ev.Timestamp, before, after)
		}
	}
	if a2.Timestamp.Sub(a0.Timestamp) != 20*time.Millisecond || b1.Timestamp.Sub(b0.Timestamp) != 10*time.Millisecond {
		t.Fatalf("spacing a %s, b %s: want the loader's 20ms and 10ms",
			a2.Timestamp.Sub(a0.Timestamp), b1.Timestamp.Sub(b0.Timestamp))
	}
	// the second scenario left after the first one's three paced sends
	if gap := b0.Timestamp.Sub(a0.Timestamp); gap < 3*o.interval {
		t.Fatalf("the second scenario is stamped %s after the first, want at least %s (stamped when sent)", gap, 3*o.interval)
	}
	if a0.Host != "LAB-SIM-REPLAY" {
		t.Fatalf("host %q, want the YAML host with -host-suffix none", a0.Host)
	}

	second, run2, _, _ := replay()
	if run1 == run2 || second["sim-replay-a-0000"].ID == a0.ID {
		t.Fatalf("two runs sent the same ids (%s, %s)", a0.ID, second["sim-replay-a-0000"].ID)
	}
}
