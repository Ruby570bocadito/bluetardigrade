package threshold

import (
	"fmt"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
)

// A threshold alert carries the original time of the event that
// tripped it; timestamp stays the engine clock the caller passed in,
// here a few seconds behind the host's (transport delay).
func TestThresholdAlertCarriesTheTrippingEventTime(t *testing.T) {
	d := loadForTest(t, defSimple)
	var got []alert.Alert
	d.SetEmit(func(a alert.Alert) { got = append(got, a) })
	var now time.Time
	for i := 1; i <= 5; i++ {
		at := t0.Add(time.Duration(i)*time.Second + 300*time.Millisecond)
		now = at.Add(3 * time.Second)
		d.Observe(evFile(fmt.Sprintf("e%d", i), at), now)
	}
	if len(got) != 1 {
		t.Fatalf("fired %d alerts, want 1", len(got))
	}
	a := got[0]
	want := t0.Add(5*time.Second + 300*time.Millisecond).UTC().Format(time.RFC3339Nano)
	if a.EventID != "e5" || a.EventTime != want {
		t.Fatalf("event %q at %q, want e5 at %q", a.EventID, a.EventTime, want)
	}
	if a.Timestamp != now.UTC().Format(time.RFC3339Nano) {
		t.Fatalf("timestamp = %q, want the engine clock %s", a.Timestamp, now.UTC().Format(time.RFC3339Nano))
	}
}
