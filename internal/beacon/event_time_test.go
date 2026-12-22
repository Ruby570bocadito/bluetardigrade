package beacon

import (
	"fmt"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
)

// A beacon alert carries the original time of the connection that
// completed the detection: the newest beacon connection, the one
// event_id names. Connections without a time leave it empty.
func TestBeaconAlertCarriesTheLatestConnectionTime(t *testing.T) {
	m, err := LoadFile(writeProfiles(t, strictProfile), nil)
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 9, 30, 12, 0, 0, 0, time.UTC)
	var got []alert.Alert
	m.SetEmit(func(a alert.Alert) { got = append(got, a) })
	for i := 0; i < 8; i++ { // min_count 8: the eighth connection fires
		e := netEv("LAB-WKS-01", "185.220.101.47", "", 443)
		e.ID = fmt.Sprintf("c%d", i)
		e.Timestamp = base.Add(time.Duration(i) * time.Second)
		m.Observe(e, e.Timestamp.Add(400*time.Millisecond))
	}
	if len(got) != 1 {
		t.Fatalf("emitted %d alerts, want 1", len(got))
	}
	if a := got[0]; a.EventID != "c7" || a.EventTime != "2026-09-30T12:00:07Z" {
		t.Fatalf("event %q at %q, want c7 at 2026-09-30T12:00:07Z", a.EventID, a.EventTime)
	}

	got = nil
	feedRegular(m, 8, time.Second, "LAB-WKS-02", "185.220.101.47", "", 443, base)
	if len(got) != 1 || got[0].EventTime != "" {
		t.Fatalf("alerts %+v: want one alert without event_time (connections carried no time)", got)
	}
}
