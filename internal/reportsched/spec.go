// Package reportsched writes the scheduled executive report (REP-2 of
// the threat model). At each due time of -report-schedule it builds the
// executive summary over the schedule's period (a day or a week), writes
// it as Markdown and JSON into -report-dir — atomically, mode 0600, never
// over an existing file — records the run in <dir>/reports-audit.jsonl
// and, when notification channels are configured, sends a short summary
// with the console link.
//
// The API serves back only what this package wrote: a name must follow
// the strict pattern AND appear in the audit log, it never leaves the
// directory, and a download is refused when the bytes no longer match
// the hash recorded when they were written.
//
// Runs missed while the engine was down are not made up afterwards: the
// next due time is always computed from the clock at startup, and one
// found long past after a suspension is skipped and logged.
package reportsched

import (
	"fmt"
	"regexp"
	"strconv"
	"time"
)

// Spec is a parsed -report-schedule value: off, daily at a local time,
// or weekly on a weekday at a local time.
type Spec struct {
	every   string // "" (off) | "daily" | "weekly"
	weekday time.Weekday
	hour    int
	minute  int
}

var (
	dailyRe  = regexp.MustCompile(`^daily@([01][0-9]|2[0-3]):([0-5][0-9])$`)
	weeklyRe = regexp.MustCompile(`^weekly@(mon|tue|wed|thu|fri|sat|sun)@([01][0-9]|2[0-3]):([0-5][0-9])$`)
	weekdays = map[string]time.Weekday{
		"mon": time.Monday, "tue": time.Tuesday, "wed": time.Wednesday, "thu": time.Thursday,
		"fri": time.Friday, "sat": time.Saturday, "sun": time.Sunday,
	}
	weekdayNames = map[time.Weekday]string{
		time.Monday: "mon", time.Tuesday: "tue", time.Wednesday: "wed", time.Thursday: "thu",
		time.Friday: "fri", time.Saturday: "sat", time.Sunday: "sun",
	}
)

// Parse reads a -report-schedule value. Only the documented forms pass,
// exactly as written: "off", "daily@HH:MM" or "weekly@<day>@HH:MM" with
// a 24-hour local time and a lower-case three-letter English day.
func Parse(s string) (Spec, error) {
	if s == "off" {
		return Spec{}, nil
	}
	atoi := func(v string) int { n, _ := strconv.Atoi(v); return n }
	if m := dailyRe.FindStringSubmatch(s); m != nil {
		return Spec{every: "daily", hour: atoi(m[1]), minute: atoi(m[2])}, nil
	}
	if m := weeklyRe.FindStringSubmatch(s); m != nil {
		return Spec{every: "weekly", weekday: weekdays[m[1]], hour: atoi(m[2]), minute: atoi(m[3])}, nil
	}
	return Spec{}, fmt.Errorf("-report-schedule %q: use off, daily@HH:MM or weekly@DAY@HH:MM (24-hour local time, DAY one of mon tue wed thu fri sat sun), e.g. daily@07:30 or weekly@mon@08:00", s)
}

// Off reports whether no report is scheduled.
func (s Spec) Off() bool { return s.every == "" }

// String is the canonical form, the one Parse accepts.
func (s Spec) String() string {
	switch s.every {
	case "daily":
		return fmt.Sprintf("daily@%02d:%02d", s.hour, s.minute)
	case "weekly":
		return fmt.Sprintf("weekly@%s@%02d:%02d", weekdayNames[s.weekday], s.hour, s.minute)
	}
	return "off"
}

// Period is how much time each report covers: the day or the week that
// ends at its due time.
func (s Spec) Period() time.Duration {
	if s.every == "weekly" {
		return 7 * 24 * time.Hour
	}
	return 24 * time.Hour
}

// Preset is the report window preset of the period.
func (s Spec) Preset() string {
	if s.every == "weekly" {
		return "7d"
	}
	return "24h"
}

// Next is the first due time strictly after after, in loc. Calendar
// days are walked in loc, so a daylight-saving change moves nothing but
// the offset; a local time the change skips runs at the instant
// time.Date normalizes it to.
func (s Spec) Next(after time.Time, loc *time.Location) time.Time {
	if s.Off() {
		return time.Time{}
	}
	local := after.In(loc)
	y, m, d := local.Date()
	for i := 0; i <= 8; i++ {
		day := time.Date(y, m, d+i, 12, 0, 0, 0, loc)
		if s.every == "weekly" && day.Weekday() != s.weekday {
			continue
		}
		due := time.Date(y, m, d+i, s.hour, s.minute, 0, 0, loc)
		if due.After(after) {
			return due
		}
	}
	// unreachable: a daily spec matches within two days, a weekly one
	// within eight
	return time.Time{}
}
