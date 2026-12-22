package report

import (
	"strings"
	"testing"
	"time"
)

func covered(w Window) Holdings {
	return Holdings{Source: SourceStore, DataFrom: w.From.Add(-72 * time.Hour), DataFromNote: "the earliest record the store still holds"}
}

func TestExecutiveMarkdownWithComparison(t *testing.T) {
	w := testWindow()
	alerts := slaAlerts()
	alerts[0].RuleID = "=HYPERLINK(\"http://x\")"
	alerts[0].RuleName = "evil|name [x](y) <b>"
	e := BuildExecutive(ExecutiveInputs{
		Source: SourceStore, Alerts: alerts, Holdings: covered(w),
		Previous: &PreviousInputs{Alerts: prevAlerts(w)},
	}, w, w.Until)
	md := e.Markdown(time.UTC)
	for _, want := range []string{
		"# Informe ejecutivo (24 h)\n",
		"- Periodo: 2026-10-04 12:00 +00:00 → 2026-10-05 12:00 +00:00\n",
		"## Cobertura\n\nCompleta: el motor conserva los datos desde 2026-10-01 12:00 +00:00",
		"| Indicador | Este periodo | Periodo anterior |\n",
		"| Alertas | 9 | 2 |\n",
		"| Críticas + altas | 6 | 1 |\n",
		"| Cumplimiento del SLA de respuesta | 57,1 % | 50,0 % |\n",
		"| Cumplimiento del SLA de cierre | 50,0 % | 100,0 % |\n",
		"| Alertas fuera de SLA | 4 | 1 |\n",
		"| Vencidas ahora | 2 | — |\n",
		"| critical | 15m | 4h |\n",
		"Objetivos (por defecto)",
		"| new | 4 |\n",
		// the hostile rule: formula-escaped first, then Markdown-escaped
		"| '=HYPERLINK(\"http://x\") | evil\\|name \\[x\\](y) \\<b\\> | 1 |\n",
	} {
		if !strings.Contains(md, want) {
			t.Fatalf("markdown misses %q:\n%s", want, md)
		}
	}
	if strings.Contains(md, "Sin comparación") || strings.Contains(md, "Incompleta") {
		t.Fatalf("a covered window with a comparison must not say otherwise:\n%s", md)
	}
}

// Partial data says so in words, and the comparison column is gone
// rather than filled with zeros.
func TestExecutiveMarkdownWithoutComparison(t *testing.T) {
	w := testWindow()
	hold := Holdings{Source: SourceStore, DataFrom: w.From.Add(6 * time.Hour), DataFromNote: "x",
		TriageFrom: w.From.Add(time.Hour), TriageNote: "memory"}
	e := BuildExecutive(ExecutiveInputs{Source: SourceStore, Alerts: slaAlerts(), Holdings: hold, Truncated: true}, w, w.Until)
	md := e.Markdown(time.UTC)
	for _, want := range []string{
		"**Incompleta**: las cifras cubren solo una parte del periodo; los datos que conserva el motor empiezan el 2026-10-04 18:00 +00:00 y el periodo el 2026-10-04 12:00 +00:00.",
		"**Historial de triaje parcial**",
		"sin -lifecycle",
		"**Aviso**: la lectura alcanzó el tope de 10000 alertas",
		"| Indicador | Este periodo |\n",
		"Sin comparación con el periodo anterior: los datos que conserva el motor empiezan el 2026-10-04 18:00 +00:00 y el periodo el 2026-10-03 12:00 +00:00.",
	} {
		if !strings.Contains(md, want) {
			t.Fatalf("markdown misses %q:\n%s", want, md)
		}
	}
	if strings.Contains(md, "Periodo anterior |") {
		t.Fatalf("an unavailable comparison must not print a column:\n%s", md)
	}
}

func TestExecutiveDigest(t *testing.T) {
	w := Window{Preset: "7d", From: time.Date(2026, 12, 10, 7, 0, 0, 0, time.UTC), Until: time.Date(2026, 12, 17, 7, 0, 0, 0, time.UTC)}
	madrid := time.FixedZone("CET", 3600)
	e := BuildExecutive(ExecutiveInputs{Source: SourceRing, Holdings: Holdings{Source: SourceRing, DataFrom: w.From.Add(time.Hour)}}, w, w.Until)
	title, text := e.Digest(madrid)
	if title != "Informe ejecutivo (7 d)" {
		t.Fatalf("title = %q", title)
	}
	for _, want := range []string{
		"Periodo: 2026-12-10 08:00 +01:00 → 2026-12-17 08:00 +01:00",
		"Alertas: 0 (críticas+altas: 0); sin comparación con el periodo anterior",
		"SLA: respuesta sin medir, cierre sin medir; fuera de SLA: 0; vencidas ahora: 0",
		"Cobertura: incompleta, datos desde 2026-12-10 09:00 +01:00",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("digest misses %q:\n%s", want, text)
		}
	}
	if windowLabel(Window{From: w.From, Until: w.From.Add(36 * time.Hour)}) != "36 h" {
		t.Fatal("a non-day window keeps hours")
	}
}
