import { describe, expect, test } from 'bun:test'
import { legacyTarget } from './legacy-links'

const at = (link: string) => {
  const url = new URL(link, 'http://consola.lab')
  return legacyTarget(url.pathname, url.search)
}

describe('old links of the classic console', () => {
  test('the alert queue keeps its keys, so a notification link still opens its alert', () => {
    expect(at('/?view=alertas&alert=0123456789abcdef')).toBe('/alertas?alert=0123456789abcdef')
    expect(at('/?view=alertas&historial=1&estado=open&sev=critical&q=lsass')).toBe('/alertas?historial=1&estado=open&sev=critical&q=lsass')
  })

  test('a host page names the host as equipo', () => {
    expect(at('/?view=equipos&host=LAB-WKS-01')).toBe('/equipos?equipo=LAB-WKS-01')
    expect(at('/?view=equipos')).toBe('/equipos')
  })

  test('the feed becomes an Investigar query with its type and its text as one phrase', () => {
    expect(at('/?view=flujo&tipo=process.create&fq=powershell+-enc')).toBe('/investigar?q=tipo%3Aprocess.create+%22powershell+-enc%22')
    expect(at('/?view=flujo&fq=certutil')).toBe('/investigar?q=certutil')
    expect(at('/?view=flujo')).toBe('/investigar')
  })

  test('the SQL console and the analyst are modes of Investigar', () => {
    expect(at('/?view=consulta')).toBe('/investigar?modo=sql')
    expect(at('/?view=analista')).toBe('/investigar?modo=analista')
  })

  test('the detection views are tabs of Detección; the rules keep their query and open rule', () => {
    expect(at('/?view=reglas&rq=lateral&regla=R-042')).toBe('/deteccion?regla=R-042&q=lateral')
    expect(at('/?view=cadenas')).toBe('/deteccion?vista=cadenas')
    expect(at('/?view=inteligencia')).toBe('/deteccion?vista=indicadores')
    expect(at('/?view=simulacion&sc=credential-access')).toBe('/deteccion?sc=credential-access&vista=validacion')
    expect(at('/?view=supresiones&rq=old')).toBe('/deteccion?vista=supresiones')
    expect(at('/?view=probador')).toBe('/deteccion?vista=probador')
    expect(at('/?view=ruido')).toBe('/deteccion?vista=ruido')
  })

  test('a report lens opens the same report, window and case', () => {
    expect(at('/?view=informes&informe=executive&ventana=7d')).toBe('/informes?ventana=7d&vista=ejecutivo')
    expect(at('/?view=informes&informe=incident&caso=0123456789abcdef')).toBe('/informes?caso=0123456789abcdef&vista=incidente')
    expect(at('/?view=informes&informe=fleet')).toBe('/informes?vista=flota')
    expect(at('/?view=informes&informe=unknown')).toBe('/informes')
  })

  test('the audit queue of Respuesta keeps its class as a tab or a filter', () => {
    expect(at('/?view=respuesta&clase=denied')).toBe('/respuesta?vista=denegaciones')
    expect(at('/?view=respuesta&clase=executed')).toBe('/respuesta?vista=registro&filtro=ejecutadas')
    expect(at('/?view=respuesta&clase=followup')).toBe('/respuesta?vista=registro&filtro=seguimiento')
    expect(at('/?view=respuesta')).toBe('/respuesta?vista=registro')
  })

  test('the other views keep their name; the panel and an unknown view open Inicio', () => {
    expect(at('/?view=estado')).toBe('/plataforma')
    expect(at('/?view=incidentes&incidente=0123456789abcdef')).toBe('/incidentes?incidente=0123456789abcdef')
    expect(at('/?view=directorio')).toBe('/directorio')
    expect(at('/?view=ajustes')).toBe('/ajustes')
    expect(at('/?view=panel')).toBe('/')
    expect(at('/?view=panel&pestana=resumen')).toBe('/')
    expect(at('/?view=panel&pestana=deteccion')).toBe('/analitica')
    expect(at('/?view=panel&pestana=actividad')).toBe('/analitica?vista=actividad')
    expect(at('/?view=nope')).toBe('/')
  })

  test('unknown keys travel along', () => {
    expect(at('/?view=alertas&custom=keep&alert=x')).toBe('/alertas?custom=keep&alert=x')
  })
})

describe('old links of the new console and the phone view', () => {
  test('/v2 paths lose their prefix and keep their query', () => {
    expect(at('/v2')).toBe('/')
    expect(at('/v2/')).toBe('/')
    expect(at('/v2/alertas?alert=0123456789abcdef')).toBe('/alertas?alert=0123456789abcdef')
    expect(at('/v2/investigar?modo=analista&alertas=a%2Cb')).toBe('/investigar?modo=analista&alertas=a%2Cb')
  })

  test('the phone view opens Inicio', () => {
    expect(at('/movil')).toBe('/')
    expect(at('/movil/')).toBe('/')
  })
})

describe('the classic console\'s address of the switch week', () => {
  test('its views land where they live now, and without a view it opens Inicio', () => {
    expect(at('/clasica?view=alertas&alert=x')).toBe('/alertas?alert=x')
    expect(at('/clasica?view=equipos&host=LAB-WKS-01')).toBe('/equipos?equipo=LAB-WKS-01')
    expect(at('/clasica')).toBe('/')
    expect(at('/clasica/movil')).toBe('/')
  })
})

describe('what is never redirected', () => {
  test('the new pages and the root without a view', () => {
    expect(at('/')).toBeNull()
    expect(at('/?alert=x')).toBeNull()
    expect(at('/alertas?view=alertas')).toBeNull()
    expect(at('/v2x')).toBeNull()
    expect(at('/login?next=%2F%3Fview%3Dalertas')).toBeNull()
  })
})
