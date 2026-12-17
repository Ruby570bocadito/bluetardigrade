package store

import (
	"context"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
	"github.com/Ruby570bocadito/bluetardigrade/pkg/model"
)

func TestHorizonOfAnEmptyStore(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()
	if _, ok, err := s.OldestAlert(ctx, AlertQuery{}); ok || err != nil {
		t.Fatalf("oldest alert of an empty store: ok=%v err=%v", ok, err)
	}
	if _, ok, err := s.OldestEvent(ctx, EventQuery{}); ok || err != nil {
		t.Fatalf("oldest event of an empty store: ok=%v err=%v", ok, err)
	}
	if _, ok, err := s.FirstReceived(ctx); ok || err != nil {
		t.Fatalf("first reception of an empty store: ok=%v err=%v", ok, err)
	}
}

// The oldest record follows the declared timestamps and the host scope;
// the first reception follows arrival across both tables, so a backdated
// import does not make the store look older than it is.
func TestHorizonQueries(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()
	now := time.Now().UTC()
	old := now.Add(-48 * time.Hour)
	for _, a := range []alert.Alert{
		{ID: "a1", Timestamp: old.Format(time.RFC3339Nano), RuleID: "r", Severity: "low", Host: "H1"},
		{ID: "a2", Timestamp: now.Add(-time.Hour).Format(time.RFC3339Nano), RuleID: "r", Severity: "low", Host: "H2"},
	} {
		if err := s.InsertAlert(a); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.InsertEvent(ev("imported", "H3", model.TypeProcessCreate, "x", now.Add(-400*24*time.Hour))); err != nil {
		t.Fatal(err)
	}

	got, ok, err := s.OldestAlert(ctx, AlertQuery{Since: now, Until: now, Limit: 1})
	if err != nil || !ok || !got.Equal(old.Truncate(time.Nanosecond)) {
		t.Fatalf("oldest alert = %s ok=%v err=%v, want %s (time bounds ignored)", got, ok, err, old)
	}
	got, ok, err = s.OldestAlert(ctx, AlertQuery{Scoped: true, HostIn: []string{"h2"}})
	if err != nil || !ok || got.Before(now.Add(-2*time.Hour)) {
		t.Fatalf("scoped oldest alert = %s ok=%v err=%v: another group's alert leaked in", got, ok, err)
	}
	if _, ok, _ := s.OldestAlert(ctx, AlertQuery{Scoped: true}); ok {
		t.Fatal("a scope with no host must match nothing")
	}
	if got, ok, _ := s.OldestEvent(ctx, EventQuery{}); !ok || got.After(now.Add(-399*24*time.Hour)) {
		t.Fatalf("oldest event = %s ok=%v", got, ok)
	}

	first, ok, err := s.FirstReceived(ctx)
	if err != nil || !ok || first.Before(now.Add(-time.Minute)) {
		t.Fatalf("first reception = %s ok=%v err=%v: arrival, not the declared time", first, ok, err)
	}
	// an older arrival in either table moves it back
	age(t, s, "events", 30*time.Hour)
	if first, _, _ = s.FirstReceived(ctx); first.After(now.Add(-29 * time.Hour)) {
		t.Fatalf("first reception after ageing the events = %s", first)
	}
}
