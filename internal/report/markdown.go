package report

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// The human forms of the executive summary that the scheduled reports
// write and send: a Markdown document and a short plain-text digest.
// Both are in the console's language and read the very same Executive
// the JSON carries, so the three never disagree. Every value that comes
// from an event or a rule (rule ids and names, tactic labels, reasons)
// goes through mdCell: the spreadsheet formula escaping of the CSV
// exports (SafeCell) and a Markdown escape, so a hostile rule or host
// name can neither start a formula when the table is pasted into a
// spreadsheet nor inject markup into whatever renders the file.

// mdTime renders an instant in the engine's local time with its offset.
func mdTime(t time.Time, loc *time.Location) string {
	if t.IsZero() {
		return "—"
	}
	return t.In(loc).Format("2006-01-02 15:04 -07:00")
}

// mdStamp renders an RFC 3339 field ("" stays a dash).
func mdStamp(s string, loc *time.Location) string {
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return "—"
	}
	return mdTime(t, loc)
}

// mdPct renders a nullable percentage the Spanish way ("92,3 %").
func mdPct(p *float64) string {
	if p == nil {
		return "sin medir"
	}
	return strings.Replace(strconv.FormatFloat(*p, 'f', 1, 64), ".", ",", 1) + " %"
}

// mdEscaper escapes the characters that carry meaning inside a Markdown
// table cell or inline text.
var mdEscaper = strings.NewReplacer(
	`\`, `\\`, "`", "\\`", "*", `\*`, "_", `\_`, "[", `\[`, "]", `\]`,
	"<", `\<`, ">", `\>`, "|", `\|`, "~", `\~`, "&", `\&`, "#", `\#`,
)

// mdCell makes untrusted text safe for one Markdown table cell.
func mdCell(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, s)
	return mdEscaper.Replace(SafeCell(s))
}

// windowLabel names a window by its length: "24 h", "7 d", "36 h".
func windowLabel(w Window) string {
	d := w.Until.Sub(w.From)
	if d >= 48*time.Hour && d%(24*time.Hour) == 0 {
		return strconv.Itoa(int(d/(24*time.Hour))) + " d"
	}
	return strings.TrimSuffix(strconv.FormatFloat(d.Hours(), 'f', 1, 64), ".0") + " h"
}

// causeText says a cause in the report's language; dataFrom and from
// are the two instants of a data_starts_later. An unknown cause falls
// back to the engine's own reason, escaped.
func causeText(cause, reason, dataFrom string, from time.Time, loc *time.Location) string {
	switch cause {
	case CauseNoRecords:
		return "la fuente de datos aún no guarda registros"
	case CauseDataStartsLater:
		return fmt.Sprintf("los datos que conserva el motor empiezan el %s y el periodo el %s", mdStamp(dataFrom, loc), mdTime(from, loc))
	case CauseCurrentTruncated:
		return fmt.Sprintf("la lectura de este periodo alcanzó el tope de %d alertas", ScanCap)
	case CausePreviousTruncated:
		return fmt.Sprintf("el periodo anterior supera las %d alertas que se leen de una vez", ScanCap)
	case CauseNotRead:
		return "el periodo anterior no se leyó"
	case CauseTriageMemoryOnly:
		return "el triaje vive solo en memoria (sin -lifecycle) y el motor arrancó después del inicio del periodo"
	case CauseTriageCapped:
		return "el registro de triaje está en su tope de entradas y descarta las más antiguas"
	}
	return mdCell(reason)
}

func sourceLabel(source string) string {
	if source == SourceStore {
		return "almacén persistente del motor (-store)"
	}
	return "memoria del motor (sin -store: últimas 256 alertas)"
}

// Markdown renders the summary as a document for people, with the
// times in loc (the engine's local time for the scheduled reports).
func (e Executive) Markdown(loc *time.Location) string {
	if loc == nil {
		loc = time.UTC
	}
	var b strings.Builder
	line := func(format string, args ...any) { fmt.Fprintf(&b, format+"\n", args...) }

	line("# Informe ejecutivo (%s)", windowLabel(e.Window))
	line("")
	line("- Periodo: %s → %s", mdTime(e.Window.From, loc), mdTime(e.Window.Until, loc))
	line("- Generado: %s", mdTime(e.GeneratedAt, loc))
	line("- Datos: %s", sourceLabel(e.Source))
	line("")

	line("## Cobertura")
	line("")
	if e.Coverage.Complete {
		line("Completa: el motor conserva los datos desde %s, antes del inicio del periodo.", mdStamp(e.Coverage.DataFrom, loc))
	} else {
		line("**Incompleta**: las cifras cubren solo una parte del periodo; %s.",
			causeText(e.Coverage.Cause, e.Coverage.Reason, e.Coverage.DataFrom, e.Window.From, loc))
	}
	if e.Coverage.TriageComplete != nil && !*e.Coverage.TriageComplete {
		line("")
		line("**Historial de triaje parcial**: los tiempos de respuesta y el SLA pueden quedarse cortos; %s.",
			causeText(e.Coverage.TriageCause, e.Coverage.TriageReason, "", e.Window.From, loc))
	}
	if e.Truncated {
		line("")
		line("**Aviso**: la lectura alcanzó el tope de %d alertas; las cifras se quedan por debajo de la realidad.", ScanCap)
	}
	line("")

	line("## Cifras clave")
	line("")
	prev := e.Previous.Figures
	if prev != nil {
		line("| Indicador | Este periodo | Periodo anterior |")
		line("|---|---:|---:|")
	} else {
		line("| Indicador | Este periodo |")
		line("|---|---:|")
	}
	row := func(label, now, before string) {
		if prev != nil {
			line("| %s | %s | %s |", label, now, before)
		} else {
			line("| %s | %s |", label, now)
		}
	}
	var pv ExecutiveFigures
	if prev != nil {
		pv = *prev
	}
	row("Alertas", strconv.Itoa(e.AlertsTotal), strconv.Itoa(pv.AlertsTotal))
	row("Críticas + altas", strconv.Itoa(e.CriticalHigh), strconv.Itoa(pv.CriticalHigh))
	row("Equipos afectados", strconv.Itoa(e.HostsAffected), strconv.Itoa(pv.HostsAffected))
	row("Cumplimiento del SLA de respuesta", mdPct(e.SLA.RespondCompliancePct), mdPct(pv.RespondCompliancePct))
	row("Cumplimiento del SLA de cierre", mdPct(e.SLA.CloseCompliancePct), mdPct(pv.CloseCompliancePct))
	row("Alertas fuera de SLA", strconv.Itoa(e.SLA.Breached), strconv.Itoa(pv.Breached))
	row("Vencidas ahora", strconv.Itoa(e.SLA.OverdueNow), "—")
	line("")
	if prev == nil {
		line("Sin comparación con el periodo anterior: %s.",
			causeText(e.Previous.Cause, e.Previous.Reason, e.Coverage.DataFrom, e.Previous.Window.From, loc))
	} else {
		line("Periodo anterior: %s → %s. El cumplimiento de ambos periodos se mide a la hora de este informe.",
			mdTime(e.Previous.Window.From, loc), mdTime(e.Previous.Window.Until, loc))
	}
	line("")

	line("## SLA")
	line("")
	origin := "por defecto"
	if e.SLA.Source == "file" {
		origin = "del fichero -sla"
	}
	line("Objetivos (%s), medidos desde la detección; las alertas informativas no se miden.", origin)
	line("")
	line("| Severidad | Respuesta | Cierre |")
	line("|---|---|---|")
	for _, t := range e.SLA.Targets {
		line("| %s | %s | %s |", t.Severity, t.Respond, t.Close)
	}
	line("")
	line("Alertas medidas: %d. Fuera de SLA: %d. Vencidas ahora: %d. El cumplimiento cuenta en plazo frente a todo lo ya resuelto o vencido; lo que sigue dentro de plazo no cuenta todavía.",
		e.SLA.Measured, e.SLA.Breached, e.SLA.OverdueNow)
	line("")

	line("## Alertas por severidad")
	line("")
	line("| Severidad | Alertas |")
	line("|---|---:|")
	for _, sev := range []string{"critical", "high", "medium", "low", "info"} {
		if n := e.BySeverity[sev]; n > 0 {
			line("| %s | %d |", sev, n)
		}
	}
	line("")

	line("## Estado del triaje")
	line("")
	line("| Estado | Alertas |")
	line("|---|---:|")
	for _, st := range []string{"new", "acknowledged", "closed"} {
		line("| %s | %d |", st, e.ByStatus[st])
	}
	line("")

	if len(e.ByTactic) > 0 {
		line("## Tácticas ATT&CK")
		line("")
		line("| Táctica | Alertas |")
		line("|---|---:|")
		tactics := make([]string, 0, len(e.ByTactic))
		for t := range e.ByTactic {
			tactics = append(tactics, t)
		}
		sort.Strings(tactics)
		for _, t := range tactics {
			line("| %s | %d |", mdCell(t), e.ByTactic[t])
		}
		line("")
	}

	if len(e.TopRules) > 0 {
		line("## Reglas más frecuentes")
		line("")
		line("| Regla | Nombre | Alertas |")
		line("|---|---|---:|")
		for _, r := range e.TopRules {
			line("| %s | %s | %d |", mdCell(r.RuleID), mdCell(r.RuleName), r.Count)
		}
		line("")
	}

	line("## Incidentes")
	line("")
	line("- Abiertos en el periodo: %d", e.Incidents.OpenedInWindow)
	line("- Cerrados en el periodo: %d", e.Incidents.ClosedInWindow)
	line("- Abiertos ahora: %d", e.Incidents.Open)
	if !e.Incidents.Persistent {
		line("- Los casos viven solo en memoria (-incidents vacío): se pierden al reiniciar el motor.")
	}
	line("")

	line("## Flota")
	line("")
	if e.Fleet.Enabled {
		line("- Equipos: %d (en línea %d, en silencio %d, inactivos %d)", e.Fleet.Total, e.Fleet.Online, e.Fleet.Silent, e.Fleet.Idle)
	} else {
		line("- El motor funciona sin inventario de equipos: no hay cifras de flota.")
	}
	return b.String()
}

// Digest is the short plain-text form a notification carries: a title
// and three or four lines with the figures that matter most, the
// comparison only when it is available and the coverage always.
func (e Executive) Digest(loc *time.Location) (title, text string) {
	if loc == nil {
		loc = time.UTC
	}
	title = "Informe ejecutivo (" + windowLabel(e.Window) + ")"
	lines := []string{
		"Periodo: " + mdTime(e.Window.From, loc) + " → " + mdTime(e.Window.Until, loc),
	}
	alerts := fmt.Sprintf("Alertas: %d (críticas+altas: %d)", e.AlertsTotal, e.CriticalHigh)
	if f := e.Previous.Figures; f != nil {
		alerts += fmt.Sprintf("; periodo anterior: %d (%d)", f.AlertsTotal, f.CriticalHigh)
	} else {
		alerts += "; sin comparación con el periodo anterior"
	}
	lines = append(lines, alerts,
		fmt.Sprintf("SLA: respuesta %s, cierre %s; fuera de SLA: %d; vencidas ahora: %d",
			mdPct(e.SLA.RespondCompliancePct), mdPct(e.SLA.CloseCompliancePct), e.SLA.Breached, e.SLA.OverdueNow))
	if e.Coverage.Complete {
		lines = append(lines, "Cobertura: completa")
	} else {
		lines = append(lines, "Cobertura: incompleta, datos desde "+mdStamp(e.Coverage.DataFrom, loc))
	}
	if e.Coverage.TriageComplete != nil && !*e.Coverage.TriageComplete {
		lines = append(lines, "Historial de triaje parcial: el SLA puede quedarse corto")
	}
	return title, strings.Join(lines, "\n")
}
