package sla

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDefaults(t *testing.T) {
	p := Default()
	if p.Source() != "default" || p.Path() != "" {
		t.Fatalf("default policy source %q path %q", p.Source(), p.Path())
	}
	want := map[string]Target{
		"critical": {15 * time.Minute, 4 * time.Hour},
		"high":     {time.Hour, 24 * time.Hour},
		"medium":   {4 * time.Hour, 72 * time.Hour},
		"low":      {24 * time.Hour, 168 * time.Hour},
	}
	for sev, tg := range want {
		got, ok := p.Target(sev)
		if !ok || got != tg {
			t.Fatalf("%s = %+v ok=%v, want %+v", sev, got, ok, tg)
		}
	}
	if got, ok := p.Target(" HIGH "); !ok || got.Respond != time.Hour {
		t.Fatalf("severity lookup must ignore case and spaces: %+v %v", got, ok)
	}
	for _, sev := range []string{"info", "", "warning"} {
		if _, ok := p.Target(sev); ok {
			t.Fatalf("%q must not be measured", sev)
		}
	}
	list := p.List()
	if len(list) != 4 || list[0].Severity != "critical" || list[3].Severity != "low" {
		t.Fatalf("list order = %+v", list)
	}
	if s := p.String(); s != "critical 15m/4h, high 1h/1d, medium 4h/3d, low 1d/7d" {
		t.Fatalf("startup line = %q", s)
	}
}

func TestParseOverridesSomeSeverities(t *testing.T) {
	p, err := Parse("sla.yaml", []byte("version: 1\ntargets:\n  critical: {respond: 10m, close: 2h}\n  low:\n    respond: 2d\n    close: 14d\n"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if p.Source() != "file" || p.Path() != "sla.yaml" {
		t.Fatalf("source %q path %q", p.Source(), p.Path())
	}
	if got, _ := p.Target("critical"); got != (Target{10 * time.Minute, 2 * time.Hour}) {
		t.Fatalf("critical = %+v", got)
	}
	if got, _ := p.Target("low"); got != (Target{48 * time.Hour, 14 * 24 * time.Hour}) {
		t.Fatalf("low = %+v", got)
	}
	// severities the file leaves out keep their default
	if got, _ := p.Target("high"); got != (Target{time.Hour, 24 * time.Hour}) {
		t.Fatalf("high = %+v", got)
	}
}

func TestParseRejectsWhatCannotBeHonored(t *testing.T) {
	cases := map[string]string{
		"": "empty",
		"version: 2\ntargets: {critical: {respond: 1m, close: 1h}}": "version 2",
		"version: 1\n": "no targets",
		"version: 1\ntargets: {info: {respond: 1m, close: 1h}}":                 "info alerts are not measured",
		"version: 1\ntargets: {urgent: {respond: 1m, close: 1h}}":               "unknown severity",
		"version: 1\ntargets: {Critical: {respond: 1m, close: 1h}}":             "unknown severity",
		"version: 1\ntargets: {high: {respond: 1m}}":                            "missing",
		"version: 1\ntargets: {high: {respond: 0s, close: 1h}}":                 "not a positive duration",
		"version: 1\ntargets: {high: {respond: -5m, close: 1h}}":                "not a positive duration",
		"version: 1\ntargets: {high: {respond: soon, close: 1h}}":               "not a duration",
		"version: 1\ntargets: {high: {respond: 15, close: 1h}}":                 "not a duration",
		"version: 1\ntargets: {high: {respond: 2h, close: 1h}}":                 "longer than the close target",
		"version: 1\ntargets: {high: {respond: 1h, close: 400d}}":               "longer than a year",
		"version: 1\ntargets: {high: {respond: 1h, close: 999999999d}}":         "not a usable duration",
		"version: 1\ntargets: {high: {respond: 1h, close: 2h, x: 1}}":           "not a valid SLA file",
		"version: 1\nescalate: true\ntargets: {high: {respond: 1h, close: 2h}}": "not a valid SLA file",
	}
	for in, want := range cases {
		_, err := Parse("sla.yaml", []byte(in))
		if err == nil {
			t.Fatalf("accepted %q", in)
		}
		if !strings.Contains(err.Error(), want) || !strings.Contains(err.Error(), "sla.yaml") {
			t.Fatalf("%q: error %q does not say %q with the file name", in, err, want)
		}
	}
	// equal targets are a legitimate (strict) policy
	if _, err := Parse("sla.yaml", []byte("version: 1\ntargets: {high: {respond: 1h, close: 1h}}")); err != nil {
		t.Fatalf("respond == close rejected: %v", err)
	}
}

func TestLoad(t *testing.T) {
	dir := t.TempDir()
	if _, err := Load(filepath.Join(dir, "absent.yaml")); err == nil {
		t.Fatal("a named file that does not exist must stop the engine, not fall back")
	}
	big := filepath.Join(dir, "big.yaml")
	if err := os.WriteFile(big, []byte("version: 1\n"+strings.Repeat("#", MaxFileBytes)), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(big); err == nil || !strings.Contains(err.Error(), "cap") {
		t.Fatalf("oversized file: %v", err)
	}
	good := filepath.Join(dir, "sla.yaml")
	if err := os.WriteFile(good, []byte("version: 1\ntargets:\n  medium: {respond: 2h, close: 1d}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	p, err := Load(good)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if got, _ := p.Target("medium"); got != (Target{2 * time.Hour, 24 * time.Hour}) || p.Path() != good {
		t.Fatalf("medium = %+v from %q", got, p.Path())
	}
}

// The example the repository ships must load as it is, and spell out
// the defaults, so copying it changes nothing until it is edited.
func TestExampleFileIsTheDefaults(t *testing.T) {
	p, err := Load(filepath.Join("..", "..", "sla.example.yaml"))
	if err != nil {
		t.Fatalf("sla.example.yaml: %v", err)
	}
	for _, st := range Default().List() {
		if got, _ := p.Target(st.Severity); got != st.Target {
			t.Fatalf("example %s = %+v, default %+v", st.Severity, got, st.Target)
		}
	}
}

func TestFormatAndParseDuration(t *testing.T) {
	for d, want := range map[time.Duration]string{
		15 * time.Minute:       "15m",
		4 * time.Hour:          "4h",
		24 * time.Hour:         "1d",
		168 * time.Hour:        "7d",
		90 * time.Minute:       "1h30m",
		84 * time.Hour:         "3d12h",
		90 * time.Second:       "1m30s",
		0:                      "0s",
		500 * time.Millisecond: "500ms",
	} {
		if got := FormatDuration(d); got != want {
			t.Fatalf("FormatDuration(%s) = %q, want %q", d, got, want)
		}
	}
	for in, want := range map[string]time.Duration{"7d": 168 * time.Hour, "1.5d": 36 * time.Hour, "45m": 45 * time.Minute} {
		if got, err := ParseDuration(in); err != nil || got != want {
			t.Fatalf("ParseDuration(%q) = %s, %v", in, got, err)
		}
	}
}
