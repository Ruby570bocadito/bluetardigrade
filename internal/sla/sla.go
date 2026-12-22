// Package sla holds the triage service levels of the SOC: per alert
// severity, how long an alert may wait for its first response (leaving
// "new": acknowledged or closed) and for its close, both measured from
// the alert's own timestamp, the engine clock at detection.
//
// The defaults are the policy the reports apply when the engine runs
// without -sla: critical 15m/4h, high 1h/24h, medium 4h/72h and low
// 24h/168h. Informational alerts are not measured: they record context,
// not work an operator owes anyone.
//
// The -sla file overrides any of the four severities:
//
//	version: 1
//	targets:
//	  critical: {respond: 10m, close: 2h}
//	  high:     {respond: 30m, close: 12h}
//
// Severities the file leaves out keep their default. Every value is a
// positive duration ("90s", "15m", "4h", "7d"); the close target can
// never be shorter than the respond target, and no target is longer
// than a year. Same input standard as every YAML the engine reads:
// unknown keys, a wrong version, an info entry or an unreadable value
// are errors that stop the engine at startup, because a service level
// the operator believes is armed must never silently fall back.
package sla

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/yamlcheck"
	"gopkg.in/yaml.v3"
)

// Version is the file format this engine reads.
const Version = 1

// MaxFileBytes caps the -sla file: four severities fit in a few hundred
// bytes, so anything near the cap is a mistake, not a policy.
const MaxFileBytes = 64 << 10

// MaxTarget bounds every target: a service level measured in years is a
// typo, and the bound keeps the day arithmetic far from overflow.
const MaxTarget = 365 * 24 * time.Hour

// Severities are the measured severities, most severe first: the order
// every report lists them in.
var Severities = []string{"critical", "high", "medium", "low"}

// Target is the service level of one severity.
type Target struct {
	Respond time.Duration // detection -> first response
	Close   time.Duration // detection -> close
}

// SeverityTarget is one row of a policy listing.
type SeverityTarget struct {
	Severity string
	Target
}

// Policy is the set of targets in use. The zero value is the default
// policy, so a report built without one measures against the defaults
// rather than against nothing.
type Policy struct {
	path    string            // "" = the defaults
	targets map[string]Target // nil = the defaults
}

func defaults() map[string]Target {
	return map[string]Target{
		"critical": {Respond: 15 * time.Minute, Close: 4 * time.Hour},
		"high":     {Respond: time.Hour, Close: 24 * time.Hour},
		"medium":   {Respond: 4 * time.Hour, Close: 72 * time.Hour},
		"low":      {Respond: 24 * time.Hour, Close: 168 * time.Hour},
	}
}

// Default returns the default policy.
func Default() Policy { return Policy{} }

// Source names where the targets come from: "default" or "file".
func (p Policy) Source() string {
	if p.path == "" {
		return "default"
	}
	return "file"
}

// Path is the file the policy was loaded from ("" for the defaults).
func (p Policy) Path() string { return p.path }

// Target returns the targets of one severity (any case). Info and
// unknown severities are not measured: ok is false.
func (p Policy) Target(severity string) (Target, bool) {
	t := p.targets
	if t == nil {
		t = defaults()
	}
	got, ok := t[strings.ToLower(strings.TrimSpace(severity))]
	return got, ok
}

// List returns the targets in the report order (critical..low).
func (p Policy) List() []SeverityTarget {
	out := make([]SeverityTarget, 0, len(Severities))
	for _, sev := range Severities {
		t, _ := p.Target(sev)
		out = append(out, SeverityTarget{Severity: sev, Target: t})
	}
	return out
}

// String is the one-line form the engine prints at startup.
func (p Policy) String() string {
	parts := make([]string, 0, len(Severities))
	for _, st := range p.List() {
		parts = append(parts, st.Severity+" "+FormatDuration(st.Respond)+"/"+FormatDuration(st.Close))
	}
	return strings.Join(parts, ", ")
}

type fileFormat struct {
	Version int                     `yaml:"version"`
	Targets map[string]targetFormat `yaml:"targets"`
}

type targetFormat struct {
	Respond string `yaml:"respond"`
	Close   string `yaml:"close"`
}

// Load reads and validates the -sla file. A missing file is an error
// like a malformed one: the operator named it, so the engine must not
// quietly measure against something else.
func Load(path string) (Policy, error) {
	info, err := os.Stat(path)
	if err != nil {
		return Policy{}, fmt.Errorf("sla: %w", err)
	}
	if info.Size() > MaxFileBytes {
		return Policy{}, fmt.Errorf("sla: %s is %d bytes; the cap is %d", path, info.Size(), MaxFileBytes)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return Policy{}, fmt.Errorf("sla: %w", err)
	}
	p, err := Parse(path, data)
	if err != nil {
		return Policy{}, err
	}
	return p, nil
}

// Parse validates the bytes of an -sla file; name labels the errors and
// becomes the policy's path.
func Parse(name string, data []byte) (Policy, error) {
	fail := func(format string, args ...any) (Policy, error) {
		return Policy{}, fmt.Errorf("sla: %s: "+format, append([]any{name}, args...)...)
	}
	if len(data) > MaxFileBytes {
		return fail("%d bytes; the cap is %d", len(data), MaxFileBytes)
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return fail("the file is empty: declare version: %d and the targets to change, or drop -sla to keep the defaults", Version)
	}
	if err := yamlcheck.Guard(name, data); err != nil {
		return Policy{}, err
	}
	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)
	var f fileFormat
	if err := dec.Decode(&f); err != nil && !errors.Is(err, io.EOF) {
		return fail("not a valid SLA file: %v", err)
	}
	if f.Version != Version {
		return fail("version %d; this engine reads version %d", f.Version, Version)
	}
	if len(f.Targets) == 0 {
		return fail("no targets: list the severities to change under targets (critical, high, medium, low)")
	}
	targets := defaults()
	for sev, tf := range f.Targets {
		if sev == "info" {
			return fail("info alerts are not measured against a service level: remove the info entry")
		}
		if _, known := targets[sev]; !known {
			return fail("unknown severity %q (valid: %s)", sev, strings.Join(Severities, ", "))
		}
		respond, err := parseTarget(tf.Respond)
		if err != nil {
			return fail("%s respond: %v", sev, err)
		}
		closeAfter, err := parseTarget(tf.Close)
		if err != nil {
			return fail("%s close: %v", sev, err)
		}
		if respond > closeAfter {
			return fail("%s: the respond target (%s) is longer than the close target (%s); an alert cannot be closed before it is answered",
				sev, FormatDuration(respond), FormatDuration(closeAfter))
		}
		targets[sev] = Target{Respond: respond, Close: closeAfter}
	}
	return Policy{path: name, targets: targets}, nil
}

// dayRe is the day form the report windows accept too ("7d", "1.5d").
var dayRe = regexp.MustCompile(`^(\d+(?:\.\d+)?)d$`)

func parseTarget(s string) (time.Duration, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, errors.New("missing: every listed severity needs both respond and close")
	}
	d, err := ParseDuration(s)
	if err != nil {
		return 0, err
	}
	if d <= 0 {
		return 0, fmt.Errorf("%q is not a positive duration", s)
	}
	if d > MaxTarget {
		return 0, fmt.Errorf("%q is longer than a year", s)
	}
	return d, nil
}

// maxDays keeps a day count inside time.Duration (about 292 years).
const maxDays = 100000

// ParseDuration reads a Go duration ("15m", "4h") or a day count
// ("7d", "1.5d").
func ParseDuration(s string) (time.Duration, error) {
	if m := dayRe.FindStringSubmatch(s); m != nil {
		days, err := strconv.ParseFloat(m[1], 64)
		if err != nil || days > maxDays {
			return 0, fmt.Errorf("%q is not a usable duration", s)
		}
		return time.Duration(days * float64(24*time.Hour)), nil
	}
	d, err := time.ParseDuration(s)
	if err != nil {
		return 0, fmt.Errorf("%q is not a duration (examples: 15m, 4h, 7d)", s)
	}
	return d, nil
}

// FormatDuration writes a duration the way people read service levels:
// "15m", "4h", "1d", "1h30m", "3d12h". Whole seconds below a minute
// stay visible ("90s" reads "1m30s").
func FormatDuration(d time.Duration) string {
	if d <= 0 {
		return "0s"
	}
	var b strings.Builder
	for _, u := range []struct {
		size time.Duration
		unit string
	}{{24 * time.Hour, "d"}, {time.Hour, "h"}, {time.Minute, "m"}, {time.Second, "s"}} {
		if n := d / u.size; n > 0 {
			b.WriteString(strconv.FormatInt(int64(n), 10) + u.unit)
			d -= n * u.size
		}
	}
	if b.Len() == 0 {
		return d.String()
	}
	return b.String()
}
