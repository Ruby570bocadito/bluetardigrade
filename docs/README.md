# docs/ — documentación del proyecto

Guías para quien instala, opera y amplía bluetardigrade. El historial de cada
ronda de desarrollo está en el [CHANGELOG](../CHANGELOG.md) y en git.

## Empezar

| Documento | Para qué |
|-----------|----------|
| [GUIA-INICIO.md](GUIA-INICIO.md) | Primer arranque: motor, sensor, consola, CLI y problemas habituales |
| [INSTALACION-Y-ESTADO-SOC.md](INSTALACION-Y-ESTADO-SOC.md) | Instalador de Windows, recuperación y estado operativo |
| [DOCTOR.md](DOCTOR.md) | `engine doctor`: diagnóstico del despliegue, con salida JSON |
| [SMART-APP-CONTROL.md](SMART-APP-CONTROL.md) | Windows bloquea el instalador o un ejecutable |

## Desplegar y operar

| Documento | Para qué |
|-----------|----------|
| [OPERATIONS.md](OPERATIONS.md) | Manual de operación (inglés): instalación, flags y variables, API, almacenamiento, ingesta, SIEM, avisos, triaje, respuesta, cuentas de la consola, CI |
| [FLOTA-REMOTA.md](FLOTA-REMOTA.md) | Vigilar varios equipos desde un servidor: alta, identidades, TLS y cortafuegos |
| [WINDOWS-SERVER.md](WINDOWS-SERVER.md) | Despliegue persistente sin sesión interactiva |
| [AD-WEF-SUSCRIPCION.md](AD-WEF-SUSCRIPCION.md) | Registro de Seguridad de DC y servidores por WEF, sin instalarles nada |
| [STARTUP-FIXES.md](STARTUP-FIXES.md) | Arranque en Windows (inglés): origen del hub, CSP, credenciales heredadas |

## Detección y respuesta

| Documento | Para qué |
|-----------|----------|
| [DETECCION-Y-EVIDENCIA.md](DETECCION-Y-EVIDENCIA.md) | Detecciones de ficheros y evidencia forense |
| [SOC-INTEGRACIONES-E-INFORMES.md](SOC-INTEGRACIONES-E-INFORMES.md) | Fuentes observadas (IDS, osquery, cortafuegos, correo), reglas SOC e informes |
| [PHISHING.md](PHISHING.md) | Señales de phishing en correo EML y sus límites |
| [false-positive-control.md](false-positive-control.md) | Control de ruido (inglés): dedup, supresiones, correlación, límites |
| [INVESTIGACIONES-GUARDADAS-Y-ANALISTA.md](INVESTIGACIONES-GUARDADAS-Y-ANALISTA.md) | Búsquedas guardadas, exportación CSV y analista IA |
| [../intel/README.md](../intel/README.md) | Listas de inteligencia offline |

## Referencia

| Documento | Para qué |
|-----------|----------|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Arquitectura (inglés): diagramas, contrato del esquema de eventos, árbol del repositorio |
| [api/openapi.yaml](api/openapi.yaml) | Contrato de la API del motor, vigilado en CI |
| [MODELO-DE-AMENAZAS.md](MODELO-DE-AMENAZAS.md) | Análisis STRIDE de las superficies del proyecto |
| [assets/README.md](assets/README.md) | Logo, capturas de la consola y cómo se regeneran |

## Proyecto

| Documento | Para qué |
|-----------|----------|
| [ROADMAP.md](ROADMAP.md) | Dirección del producto por horizontes |
| [PLAN-DETALLADO.md](PLAN-DETALLADO.md) | Diseño de cada punto del TODO, con criterios de cierre |
| [../TODO.md](../TODO.md) | Lista de trabajo |
| [PRUEBAS-PENDIENTES.md](PRUEBAS-PENDIENTES.md) | Pruebas que necesitan un Windows real |
| [agentes/](agentes/PROTOCOLO.md) | Protocolo de trabajo entre agentes de desarrollo |
