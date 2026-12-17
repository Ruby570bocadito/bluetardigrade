package notify

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/alert"
)

func sampleMessage() Message {
	return Message{
		Title: "Informe ejecutivo (24 h)",
		Text:  "Alertas: 12 (críticas+altas: 3)\nSLA respuesta: 91,7 %",
		Link:  "https://soc.example.org/informes?vista=ejecutivo",
	}
}

// captureJSON serves one JSON body into got and records the path.
func captureJSON(t *testing.T, got *map[string]any, path *string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if path != nil {
			*path = r.URL.Path
		}
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, got); err != nil {
			t.Errorf("payload is not JSON: %v", err)
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestSlackDeliversMessageText(t *testing.T) {
	var got map[string]any
	srv := captureJSON(t, &got, nil)
	if err := NewSlack("s", srv.URL).DeliverMessage(context.Background(), sampleMessage()); err != nil {
		t.Fatal(err)
	}
	want := "Informe ejecutivo (24 h)\nAlertas: 12 (críticas+altas: 3)\nSLA respuesta: 91,7 %\nhttps://soc.example.org/informes?vista=ejecutivo"
	if got["text"] != want || len(got) != 1 {
		t.Fatalf("slack body = %v", got)
	}
}

func TestTelegramDeliversMessageText(t *testing.T) {
	var got map[string]any
	var path string
	srv := captureJSON(t, &got, &path)
	if err := NewTelegram("t", "12345:SECRET", "-100998877", srv.URL).DeliverMessage(context.Background(), sampleMessage()); err != nil {
		t.Fatal(err)
	}
	if path != "/bot12345:SECRET/sendMessage" || got["chat_id"] != "-100998877" || got["disable_web_page_preview"] != true {
		t.Fatalf("telegram request = %s %v", path, got)
	}
	if txt, _ := got["text"].(string); !strings.HasPrefix(txt, "Informe ejecutivo (24 h)\nAlertas: 12") ||
		!strings.HasSuffix(txt, "\nhttps://soc.example.org/informes?vista=ejecutivo") {
		t.Fatalf("telegram text = %q", txt)
	}
}

func TestNtfyDeliversMessage(t *testing.T) {
	var got map[string]any
	srv := captureJSON(t, &got, nil)
	if err := NewNtfy("n", srv.URL, "soc-reports", "").DeliverMessage(context.Background(), sampleMessage()); err != nil {
		t.Fatal(err)
	}
	if got["topic"] != "soc-reports" || got["title"] != "Informe ejecutivo (24 h)" ||
		got["message"] != "Alertas: 12 (críticas+altas: 3)\nSLA respuesta: 91,7 %" ||
		got["click"] != "https://soc.example.org/informes?vista=ejecutivo" || got["priority"] != float64(3) {
		t.Fatalf("ntfy body = %v", got)
	}
	if tags, _ := got["tags"].([]any); len(tags) != 1 || tags[0] != "bar_chart" {
		t.Fatalf("ntfy tags = %v", got["tags"])
	}
	// without a link there is no click action at all
	got = nil
	m := sampleMessage()
	m.Link = ""
	if err := NewNtfy("n", srv.URL, "soc-reports", "").DeliverMessage(context.Background(), m); err != nil {
		t.Fatal(err)
	}
	if _, has := got["click"]; has {
		t.Fatalf("ntfy body without a link = %v", got)
	}
}

func TestEmailDeliversMessage(t *testing.T) {
	srv := newFakeSMTP(t, false)
	ch := NewEmail("mail", srv.addr(), "sf@lab.test", []string{"soc@lab.test"}, "", "", false, "")
	m := sampleMessage()
	m.Title = "Informe\r\nBcc: victim@example.com"
	if err := ch.DeliverMessage(context.Background(), m); err != nil {
		t.Fatal(err)
	}
	_, rcpts, bodies, _ := srv.snapshot()
	if len(rcpts) != 1 || len(bodies) != 1 {
		t.Fatalf("message not delivered: %v %d", rcpts, len(bodies))
	}
	body := bodies[0]
	for _, want := range []string{
		"Subject: [security-framework] Informe  Bcc: victim@example.com\n",
		"Content-Type: text/plain; charset=utf-8\n",
		"\nAlertas: 12 (críticas+altas: 3)\nSLA respuesta: 91,7 %\nhttps://soc.example.org/informes?vista=ejecutivo\n",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("mail missing %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "\nBcc:") || strings.Contains(body, "Message-ID") {
		t.Fatalf("a message must not smuggle headers or claim an alert id:\n%s", body)
	}
}

// The body gives way to the size limit, the link never does; a title
// keeps to the subject limit.
func TestMessageLimitsKeepTheLink(t *testing.T) {
	m := Message{Title: strings.Repeat("t", 500), Text: strings.Repeat("á", 9000), Link: "https://soc.example.org/informes?vista=ejecutivo"}
	text := chatMessage(m)
	if n := len([]rune(text)); n > maxChatRunes || !strings.HasSuffix(text, "\n"+m.Link) {
		t.Fatalf("chat message = %d runes, link kept %v", n, strings.HasSuffix(text, m.Link))
	}
	if n := len([]rune(messageSubject(m))); n > maxSubjectRunes {
		t.Fatalf("subject = %d runes", n)
	}
	if got := messageBody("", m.Link, maxChatRunes); got != m.Link {
		t.Fatalf("link-only body = %q", got)
	}
	if got := messageBody("hola", "", maxChatRunes); got != "hola" {
		t.Fatalf("link-less body = %q", got)
	}
}

// msgStub is a message channel that fails a given number of times.
type msgStub struct {
	name      string
	failFirst int32
	permanent bool
	calls     atomic.Int32
	got       atomic.Pointer[Message]
}

func (m *msgStub) Name() string                               { return m.name }
func (m *msgStub) Deliver(context.Context, alert.Alert) error { return nil }
func (m *msgStub) Retryable(err error) bool                   { return isRetryable(err) }
func (m *msgStub) DeliverMessage(_ context.Context, msg Message) error {
	n := m.calls.Add(1)
	m.got.Store(&msg)
	if n <= m.failFirst {
		return &deliveryError{err: errors.New("receiver answered 503"), retryable: !m.permanent}
	}
	return nil
}

// Send reaches every channel whatever its severity floor, retries what
// may heal, reports per channel and leaves the alert counters alone.
func TestServiceSendResultsPerChannel(t *testing.T) {
	ok := &msgStub{name: "ok"}
	flaky := &msgStub{name: "flaky", failFirst: 2}
	dead := &msgStub{name: "dead", failFirst: 9, permanent: true}
	plain := &stubChannel{name: "plain"}
	s := New(ok, flaky, dead, plain)
	s.backoff = time.Millisecond
	s.workers[0].minSev = rankCritical

	res := s.Send(context.Background(), sampleMessage())
	if len(res) != 4 {
		t.Fatalf("results = %+v", res)
	}
	if !res[0].OK || res[0].Name != "ok" || ok.got.Load().Title != "Informe ejecutivo (24 h)" {
		t.Fatalf("a severity floor must not silence a message: %+v", res[0])
	}
	if !res[1].OK || flaky.calls.Load() != 3 {
		t.Fatalf("flaky channel: %+v after %d calls", res[1], flaky.calls.Load())
	}
	if res[2].OK || dead.calls.Load() != 1 || !strings.Contains(res[2].Error, "503") {
		t.Fatalf("a permanent failure is reported at once: %+v after %d calls", res[2], dead.calls.Load())
	}
	if res[3].OK || !strings.Contains(res[3].Error, "cannot deliver text messages") {
		t.Fatalf("a channel without messages must say so: %+v", res[3])
	}
	for _, st := range s.Stats() {
		if st.Sent+st.Failed+st.Dropped+st.Filtered != 0 {
			t.Fatalf("a message moved the alert counters: %+v", st)
		}
	}
}

func TestLiveSendAndConsoleURL(t *testing.T) {
	ch := &msgStub{name: "ok"}
	svc := New(ch)
	svc.consoleURL = "https://soc.example.org"
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	l := NewLive(ctx, svc)
	if l.ConsoleURL() != "https://soc.example.org" {
		t.Fatalf("console url = %q", l.ConsoleURL())
	}
	if res := l.Send(context.Background(), sampleMessage()); len(res) != 1 || !res[0].OK {
		t.Fatalf("live send = %+v", res)
	}
	cancel()
	l.Wait()
}
