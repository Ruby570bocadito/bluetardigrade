package main

import (
	"strings"
	"testing"

	"github.com/Ruby570bocadito/bluetardigrade/internal/rules"
)

// Rules of one pack share their first eight characters (a1b2c3d4-0001,
// a1b2c3d4-0002): the table must print the whole ID or two rules look
// like one.
func TestRulesTablePrintsWholeIDs(t *testing.T) {
	out := renderRulesTable([]rules.Rule{
		{ID: "a1b2c3d4-0001-4a01-9e01-010101010101", Name: "uno", Severity: "high", EventType: "process.create"},
		{ID: "a1b2c3d4-0002-4a02-9e02-020202020202", Name: "dos", Severity: "high", EventType: "process.create"},
	})
	for _, id := range []string{"a1b2c3d4-0001-4a01-9e01-010101010101", "a1b2c3d4-0002-4a02-9e02-020202020202"} {
		if !strings.Contains(out, id) {
			t.Fatalf("the rules table lost the full id %s:\n%s", id, out)
		}
	}
}
