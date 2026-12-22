package notify

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

// Message is a plain-text notice that is not an alert — the summary of
// a scheduled report. Title is one line, Text the body and Link an
// optional absolute address the channel adds in its own way (its own
// line in a chat message and in the mail body, the click action of an
// ntfy notification). Every built-in channel carries it within the same
// size limits as an alert: maxSubjectRunes for titles and subjects,
// maxChatRunes for the text, the link kept whole.
type Message struct {
	Title string
	Text  string
	Link  string
}

// MessageChannel is a channel that can deliver a Message. Every built-in
// channel implements it; a custom channel that does not is reported as
// unable to carry the message, never skipped in silence.
type MessageChannel interface {
	DeliverMessage(ctx context.Context, m Message) error
}

// sendTimeout bounds one Send round: the three attempts of the slowest
// channel (SMTP with TLS and AUTH) fit, a wedged one answers as failed.
const sendTimeout = 60 * time.Second

// errNoMessages is the result of a channel that cannot carry a Message.
var errNoMessages = errors.New("this channel cannot deliver text messages")

// Send delivers m to every running channel, synchronously and in
// parallel, outside the alert queues: a retryable failure is retried
// like an alert (three attempts, linear backoff) within sendTimeout, the
// severity floor does not apply (a message is not an alert, and a
// channel kept for critical alerts still hears that a report is out) and
// the alert counters do not move. The results come back in load order;
// the errors are the channels' own, which redact endpoints and
// credentials.
func (s *Service) Send(ctx context.Context, m Message) []Result {
	ctx, cancel := context.WithTimeout(ctx, sendTimeout)
	defer cancel()
	out := make([]Result, len(s.workers))
	var wg sync.WaitGroup
	for i, w := range s.workers {
		wg.Add(1)
		go func(i int, w *worker) {
			defer wg.Done()
			r := Result{Name: w.ch.Name(), Type: w.typ, OK: true}
			if err := w.sendMessage(ctx, m, s.backoff); err != nil {
				r.OK, r.Error = false, err.Error()
			}
			out[i] = r
		}(i, w)
	}
	wg.Wait()
	return out
}

func (w *worker) sendMessage(ctx context.Context, m Message, backoff time.Duration) error {
	mc, ok := w.ch.(MessageChannel)
	if !ok {
		return errNoMessages
	}
	var err error
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		if err = mc.DeliverMessage(ctx, m); err == nil {
			return nil
		}
		if !w.ch.Retryable(err) || attempt == maxAttempts {
			break
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("%w (gave up: %v)", err, ctx.Err())
		case <-time.After(backoff * time.Duration(attempt)):
		}
	}
	return err
}

// ConsoleURL is the configured console address (no trailing slash), ""
// without one: the base a message's link is built on.
func (s *Service) ConsoleURL() string { return s.consoleURL }

// Send runs Service.Send on the running channels.
func (l *Live) Send(ctx context.Context, m Message) []Result { return l.current().Send(ctx, m) }

// ConsoleURL is the running configuration's console address.
func (l *Live) ConsoleURL() string { return l.current().ConsoleURL() }

// messageBody is the text of a message capped at max runes, with the
// link on its own last line and never cut: the body gives way first.
func messageBody(text, link string, max int) string {
	text = strings.TrimSpace(text)
	if link == "" {
		return truncate(text, max)
	}
	room := max - len([]rune(link)) - 1
	if room < 1 {
		return truncate(link, max)
	}
	if text == "" {
		return link
	}
	return truncate(text, room) + "\n" + link
}

// chatMessage is the chat form of a message: the title line, then the
// text and the link (Slack, Telegram).
func chatMessage(m Message) string {
	text := strings.TrimSpace(m.Text)
	if title := strings.TrimSpace(oneLine(m.Title)); title != "" {
		text = title + "\n" + text
	}
	return messageBody(text, m.Link, maxChatRunes)
}

// messageSubject is the mail subject of a message, header-safe and
// clamped like an alert's.
func messageSubject(m Message) string {
	return truncate(oneLine("[security-framework] "+oneLine(m.Title)), maxSubjectRunes)
}
