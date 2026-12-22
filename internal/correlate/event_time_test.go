package correlate

import (
	"testing"
	"time"
)

// A completed chain carries the original time of the event that
// completed it (the one event_id names), not the engine's clock: here
// the completing hit arrives late, older than a step already seen, and
// event_time still follows that event.
func TestSequenceAlertCarriesTheCompletingEventTime(t *testing.T) {
	var c collector
	m, err := LoadDir(writeSeq(t, seqYAML), c.emit)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	m.Observe(ev("H1", 0), "Regla A")
	m.Observe(ev("H1", 40*time.Second), "Regla B")
	last := ev("H1", 25*time.Second+250*time.Millisecond)
	last.ID = "ev-completes"
	m.Observe(last, "Regla C")
	if c.count() != 1 {
		t.Fatalf("alerts = %d, want 1", c.count())
	}
	a := c.alerts[0]
	if a.EventID != "ev-completes" {
		t.Fatalf("event_id = %q, want the completing event", a.EventID)
	}
	if a.EventTime != "2026-01-01T12:00:25.25Z" {
		t.Fatalf("event_time = %q, want the completing event's own time", a.EventTime)
	}
	raised, err := time.Parse(time.RFC3339Nano, a.Timestamp)
	if err != nil || time.Since(raised) > time.Minute {
		t.Fatalf("timestamp %q must stay the engine clock at completion (%v)", a.Timestamp, err)
	}
}
