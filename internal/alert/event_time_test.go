package alert

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/rules"
	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

// A rule alert keeps two times: timestamp is the engine's clock when it
// was raised, event_time the triggering event's own time as the host
// reported it, normalized to UTC but otherwise untouched.
func TestRaiseKeepsTheTriggeringEventTime(t *testing.T) {
	var got []Alert
	out := &strings.Builder{}
	m := New(out, func(a Alert) { got = append(got, a) })
	hit := rules.Hit{Rule: &rules.Rule{ID: "r1", Name: "n", Severity: rules.SevHigh}}
	// an old event, imported from a host whose clock runs in UTC+1
	at := time.Date(2026, 3, 1, 9, 30, 15, 123456789, time.FixedZone("UTC+1", 3600))
	before := time.Now()
	m.Raise(&model.Event{ID: "e1", Type: model.TypeProcessCreate, Host: "h", Timestamp: at,
		Process: &model.Process{PID: 7, Name: "x.exe"}}, hit)
	if len(got) != 1 {
		t.Fatalf("raised %d alerts, want 1", len(got))
	}
	a := got[0]
	if a.EventTime != "2026-03-01T08:30:15.123456789Z" {
		t.Fatalf("event_time = %q, want the event's own time in UTC", a.EventTime)
	}
	raised, err := time.Parse(time.RFC3339Nano, a.Timestamp)
	if err != nil {
		t.Fatalf("timestamp %q: %v", a.Timestamp, err)
	}
	if raised.Before(before.Add(-time.Second)) || raised.After(time.Now().Add(time.Second)) {
		t.Fatalf("timestamp %s is not the engine clock at the raise", a.Timestamp)
	}
	if !strings.Contains(out.String(), `"event_time":"2026-03-01T08:30:15.123456789Z"`) {
		t.Fatalf("the JSON line lacks event_time: %s", out.String())
	}
}

// The event time is evidence: a clock far ahead of the engine is kept
// as reported (the detectors clamp their windows on their own), and an
// event without a time leaves the field out of the payload.
func TestEventTimeIsNeverClampedAndOmittedWhenUnknown(t *testing.T) {
	ahead := time.Now().Add(72 * time.Hour).UTC()
	if got := EventTimeOf(&model.Event{Timestamp: ahead}); got != ahead.Format(time.RFC3339Nano) {
		t.Fatalf("a future event time was changed: %q, want %q", got, ahead.Format(time.RFC3339Nano))
	}
	if got := EventTimeOf(&model.Event{}); got != "" {
		t.Fatalf("zero event time = %q, want empty", got)
	}
	if got := EventTimeOf(nil); got != "" {
		t.Fatalf("nil event = %q, want empty", got)
	}

	var got []Alert
	m := New(&strings.Builder{}, func(a Alert) { got = append(got, a) })
	hit := rules.Hit{Rule: &rules.Rule{ID: "r1", Name: "n", Severity: rules.SevLow}}
	m.Raise(&model.Event{ID: "e2", Type: model.TypeProcessCreate, Host: "h",
		Process: &model.Process{PID: 8, Name: "y.exe"}}, hit)
	if len(got) != 1 || got[0].EventTime != "" {
		t.Fatalf("alerts %+v: want one alert with no event_time", got)
	}
	raw, err := json.Marshal(got[0])
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "event_time") {
		t.Fatalf("an unknown event time must be left out: %s", raw)
	}
}
