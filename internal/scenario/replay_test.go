package scenario

import (
	"path/filepath"
	"testing"
	"time"
)

// A live replay restamps only the events the loader stamped, from the
// moment the scenario is sent and with the spacing the loader gave
// them; a timestamp the YAML declares is kept. The loaded events, which
// the in-process battery replays, keep the loader's own stamps.
func TestReplayAtRestampsOnlyLoaderStampedEvents(t *testing.T) {
	path := filepath.Join(t.TempDir(), "replay.yaml")
	write(t, path, `
- name: "Reloj del replay"
  id: "sim-replay-clock"
  description: "Dos eventos sin hora y uno con hora declarada."
  host: "LAB-SIM-CLOCK"
  expected: [{rule: "r1"}]
  events:
    - {type: process.create, process: {pid: 1, name: "a.exe"}}
    - {type: process.create, timestamp: "2026-01-02T03:04:05Z", process: {pid: 2, name: "b.exe"}}
    - {type: process.create, process: {pid: 3, name: "c.exe"}}
`)
	list, err := LoadFile(path)
	if err != nil {
		t.Fatalf("LoadFile: %v", err)
	}
	sc := list[0]
	loaded := make([]time.Time, len(sc.Events))
	for i, e := range sc.Events {
		loaded[i] = e.Timestamp
	}
	declared := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	if !loaded[1].Equal(declared) || !loaded[2].Equal(loaded[0].Add(2*eventStep)) {
		t.Fatalf("loader stamps %v, want the declared time kept and the others %s apart", loaded, eventStep)
	}

	start := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	a, b, c := sc.Events[0].ReplayAt(start), sc.Events[1].ReplayAt(start), sc.Events[2].ReplayAt(start)
	if !a.Timestamp.Equal(start) || !c.Timestamp.Equal(start.Add(2*eventStep)) {
		t.Fatalf("replayed at %s and %s, want %s and %s (send time, loader spacing)",
			a.Timestamp, c.Timestamp, start, start.Add(2*eventStep))
	}
	if !b.Timestamp.Equal(declared) {
		t.Fatalf("declared timestamp replayed as %s, want %s", b.Timestamp, declared)
	}
	if a.ID != "sim-replay-clock-0000" || a.Host != "LAB-SIM-CLOCK" {
		t.Fatalf("the copy lost the loaded identity: %s on %s", a.ID, a.Host)
	}
	a.ID, a.Host = "changed", "changed"
	for i, e := range sc.Events {
		if !e.Timestamp.Equal(loaded[i]) {
			t.Fatalf("event %d: the loaded time moved to %s", i, e.Timestamp)
		}
	}
	if sc.Events[0].ID != "sim-replay-clock-0000" || sc.Events[0].Host != "LAB-SIM-CLOCK" {
		t.Fatal("changing the replay copy changed the loaded event")
	}
}
