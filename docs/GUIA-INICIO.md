# Inicio rápido

Ejecuta estos pasos desde la raíz del repositorio. Conecta
[Sysmon](OPERATIONS.md#real-telemetry-with-sysmon-recommended), el sensor ETW
o [logs observados de proveedores SOC](SOC-INTEGRACIONES-E-INFORMES.md).
El producto no instala un generador de eventos demo; sin sensor no aparecen eventos.

## Compilar y validar

Necesitas Go 1.26+, según `go.mod`. En Linux/macOS o una terminal con `make`:

```bash
git clone https://github.com/Ruby570bocadito/bluetardigrade.git
cd bluetardigrade
make build
./bin/engine validate
```

En Windows puedes compilar directamente:

```powershell
go build -o bin/engine.exe ./cmd/engine
go build -o bin/collector.exe ./cmd/collector
.\bin\engine.exe validate
```

La [instalación de Windows](OPERATIONS.md#one-command-install-windows)
también incluye comandos `sf-*` y herramientas de Sysmon.

Con los servicios iniciados, ejecuta `sf-engine doctor` (o
`.\bin\engine.exe doctor` desde el repositorio). Comprueba reglas, ingesta,
tokens, persistencia, Sysmon y consola sin generar eventos. Un error devuelve
codigo 1; una muestra vacia o datos de prueba generan avisos. Puedes exportar
el diagnostico con `-json`: [opciones y limites](DOCTOR.md).

## CLI interactiva

Abre `./bin/engine run -i` —en Windows, `.\bin\engine.exe run -i`— y en
otra terminal conecta el sensor o importa logs observados con
`./bin/collector -source suricata -observer IDS-01 -file /ruta/eve.json`.

| Tecla | Uso |
|-------|-----|
| `1` / `2` / `Tab` | Alertas / reglas |
| `↑↓`, `j/k` | Seleccionar; desplazar detalle |
| `Enter` | Ver detalle |
| `/` | Buscar por regla, host, usuario, resumen o tag |
| `s` | Cambiar severidad |
| `p` / `Espacio` | Pausar únicamente la pantalla |
| `Esc` | Volver; limpiar filtros |
| `?` | Consultar ayuda |
| `q` / `Ctrl+C` | Apagar el motor |

El panel conserva las últimas 100 alertas. Al pausar continúan detección,
API y entregas; al reanudar ves el estado actual. Para guardar histórico,
inicia con `-store ./sf-store.db`: [persistencia](OPERATIONS.md#persistent-storage-sqlite-opt-in).

## Dashboard

Necesitas Bun. Mantén el motor encendido y abre otra terminal:

```bash
cd web/console
bun install --frozen-lockfile
bun run dev
```

Abre [localhost:3000](http://localhost:3000): es el centro de mando. **Inicio**
dice en una línea qué necesita atención y por qué, con los cinco números
(eventos por minuto, alertas abiertas, equipos en línea, riesgo máximo y
reglas activas), la matriz ATT&CK, las alertas en directo y la salud de los
equipos. El menú lateral cuenta en cada página las alertas abiertas, los casos
abiertos y los sensores sin señal. Los recuentos son muestras del búfer de la
consola; los totales del motor se muestran aparte, y `—` indica que falta una
lectura. [Detalle de los accesos](INVESTIGACION-CLI-Y-TRIAJE.md).

En **Alertas**, alterna **En vivo** e **Histórico**. En vivo filtra lo que ha
recibido la consola; el histórico busca en el motor y pagina hacia atrás y
hacia delante. Filtra por severidad, estado (nuevas, reconocidas, cerradas o
todas sin cerrar) y asignación, y guarda las búsquedas que repitas. La URL
conserva los filtros, el modo y la alerta abierta: un enlace de un aviso abre
su alerta aunque ya no esté en la ventana en vivo.

Con `-store ./sf-store.db` se consulta SQLite. Sin ese flag solo están las
últimas 256 alertas en memoria, y la interfaz lo indica.
Los límites exactos del escaneo (cursores, retención, presupuesto de 5 000 candidatos y 4 s) están en [OPERATIONS.md](OPERATIONS.md).

La barra superior incluye **Buscar**, disponible también en móvil. Con teclado,
**Ctrl+K / ⌘K** abre la paleta: busca una sección, un equipo, una alerta o una
acción (actualizar los datos, cambiar de idioma, el modo NOC). Usa ↑/↓, Enter y
Esc. Las búsquedas no distinguen mayúsculas ni tildes. **g** y una letra abren
una sección (**g a** Alertas, **g n** Incidentes, **g l** Analítica, **g m** el
modo NOC…) y **?** las lista todas. Los atajos respetan los campos de texto y
las ventanas abiertas; al cerrar una ventana se recupera el foco anterior.

El analista IA es opcional. En otra terminal, desde la raíz:

```bash
cd web/console-service
bun install --frozen-lockfile
bun run dev
```

Configura el modelo siguiendo el [README de la consola](../web/console/README.md).
La telemetría y el triaje funcionan sin el hub.

## Conexión y problemas habituales

Copia [`web/console/.env.example`](../web/console/.env.example) a
`web/console/.env.local` cuando necesites cambiar los valores por defecto.
`ENGINE_API_URL` y `SF_API_TOKEN` se usan en el servidor. Los tokens
deben quedarse allí: las variables `NEXT_PUBLIC_*` llegan al navegador.

| Síntoma | Qué comprobar |
|---------|---------------|
| Motor offline | Motor encendido, API en 7778 y `ENGINE_API_URL` correcto |
| Error 401 | `SF_API_TOKEN` coincide con `-api-token`; reinicia Next.js tras cambiarlo |
| Error 403 | Hostname loopback o autorizado en `CONSOLE_ALLOWED_HOSTS` |
| CLI sin alertas | Sensor enviando datos; búsqueda y severidad sin filtros que los oculten |
| `-i` usa salida plana | La salida necesita un terminal; la redirección activa el modo plano |
| Analista desconectado | Hub de 3003 encendido y modelo configurado |
| Reglas no encontradas | Ejecutar desde la raíz o pasar `-rules` / `-sequences` explícitos |

## Verificar cambios

`make test` ejecuta los tests de Go. `make ci` ejecuta la batería completa
con los requisitos del Makefile: staticcheck, Bun, Rust y Python con PyYAML.
La inspección de procesos requiere un sistema compatible y ETW requiere Windows.

[README](../README.md) · [Mapa de documentación](README.md)
