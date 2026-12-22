package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"maps"
	"path/filepath"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/correlate"
	"github.com/Ruby570bocadito/bluetardigrade/internal/rules"
	inproc "github.com/Ruby570bocadito/bluetardigrade/internal/scenario"
	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

// repoRoot is where rules/ and sequences/ live, seen from this package.
const repoRoot = "../../.."

// fakeClock only moves when the emitter sleeps.
type fakeClock struct {
	t     time.Time
	slept []time.Duration
}

func (c *fakeClock) now() time.Time { return c.t }

func (c *fakeClock) sleep(d time.Duration) {
	c.slept = append(c.slept, d)
	c.t = c.t.Add(d)
}

// wire decodes the NDJSON the emitter wrote.
func wire(t *testing.T, data []byte) []*model.Event {
	t.Helper()
	var out []*model.Event
	sc := bufio.NewScanner(bytes.NewReader(data))
	for sc.Scan() {
		var ev model.Event
		if err := json.Unmarshal(sc.Bytes(), &ev); err != nil {
			t.Fatalf("line %d: %v", len(out)+1, err)
		}
		out = append(out, &ev)
	}
	return out
}

// sendScriptAt sends the canned script on a fake clock starting at
// start, interval apart, and returns what went on the wire.
func sendScriptAt(t *testing.T, start time.Time, interval time.Duration) ([]*model.Event, *fakeClock) {
	t.Helper()
	clk := &fakeClock{t: start}
	var buf bytes.Buffer
	e := &emitter{w: &buf, now: clk.now, sleep: clk.sleep}
	if err := e.sendScript(scenario, interval, func(int, *model.Event) {}); err != nil {
		t.Fatal(err)
	}
	return wire(t, buf.Bytes()), clk
}

// Every scripted event is stamped when it is sent: consecutive events
// are -interval apart and keep the script's order, each with a fresh id,
// and the script itself is left untouched for the next run.
func TestScriptIsStampedWhenSent(t *testing.T) {
	start := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	got, clk := sendScriptAt(t, start, 400*time.Millisecond)
	if len(got) != len(scenario) {
		t.Fatalf("sent %d events, want the %d of the script", len(got), len(scenario))
	}
	ids := map[string]bool{}
	for i, ev := range got {
		if want := start.Add(time.Duration(i) * 400 * time.Millisecond); !ev.Timestamp.Equal(want) {
			t.Fatalf("event %d stamped %s, want %s", i+1, ev.Timestamp, want)
		}
		if ev.Type != scenario[i].Type || describe(ev) != describe(scenario[i]) {
			t.Fatalf("event %d is %s %s, want %s %s (script order)", i+1, ev.Type, describe(ev), scenario[i].Type, describe(scenario[i]))
		}
		if ev.ID == "" || ids[ev.ID] {
			t.Fatalf("event %d id %q is empty or repeated", i+1, ev.ID)
		}
		ids[ev.ID] = true
		if ev.Host != "LAB-WKS-01" || ev.Source != "simulate" {
			t.Fatalf("event %d identity %s/%s", i+1, ev.Host, ev.Source)
		}
	}
	// one more interval after the last event, before any extra phase
	if want := start.Add(time.Duration(len(scenario)) * 400 * time.Millisecond); !clk.t.Equal(want) {
		t.Fatalf("clock after the script = %s, want %s", clk.t, want)
	}
	for i, ev := range scenario {
		if ev.ID != "" || !ev.Timestamp.IsZero() {
			t.Fatalf("script event %d was stamped in place (id %q, time %s)", i+1, ev.ID, ev.Timestamp)
		}
	}
	again, _ := sendScriptAt(t, start, 400*time.Millisecond)
	if again[0].ID == got[0].ID {
		t.Fatal("a second run reused the first run's event ids")
	}
}

// The extra phases are spaced by their own flags, between events and
// not after the last: -burst-interval used to be printed and ignored.
func TestBeaconsAndBurstsAreSpacedByTheirIntervals(t *testing.T) {
	for _, tc := range []struct {
		name  string
		n     int
		every time.Duration
		next  func(int) *model.Event
	}{
		{"beacon", 12, 300 * time.Millisecond, beaconEvent},
		{"burst", 12, 20 * time.Millisecond, burstEvent},
	} {
		start := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
		clk := &fakeClock{t: start}
		var buf bytes.Buffer
		e := &emitter{w: &buf, now: clk.now, sleep: clk.sleep}
		if err := e.sendEvery(tc.n, tc.every, tc.next, func(int, *model.Event) {}); err != nil {
			t.Fatal(err)
		}
		got := wire(t, buf.Bytes())
		if len(got) != tc.n || len(clk.slept) != tc.n-1 {
			t.Fatalf("%s: %d events and %d pauses, want %d and %d", tc.name, len(got), len(clk.slept), tc.n, tc.n-1)
		}
		for i, ev := range got {
			if want := start.Add(time.Duration(i) * tc.every); !ev.Timestamp.Equal(want) {
				t.Fatalf("%s %d stamped %s, want %s", tc.name, i+1, ev.Timestamp, want)
			}
		}
		if tc.name == "burst" && got[11].File.Path != `C:\Users\Public\stage_011.dll` {
			t.Fatalf("burst order lost: last path %s", got[11].File.Path)
		}
	}
}

// Spacing the script never costs a detection. Through the shipped rules
// and kill chains, in process, the script at the default -interval
// raises exactly what it raised when every event carried the same
// instant, kill chains included: the whole script fits well inside the
// shortest sequence window.
func TestSpacingKeepsEveryDetection(t *testing.T) {
	seqDir := filepath.Join(repoRoot, "sequences")
	seqs, err := correlate.LoadDir(seqDir, nil)
	if err != nil {
		t.Fatal(err)
	}
	isSeq := map[string]bool{}
	shortest := time.Duration(0)
	for _, s := range seqs.Snapshot() {
		isSeq[s.ID] = true
		if w := time.Duration(s.WindowSeconds) * time.Second; shortest == 0 || w < shortest {
			shortest = w
		}
	}
	if span := time.Duration(len(scenario)-1) * *interval; span >= shortest {
		t.Fatalf("the script spans %s at the default -interval %s, past the shortest sequence window %s", span, *interval, shortest)
	}
	re, err := rules.LoadDir(filepath.Join(repoRoot, "rules"))
	if err != nil {
		t.Fatal(err)
	}
	runner := &inproc.Runner{Rules: re, SeqDir: seqDir}
	fired := func(interval time.Duration) map[string]int {
		sent, _ := sendScriptAt(t, time.Now().Add(-time.Hour), interval)
		sc := &inproc.Scenario{ID: "sim-devsensor"}
		for _, ev := range sent {
			sc.Events = append(sc.Events, inproc.Event{Event: ev})
		}
		res, err := runner.Run(sc)
		if err != nil {
			t.Fatal(err)
		}
		return res.Fired
	}
	spaced, sameInstant := fired(*interval), fired(0)
	if !maps.Equal(spaced, sameInstant) {
		t.Fatalf("spacing changed the detections:\nspaced       %v\nsame instant %v", spaced, sameInstant)
	}
	chains := 0
	for id := range spaced {
		if isSeq[id] {
			chains++
		}
	}
	if chains == 0 {
		t.Fatalf("the script completes no kill chain, so the comparison proves nothing: %v", spaced)
	}
	t.Logf("%d alert ids, %d kill chains, identical with and without spacing", len(spaced), chains)
}
