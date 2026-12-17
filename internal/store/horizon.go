package store

import (
	"context"
	"database/sql"
	"fmt"
	"time"
)

// The horizon queries tell the reports how far back the store's records
// reach, so a 30-day report over a 72-hour retention says it is partial
// instead of presenting three days as thirty. Every one is a MIN over an
// indexed column (ts or received_at): one index seek, whatever the size.

// OldestAlert returns the timestamp of the oldest alert matching q's
// host and scope filters (its time bounds and limit are ignored); ok is
// false when there is none.
func (s *Store) OldestAlert(ctx context.Context, q AlertQuery) (at time.Time, ok bool, err error) {
	q.Since, q.Until = time.Time{}, time.Time{}
	where, args := alertWhere(q)
	return s.minNanos(ctx, `SELECT MIN(ts) FROM alerts `+where, args, "oldest alert")
}

// OldestEvent is OldestAlert for events.
func (s *Store) OldestEvent(ctx context.Context, q EventQuery) (at time.Time, ok bool, err error) {
	q.Since, q.Until = time.Time{}, time.Time{}
	where, args := eventWhere(q)
	return s.minNanos(ctx, `SELECT MIN(ts) FROM events `+where, args, "oldest event")
}

// FirstReceived returns the earliest reception the store still holds,
// across events and alerts. Retention prunes both tables by reception
// time with the same cutoff, so every record the engine received after
// this instant is still in the store: it is where the store's
// continuous record starts (the engine's own downtime aside, which no
// store can see). ok is false when the store holds nothing.
func (s *Store) FirstReceived(ctx context.Context) (at time.Time, ok bool, err error) {
	return s.minNanos(ctx, `SELECT MIN(m) FROM (
        SELECT MIN(received_at) AS m FROM events
        UNION ALL
        SELECT MIN(received_at) AS m FROM alerts)`, nil, "first reception")
}

func (s *Store) minNanos(ctx context.Context, query string, args []any, what string) (time.Time, bool, error) {
	var v sql.NullInt64
	if err := s.db.QueryRowContext(ctx, query, args...).Scan(&v); err != nil {
		return time.Time{}, false, fmt.Errorf("store: %s: %w", what, err)
	}
	if !v.Valid {
		return time.Time{}, false, nil
	}
	return time.Unix(0, v.Int64).UTC(), true, nil
}
