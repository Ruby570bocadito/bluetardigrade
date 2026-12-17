package forensic

import (
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

func timelineIDs(b *Bundle) []string {
	ids := make([]string, len(b.Timeline))
	for i, ev := range b.Timeline {
		ids[i] = ev.ID
	}
	return ids
}

// The ring is in arrival order; the bundle timeline is in event-time
// order, oldest first, and events stamped with the same instant keep
// the order they arrived in. The bundle states the trigger's own time
// next to the engine's capture time.
func TestTimelineIsOrderedByEventTime(t *testing.T) {
	r := New(t.TempDir())
	trigger := base.Add(2*time.Hour + 500*time.Millisecond) // the host runs two hours ahead
	for _, e := range []struct {
		id string
		at time.Time
	}{
		{"late-c", trigger.Add(-1 * time.Minute)},
		{"tie-1", trigger.Add(-3 * time.Minute)},
		{"a", trigger.Add(-4 * time.Minute)},
		{"tie-2", trigger.Add(-3 * time.Minute)},
		{"ev-0123456789abcdef", trigger},
		{"b", trigger.Add(-2 * time.Minute)},
	} {
		r.ObserveEvent(mkEvent(e.id, "lab-01", model.TypeProcessCreate, e.at))
	}
	a := mkAlert("0123456789abcdef", "lab-01", "high", base.Format(time.RFC3339))
	if _, ok, err := r.Capture(a, base); err != nil || !ok {
		t.Fatalf("Capture: ok=%v err=%v", ok, err)
	}
	b, err := r.Load(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := strings.Join(timelineIDs(b), ","), "a,tie-1,tie-2,b,late-c,ev-0123456789abcdef"; got != want {
		t.Fatalf("timeline order = %s, want %s", got, want)
	}
	if b.TriggerTime != "2026-10-01T14:00:00.5Z" {
		t.Fatalf("trigger_time = %q, want the trigger's own time", b.TriggerTime)
	}
	if b.CapturedAt != base.Format(time.RFC3339Nano) {
		t.Fatalf("captured_at = %q, want the engine clock", b.CapturedAt)
	}
}

// When the window overflows the cap, the events kept are the ones
// closest in time to the trigger, whatever order they arrived in: a
// backlog delivered newest first must not leave only its oldest part.
func TestTimelineKeepsTheNewestEventsByTime(t *testing.T) {
	r := New(t.TempDir())
	for i := 0; i < timelineCap+50; i++ { // arrives newest first
		r.ObserveEvent(mkEvent(fmt.Sprintf("e%04d", i), "lab-01",
			model.TypeProcessCreate, base.Add(-time.Duration(i)*time.Second)))
	}
	a := mkAlert("0123456789abcdef", "lab-01", "critical", base.Format(time.RFC3339))
	if _, ok, err := r.Capture(a, base); err != nil || !ok {
		t.Fatalf("Capture: ok=%v err=%v", ok, err)
	}
	b, err := r.Load(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	ids := timelineIDs(b)
	if len(ids) != timelineCap || ids[0] != "e0199" || ids[timelineCap-1] != "e0000" {
		t.Fatalf("kept %d events from %s to %s, want %d from e0199 to e0000",
			len(ids), ids[0], ids[len(ids)-1], timelineCap)
	}
}

// The alert's event_time anchors the window and names the trigger time
// even when the ring no longer holds the trigger, and it wins over an
// older event that reused the trigger's id (a replayed id must not drag
// the window back to the first copy).
func TestTriggerTimeComesFromTheAlert(t *testing.T) {
	r := New(t.TempDir())
	trigger := base.Add(-90 * time.Minute) // the host runs behind the engine
	r.ObserveEvent(mkEvent("ev-0123456789abcdef", "lab-01", model.TypeProcessCreate, trigger.Add(-time.Hour)))
	r.ObserveEvent(mkEvent("context", "lab-01", model.TypeNetworkConnect, trigger.Add(-2*time.Minute)))
	r.ObserveEvent(mkEvent("near-alert", "lab-01", model.TypeFileWrite, base.Add(-time.Minute)))
	a := mkAlert("0123456789abcdef", "lab-01", "high", base.Format(time.RFC3339))
	a.EventTime = trigger.Format(time.RFC3339Nano)
	if _, ok, err := r.Capture(a, base); err != nil || !ok {
		t.Fatalf("Capture: ok=%v err=%v", ok, err)
	}
	b, err := r.Load(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if b.TriggerTime != "2026-10-01T10:30:00Z" {
		t.Fatalf("trigger_time = %q, want the alert's event_time", b.TriggerTime)
	}
	// the stale copy of the id rides along (the trigger's id is always
	// kept), the window reaches back from the real trigger time
	if got := strings.Join(timelineIDs(b), ","); got != "ev-0123456789abcdef,context" {
		t.Fatalf("timeline = %s, want the old copy and the context before the trigger", got)
	}
}

// Without event_time, the newest ring event with the trigger's id gives
// the time: the event loop records the trigger right before the alert,
// so an older event with the same id is a stale duplicate.
func TestTriggerTimePrefersTheNewestCopyOfTheID(t *testing.T) {
	r := New(t.TempDir())
	r.ObserveEvent(mkEvent("ev-0123456789abcdef", "lab-01", model.TypeProcessCreate, base.Add(-time.Hour)))
	r.ObserveEvent(mkEvent("context", "lab-01", model.TypeNetworkConnect, base.Add(-2*time.Minute)))
	r.ObserveEvent(mkEvent("ev-0123456789abcdef", "lab-01", model.TypeProcessCreate, base.Add(-time.Second)))
	a := mkAlert("0123456789abcdef", "lab-01", "high", base.Format(time.RFC3339))
	if _, ok, err := r.Capture(a, base); err != nil || !ok {
		t.Fatalf("Capture: ok=%v err=%v", ok, err)
	}
	b, err := r.Load(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := base.Add(-time.Second).Format(time.RFC3339Nano); b.TriggerTime != want {
		t.Fatalf("trigger_time = %q, want %q (the newest copy)", b.TriggerTime, want)
	}
	if got := strings.Join(timelineIDs(b), ","); got != "ev-0123456789abcdef,context,ev-0123456789abcdef" {
		t.Fatalf("timeline = %s: the context before the trigger was lost", got)
	}
}

// An alert with no triggering event (a silent sensor) has no trigger
// time: the field is left out and the window reaches back from the
// alert, as the window text says.
func TestBundleWithoutTriggerOmitsTriggerTime(t *testing.T) {
	r := New(t.TempDir())
	r.ObserveEvent(mkEvent("before", "lab-01", model.TypeProcessCreate, base.Add(-time.Minute)))
	a := mkAlert("0123456789abcdef", "lab-01", "high", base.Format(time.RFC3339))
	a.EventID = ""
	path, ok, err := r.Capture(a, base)
	if err != nil || !ok {
		t.Fatalf("Capture: ok=%v err=%v", ok, err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "trigger_time") {
		t.Fatalf("a bundle without a trigger names a trigger time:\n%s", data)
	}
	b, err := r.Load(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(timelineIDs(b), ","); got != "before" {
		t.Fatalf("timeline = %s, want the event before the alert", got)
	}
}
