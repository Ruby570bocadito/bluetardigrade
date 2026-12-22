package api

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
	"github.com/Ruby570bocadito/bluetardigrade/internal/lifecycle"
)

func postStatus(t *testing.T, url, body, token string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST %s: %v", url, err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	return res, string(data)
}

func TestAlertLifecycleFlow(t *testing.T) {
	h, addr := newTestHub(t)
	h.RecordAlert(alert.Alert{
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano), RuleID: "r1", RuleName: "test rule",
		Severity: "critical", Host: "LAB-TEST", EventID: "ev-1",
		EventType: "process.create", Summary: "s", MatchedOn: []string{"process.name"},
	})

	// the recorded alert must carry an id (16 hex) and answer as "new"
	var listed []map[string]any
	getJSON(t, fmt.Sprintf("http://%s/api/alerts", addr), &listed)
	if len(listed) != 1 {
		t.Fatalf("alerts listed = %d, want 1", len(listed))
	}
	id, _ := listed[0]["id"].(string)
	if len(id) != 16 {
		t.Fatalf("alert id = %q, want 16 chars", id)
	}
	if listed[0]["status"] != "new" {
		t.Fatalf("default status = %v, want new", listed[0]["status"])
	}

	// acknowledge with a note
	base := fmt.Sprintf("http://%s", addr)
	res, body := postStatus(t, base+"/api/alerts/"+id+"/status",
		`{"status":"acknowledged","note":"investigando","by":"ana"}`, "")
	if res.StatusCode != 200 {
		t.Fatalf("ack status = %d body=%s", res.StatusCode, body)
	}
	var entry map[string]any
	if err := json.Unmarshal([]byte(body), &entry); err != nil {
		t.Fatalf("entry body: %v (%s)", err, body)
	}
	if entry["status"] != "acknowledged" || entry["alert_id"] != id {
		t.Fatalf("entry = %v", entry)
	}

	// close, then read the merged view
	if res, body = postStatus(t, base+"/api/alerts/"+id+"/status",
		`{"status":"closed","note":"falso positivo"}`, ""); res.StatusCode != 200 {
		t.Fatalf("close status = %d body=%s", res.StatusCode, body)
	}
	getJSON(t, base+"/api/alerts", &listed)
	if listed[0]["status"] != "closed" || listed[0]["status_note"] != "falso positivo" {
		t.Fatalf("merged view = %v %v", listed[0]["status"], listed[0]["status_note"])
	}

	// reopen (status new is a valid explicit transition)
	if res, _ = postStatus(t, base+"/api/alerts/"+id+"/status", `{"status":"new"}`, ""); res.StatusCode != 200 {
		t.Fatal("reopen rejected")
	}
	getJSON(t, base+"/api/alerts", &listed)
	if listed[0]["status"] != "new" {
		t.Fatalf("reopened status = %v", listed[0]["status"])
	}

	// lifecycle targets the STORE, not the ring: an evicted/unseen id
	// can still be triaged (alerts_total > ring size is routine)
	if res, _ = postStatus(t, base+"/api/alerts/ffffffffffffffff/status", `{"status":"closed"}`, ""); res.StatusCode != 200 {
		t.Fatal("status for an alert outside the ring rejected")
	}
}

func TestAlertLifecycleBadRequests(t *testing.T) {
	_, addr := newTestHub(t)
	base := fmt.Sprintf("http://%s", addr)

	cases := []struct {
		name, path, body, wantErr string
	}{
		{"bad id", "/api/alerts/ZZZ/status", `{"status":"closed"}`, "malformed alert id"},
		{"empty body", "/api/alerts/ffffffffffffffff/status", ``, "invalid JSON"},
		{"unknown status", "/api/alerts/ffffffffffffffff/status", `{"status":"resolved"}`, "invalid status"},
		{"unknown decision", "/api/alerts/ffffffffffffffff/status", `{"status":"closed","decision":"benign"}`, "invalid decision"},
		{"hyphen decision", "/api/alerts/ffffffffffffffff/status", `{"status":"closed","decision":"false-positive"}`, "invalid decision"},
		{"missing status", "/api/alerts/ffffffffffffffff/status", `{"note":"hi"}`, "invalid status"},
		{"oversized note", "/api/alerts/ffffffffffffffff/status",
			`{"status":"closed","note":"` + strings.Repeat("x", lifecycle.MaxNoteLen+1) + `"}`, "note longer"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res, body := postStatus(t, base+tc.path, tc.body, "")
			if res.StatusCode != 400 {
				t.Fatalf("status = %d, want 400 (body=%s)", res.StatusCode, body)
			}
			var errPayload map[string]string
			if err := json.Unmarshal([]byte(body), &errPayload); err != nil || !strings.Contains(errPayload["error"], tc.wantErr) {
				t.Fatalf("error body %q does not mention %q", body, tc.wantErr)
			}
		})
	}
}

func TestAlertLifecycleAuthGated(t *testing.T) {
	h, addr := newTestHub(t)
	h.SetToken("sekrit")
	base := fmt.Sprintf("http://%s", addr)

	res, body := postStatus(t, base+"/api/alerts/ffffffffffffffff/status", `{"status":"closed"}`, "")
	if res.StatusCode != 401 {
		t.Fatalf("status = %d, want 401", res.StatusCode)
	}
	if !strings.Contains(res.Header.Get("WWW-Authenticate"), "Bearer") {
		t.Fatal("missing WWW-Authenticate challenge")
	}
	if !strings.Contains(body, "unauthorized") {
		t.Fatalf("body = %q", body)
	}
	// wrong token: same 401
	res, _ = postStatus(t, base+"/api/alerts/ffffffffffffffff/status", `{"status":"closed"}`, "wrong")
	if res.StatusCode != 401 {
		t.Fatalf("wrong token status = %d, want 401", res.StatusCode)
	}
	// right token: through
	res, _ = postStatus(t, base+"/api/alerts/ffffffffffffffff/status", `{"status":"closed"}`, "sekrit")
	if res.StatusCode != 200 {
		t.Fatalf("authed status = %d, want 200", res.StatusCode)
	}
}

func TestAlertLifecycleSSEBroadcast(t *testing.T) {
	_, addr := newTestHub(t)
	streamURL := fmt.Sprintf("http://%s/api/stream", addr)
	req, _ := http.NewRequest(http.MethodGet, streamURL, nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("stream: %v", err)
	}
	defer res.Body.Close()
	frames := bufio.NewScanner(res.Body)

	postStatus(t, fmt.Sprintf("http://%s/api/alerts/ffffffffffffffff/status", addr),
		`{"status":"acknowledged","by":"ops"}`, "")

	// scan line by line until the lifecycle event frame shows up (the
	// stream opens with retry/heartbeat lines, so one Read is never enough)
	var entry map[string]any
	found := false
	for frames.Scan() {
		if strings.TrimSpace(frames.Text()) != "event: alert_lifecycle" {
			continue
		}
		found = true
		for frames.Scan() {
			line := frames.Text()
			if strings.HasPrefix(line, "data: ") {
				if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &entry); err != nil {
					t.Fatalf("data decode: %v", err)
				}
				break
			}
		}
		break
	}
	if !found {
		t.Fatal("no alert_lifecycle SSE frame received")
	}
	if entry["alert_id"] != "ffffffffffffffff" || entry["status"] != "acknowledged" {
		t.Fatalf("broadcast entry = %v", entry)
	}
	// the frame carries the whole record, response pair included
	if entry["first_response_at"] != entry["at"] || entry["first_response_at"] == nil {
		t.Fatalf("broadcast entry without its first response: %v", entry)
	}
}

// The alert view serves the response pair the SLA rests on: the first
// answer survives the close and a reopen, the close time only lives
// while the alert stays closed.
func TestAlertViewCarriesResponseTimes(t *testing.T) {
	h, addr := newTestHub(t)
	h.RecordAlert(alert.Alert{
		ID: "0123456789abcdef", Timestamp: time.Now().UTC().Format(time.RFC3339Nano), RuleID: "r1",
		RuleName: "test rule", Severity: "high", Host: "LAB-TEST", EventID: "ev-1",
		EventType: "process.create", Summary: "s", MatchedOn: []string{"process.name"},
	})
	base := fmt.Sprintf("http://%s", addr)
	status := func(body string) map[string]any {
		t.Helper()
		res, out := postStatus(t, base+"/api/alerts/0123456789abcdef/status", body, "")
		if res.StatusCode != 200 {
			t.Fatalf("status %s = %d: %s", body, res.StatusCode, out)
		}
		var e map[string]any
		if err := json.Unmarshal([]byte(out), &e); err != nil {
			t.Fatal(err)
		}
		return e
	}
	// a fresh slice per read: decoding into a reused one would merge
	// the keys of the previous answer into the map it reuses
	first := func() map[string]any {
		t.Helper()
		var listed []map[string]any
		getJSON(t, base+"/api/alerts", &listed)
		return listed[0]
	}
	if v, has := first()["first_response_at"]; has {
		t.Fatalf("an untouched alert carries a first response: %v", v)
	}
	acked := status(`{"status":"acknowledged","by":"ana"}`)
	closed := status(`{"status":"closed","by":"ana"}`)
	if closed["first_response_at"] != acked["first_response_at"] || closed["closed_at"] != closed["at"] {
		t.Fatalf("close entry = %v (ack %v)", closed, acked)
	}
	if v := first(); v["first_response_at"] != acked["first_response_at"] || v["closed_at"] != closed["closed_at"] {
		t.Fatalf("alert view = %v", v)
	}
	status(`{"status":"new","by":"bob"}`)
	if v := first(); v["closed_at"] != nil || v["first_response_at"] != acked["first_response_at"] {
		t.Fatalf("reopened alert view = %v", v)
	}
}

func TestAlertExportCarriesLifecycle(t *testing.T) {
	h, addr := newTestHub(t)
	h.RecordAlert(alert.Alert{
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano), RuleID: "r1", RuleName: "test rule",
		Severity: "high", Host: "LAB-TEST", EventID: "ev-1",
		EventType: "process.create", Summary: "s", MatchedOn: []string{"process.name"},
	})
	var listed []map[string]any
	getJSON(t, fmt.Sprintf("http://%s/api/alerts", addr), &listed)
	id, _ := listed[0]["id"].(string)
	postStatus(t, fmt.Sprintf("http://%s/api/alerts/%s/status", addr, id),
		`{"status":"closed","note":"dup","by":"ops"}`, "")

	// JSONL export flattens the same overlay
	res, err := http.Get(fmt.Sprintf("http://%s/api/alerts/export", addr))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var exported map[string]any
	if err := json.NewDecoder(res.Body).Decode(&exported); err != nil {
		t.Fatalf("jsonl decode: %v", err)
	}
	if exported["id"] != id || exported["status"] != "closed" || exported["status_note"] != "dup" {
		t.Fatalf("exported = %v", exported)
	}

	// CSV carries the id/status columns
	res2, err := http.Get(fmt.Sprintf("http://%s/api/alerts/export?format=csv", addr))
	if err != nil {
		t.Fatal(err)
	}
	defer res2.Body.Close()
	csvData, _ := io.ReadAll(res2.Body)
	if !strings.HasPrefix(string(csvData), "id,status,timestamp,") {
		t.Fatalf("csv header = %q", strings.SplitN(string(csvData), "\n", 2)[0])
	}
	if !strings.Contains(string(csvData), "closed") {
		t.Fatalf("csv row misses the status: %q", string(csvData))
	}
}

// captureLogs swaps the package logger into a buffer for the duration
// of fn. Tests using it must not run in parallel (global state).
func captureLogs(t *testing.T, fn func()) string {
	t.Helper()
	var buf bytes.Buffer
	old := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(old)
	fn()
	return buf.String()
}

// The persist-failure 500 must be GENERIC: the wrapped error names
// local filesystem paths (the lifecycle file, its .tmp sibling, the
// engine's data directory) and none of that may reach the wire —
// details go to the engine log, same standard as every other 500.
func TestAlertStatusPersistErrorDoesNotLeakPath(t *testing.T) {
	h, addr := newTestHub(t)
	// A store whose persist ALWAYS fails, privilege-independently: the
	// store is created while the target directory does not exist yet
	// (New only reads: absent file = empty store), and THEN a regular
	// file is placed where the directory would be — MkdirAll in
	// persistLocked fails with ENOTDIR no matter what privileges the
	// test runner has (a read-only dir would not stop a root runner).
	base := t.TempDir()
	blockedDir := filepath.Join(base, "store")
	st, err := lifecycle.New(filepath.Join(blockedDir, "lifecycle.json"))
	if err != nil {
		t.Fatalf("lifecycle.New: %v", err)
	}
	if err := os.WriteFile(blockedDir, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	h.SetLifecycle(st)

	res, body := postStatus(t, fmt.Sprintf("http://%s/api/alerts/0123456789abcdef/status", addr),
		`{"status":"acknowledged","by":"ops"}`, "")
	if res.StatusCode != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500 (persist must have failed)", res.StatusCode)
	}
	for _, leak := range []string{"/tmp/", blockedDir, "store", "lifecycle.json"} {
		if strings.Contains(body, leak) {
			t.Fatalf("500 body leaks server path material (%q): %s", leak, body)
		}
	}
	if !strings.Contains(body, "persistence failed") {
		t.Fatalf("500 body does not explain the failure: %s", body)
	}
}

// by is client-controlled free text echoed into the audit log: a
// newline inside it must not be able to forge log lines.
func TestAlertStatusByIsLoggedSingleLine(t *testing.T) {
	_, addr := newTestHub(t)
	logs := captureLogs(t, func() {
		res, body := postStatus(t, fmt.Sprintf("http://%s/api/alerts/0123456789abcdef/status", addr),
			`{"status":"acknowledged","by":"op1\nFORGED [API] WRITE suppressions add rule=evil"}`, "")
		if res.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200: %s", res.StatusCode, body)
		}
	})
	if strings.Contains(logs, "\nFORGED") {
		t.Fatalf("audit log forged by an embedded newline in by:\n%s", logs)
	}
	if !strings.Contains(logs, "by=op1") {
		t.Fatalf("audit log lost the by field:\n%s", logs)
	}
}

// Guard (passes before AND after the sentinel fix, documenting why):
// the handler pre-validates the status, so error wording can never
// decide routing. With the API now classifying via errors.Is on the
// sentinel — not message matching — that stays true even if a future
// refactor removes the pre-check and relies on Set's error alone.
func TestAlertStatusInvalidStatusIs400Not500(t *testing.T) {
	_, addr := newTestHub(t)
	res, body := postStatus(t, fmt.Sprintf("http://%s/api/alerts/0123456789abcdef/status", addr),
		`{"status":"lifecycle: persisted state NOT saved"}`, "")
	if res.StatusCode != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400 (wording must not decide routing)", res.StatusCode)
	}
	if !strings.HasPrefix(body, `{"error":"invalid status`) {
		t.Fatalf("body = %s, want an invalid-status 400", body)
	}
}

func TestAlertDecisionEndpointFlow(t *testing.T) {
	h, addr := newTestHub(t)
	h.RecordAlert(alert.Alert{
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano), RuleID: "r1", RuleName: "test rule",
		Severity: "high", Host: "LAB-TEST", EventID: "ev-1",
		EventType: "process.create", Summary: "s", MatchedOn: []string{"process.name"},
	})
	base := fmt.Sprintf("http://%s", addr)
	var listed []map[string]any
	getJSON(t, base+"/api/alerts", &listed)
	id, _ := listed[0]["id"].(string)

	// close WITH a verdict: the decision rides the entry and shows up
	// in the merged view
	res, body := postStatus(t, base+"/api/alerts/"+id+"/status",
		`{"status":"closed","decision":"false_positive","note":"tarea programada","by":"ana"}`, "")
	if res.StatusCode != 200 {
		t.Fatalf("close+decision status = %d body=%s", res.StatusCode, body)
	}
	var entry map[string]any
	if err := json.Unmarshal([]byte(body), &entry); err != nil {
		t.Fatalf("entry body: %v (%s)", err, body)
	}
	if entry["decision"] != "false_positive" {
		t.Fatalf("entry decision = %v", entry["decision"])
	}
	listed = nil // decode reuses maps: a stale key would fake a failure
	getJSON(t, base+"/api/alerts", &listed)
	if listed[0]["decision"] != "false_positive" || listed[0]["status"] != "closed" {
		t.Fatalf("merged view = %v / %v", listed[0]["status"], listed[0]["decision"])
	}

	// JSONL export flattens the same field
	res2, err := http.Get(base + "/api/alerts/export")
	if err != nil {
		t.Fatal(err)
	}
	defer res2.Body.Close()
	var exported map[string]any
	if err := json.NewDecoder(res2.Body).Decode(&exported); err != nil {
		t.Fatalf("jsonl decode: %v", err)
	}
	if exported["decision"] != "false_positive" {
		t.Fatalf("exported decision = %v", exported["decision"])
	}

	// CSV carries the decision column APPENDED at the end (positional
	// consumers keep their columns)
	res3, err := http.Get(base + "/api/alerts/export?format=csv")
	if err != nil {
		t.Fatal(err)
	}
	defer res3.Body.Close()
	csvData, _ := io.ReadAll(res3.Body)
	header := strings.SplitN(string(csvData), "\n", 2)[0]
	// assignment columns (TEAM-3) were APPENDED after decision:
	// positional consumers keep their columns, new ones go last
	if !strings.HasSuffix(strings.TrimRight(header, "\r"), ",assignee,assigned_by") {
		t.Fatalf("csv header = %q, want trailing assignment columns", header)
	}
	if !strings.Contains(string(csvData), ",false_positive") {
		t.Fatalf("csv row misses the decision: %q", string(csvData))
	}

	// a later POST without decision CLEARS it: the body is the full
	// triage record, never a partial patch
	if res, _ = postStatus(t, base+"/api/alerts/"+id+"/status", `{"status":"closed"}`, ""); res.StatusCode != 200 {
		t.Fatal("close without decision rejected")
	}
	listed = nil // same map-reuse hazard: reset before judging absence
	getJSON(t, base+"/api/alerts", &listed)
	if _, present := listed[0]["decision"]; present {
		t.Fatalf("decision survived a record without it: %v", listed[0]["decision"])
	}
}

func TestAlertDecisionAuditLine(t *testing.T) {
	_, addr := newTestHub(t)
	logs := captureLogs(t, func() {
		res, body := postStatus(t, fmt.Sprintf("http://%s/api/alerts/0123456789abcdef/status", addr),
			`{"status":"closed","decision":"confirmed_incident","by":"ana"}`, "")
		if res.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200: %s", res.StatusCode, body)
		}
	})
	if !strings.Contains(logs, "decision=confirmed_incident") {
		t.Fatalf("audit log lost the decision:\n%s", logs)
	}
	// a triage record without decision keeps the historical line shape
	logs = captureLogs(t, func() {
		postStatus(t, fmt.Sprintf("http://%s/api/alerts/0123456789abcdef/status", addr), `{"status":"closed"}`, "")
	})
	if strings.Contains(logs, "decision=") {
		t.Fatalf("audit log invented a decision:\n%s", logs)
	}
}

func TestAlertDecisionSSEBroadcast(t *testing.T) {
	_, addr := newTestHub(t)
	streamURL := fmt.Sprintf("http://%s/api/stream", addr)
	req, _ := http.NewRequest(http.MethodGet, streamURL, nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("stream: %v", err)
	}
	defer res.Body.Close()
	frames := bufio.NewScanner(res.Body)

	postStatus(t, fmt.Sprintf("http://%s/api/alerts/ffffffffffffffff/status", addr),
		`{"status":"closed","decision":"authorized_activity","by":"ops"}`, "")

	var entry map[string]any
	found := false
	for frames.Scan() {
		if strings.TrimSpace(frames.Text()) != "event: alert_lifecycle" {
			continue
		}
		found = true
		for frames.Scan() {
			line := frames.Text()
			if strings.HasPrefix(line, "data: ") {
				if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &entry); err != nil {
					t.Fatalf("data decode: %v", err)
				}
				break
			}
		}
		break
	}
	if !found {
		t.Fatal("no alert_lifecycle SSE frame received")
	}
	if entry["decision"] != "authorized_activity" {
		t.Fatalf("broadcast entry decision = %v", entry["decision"])
	}
}
