// Old console links keep working now that the command center holds the
// root: the classic console's /?view=… links (bookmarks, and the alert
// links of notifications already delivered), the /v2/… links from before
// the move, and the old phone view /movil. Each one maps to where the same
// thing lives now. The proxy answers with a permanent redirect once the
// request has a session, so a link that goes through the sign-in page
// first keeps its destination. Pure string work, tested without a server.
//
//   /?view=alertas&alert=X        → /alertas?alert=X (the queue's keys are the same)
//   /?view=equipos&host=X         → /equipos?equipo=X
//   /?view=flujo&tipo=T&fq=Q      → /investigar?q=tipo:T "Q"
//   /?view=consulta | analista    → /investigar?modo=sql | modo=analista
//   /?view=reglas&rq=Q&regla=R    → /deteccion?regla=R&q=Q; the other detection
//                                   views become its tabs (inteligencia →
//                                   indicadores, simulacion → validacion)
//   /?view=informes&informe=K     → /informes?vista=<K's tab> (ventana and caso kept)
//   /?view=respuesta&clase=C      → /respuesta?vista=registro or denegaciones (&filtro=…)
//   /?view=estado                 → /plataforma; panel → / (its Detección and
//                                   Actividad tabs → /analitica); the rest keep their name
//   /v2/…?…                       → the same path without /v2, query kept
//   /movil                        → /
//   /clasica?view=…, /clasica/movil → as /?view=… and /movil (the classic
//                                   console's address during the switch,
//                                   before it was deleted)
// Unknown keys travel along untouched.
import { readLensState, viewFromParam, type ConsoleView } from './url-state'
import { classicEventQuery } from './v2/saved-search-carryover'

/** Detection tab of each classic detection view (null: the rules tab, the default). */
const DETECTION_TAB: Partial<Record<ConsoleView, string | null>> = {
  reglas: null,
  cadenas: 'cadenas',
  inteligencia: 'indicadores',
  supresiones: 'supresiones',
  probador: 'probador',
  ruido: 'ruido',
  simulacion: 'validacion',
}

/** Reports tab of each engine report kind the classic Informes view used. */
const REPORT_TAB: Record<string, string> = { executive: 'ejecutivo', soc: 'soc', fleet: 'flota', incident: 'incidente' }

/** Respuesta tab and audit filter for each class of the classic audit queue. */
const RESPOND_LENS: Record<string, { vista: string; filtro?: string }> = {
  all: { vista: 'registro' },
  executed: { vista: 'registro', filtro: 'ejecutadas' },
  followup: { vista: 'registro', filtro: 'seguimiento' },
  denied: { vista: 'denegaciones' },
}

function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

/** Moves one key to another name, keeping its value (nothing when absent or empty). */
function rename(params: URLSearchParams, from: string, to: string) {
  const value = params.get(from)
  params.delete(from)
  if (value) params.set(to, value)
}

/** Where an old console link lives now, or null when the link is not an old one. */
export function legacyTarget(pathname: string, search: string): string | null {
  if (pathname === '/v2' || pathname.startsWith('/v2/')) return withQuery(pathname.slice(3) || '/', new URLSearchParams(search))
  if (pathname === '/movil' || pathname === '/movil/' || pathname === '/clasica/movil' || pathname === '/clasica/movil/') return '/'
  if (pathname === '/clasica' || pathname === '/clasica/') {
    const params = new URLSearchParams(search)
    return params.has('view') ? legacyTarget('/', search) : withQuery('/', params)
  }
  if (pathname !== '/') return null
  const params = new URLSearchParams(search)
  if (!params.has('view')) return null
  const view = viewFromParam(params.get('view'))
  params.delete('view')
  switch (view) {
    case 'panel': {
      // the panel's charts live in Analítica now; its summary is Inicio
      const tab = params.get('pestana')
      params.delete('pestana')
      if (tab === 'deteccion') return withQuery('/analitica', params)
      if (tab === 'actividad') {
        params.set('vista', 'actividad')
        return withQuery('/analitica', params)
      }
      return withQuery('/', params)
    }
    case 'estado':
      return withQuery('/plataforma', params)
    case 'alertas':
    case 'incidentes':
    case 'directorio':
    case 'ajustes':
      return withQuery(`/${view}`, params)
    case 'equipos':
      rename(params, 'host', 'equipo')
      return withQuery('/equipos', params)
    case 'flujo': {
      const lens = readLensState(search)
      params.delete('tipo')
      params.delete('fq')
      const q = classicEventQuery(lens.tipo, lens.fq)
      if (q) params.set('q', q)
      return withQuery('/investigar', params)
    }
    case 'consulta':
    case 'analista':
      params.set('modo', view === 'consulta' ? 'sql' : 'analista')
      return withQuery('/investigar', params)
    case 'informes': {
      const tab = REPORT_TAB[params.get('informe') ?? '']
      params.delete('informe')
      if (tab) params.set('vista', tab)
      return withQuery('/informes', params)
    }
    case 'respuesta': {
      const lens = RESPOND_LENS[params.get('clase') ?? 'all'] ?? RESPOND_LENS.all
      params.delete('clase')
      params.set('vista', lens.vista)
      if (lens.filtro) params.set('filtro', lens.filtro)
      return withQuery('/respuesta', params)
    }
    default: {
      // the detection views: the rules query only exists on the rules tab
      const tab = DETECTION_TAB[view] ?? null
      if (tab) {
        params.delete('rq')
        params.set('vista', tab)
      } else {
        rename(params, 'rq', 'q')
      }
      return withQuery('/deteccion', params)
    }
  }
}
