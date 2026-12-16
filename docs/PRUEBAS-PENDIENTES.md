# Pruebas pendientes en Windows (rama `feat/soc-dashboard-readme`)

Comprobado automáticamente:
- pruebas de Go, de la consola, del hub y del sensor (Linux y Windows), con clippy limpio;
- DOM, Chromium y analista;
- lanzador y sintaxis de PowerShell.

En el laboratorio local, con motor real y navegador, se probó además:
- la inteligencia (IP, rango, dominio con subdominio y hash);
- la línea base (aprender, avisar y recordar tras reiniciar);
- la pestaña Inteligencia, las cadenas entre equipos y el informe del incidente;
- las cuentas con roles: el lector es rechazado y el triaje queda firmado con la
  cuenta, no con «consola».

**Pase automático en Windows 11 (31 de octubre)**, con binarios reales y puertos
propios (17xxx/18xxx), sin tocar la instalación en marcha:
- toda la batería E2E de `scripts/dev-tests` (autenticación, TLS de ingesta,
  ciclo de vida, avisos externos, almacén SQLite, beaconing, umbrales, riesgo,
  escenarios, SIEM, Sigma, informes y ruido, secuencias), el canal SOC completo
  y la forense de ficheros;
- `scripts/windows/smoke_respond.ps1`: respuesta activa con kills reales,
  29/29;
- `go test ./...`, el PATH del instalador (7/7) y el lanzador;
- tres pruebas dependían del entorno y ahora no: un tiempo de espera de 1 s en
  `doctor` con TLS, una espera fija de 0,5 s en `smoke_lifecycle`, y el motor de
  `e2e_siem` arrancando en el 7777 por defecto; además `e2e_risk_a1` no leía
  fechas con 7 decimales, que es lo que da el reloj de Windows.

No se pasó `check_installer_behavior.ps1` porque detiene las tareas
programadas de arranque por su nombre global y pararía una instalación en
uso; la cubre el CI en un Windows limpio.

Lo de esta lista necesita **tu Windows real**: privilegios de administrador,
Sysmon o un segundo equipo. Marca cada casilla al terminar.

**Estado (4 de octubre, en tu equipo):** las secciones 2, 5 y 6 se probaron juntos y están
marcadas `[x]`. Las casillas que siguen vacías en ellas son comprobaciones visuales de la consola.
En la primera prueba real salieron y se corrigieron cinco fallos del sensor y del motor:
- DNS sin respuesta;
- procesos cortos sin ruta;
- registro sin nombre de clave;
- falsos «C2 beacon» por DNS y por el router;
- reconexión silenciosa.

Notación: **[normal]** = PowerShell normal; **[admin]** = PowerShell abierta como
administrador; **[otro equipo]** = el equipo remoto. Pega los comandos de uno en uno.

## 0. Antes de empezar

- [ ] **[normal]** La consola responde y el motor es el nuevo:
  `sf-console -Status`, luego abre <http://localhost:3000>.
- [ ] La barra lateral tiene: Panel, Flujo en vivo, Alertas, Incidentes, Equipos,
  Detección, Respuesta activa y Analista IA.

## 1. Consola: funciones nuevas

- [ ] **Selección múltiple (Alertas):**
  - Marca 2 o 3 casillas: aparece la barra «N seleccionadas».
  - Prueba Reconocer con una nota: las alertas pasan a «reconocida».
- [x] **Añadir a incidente:**
  - Desde la barra, crea un incidente nuevo y pulsa «Abrir incidente».
  - Se ve el caso con sus alertas, el grafo y la línea de tiempo.
- [x] **Incidentes:**
  - Cambia el estado a «Investigando» y pon responsable y resumen.
  - Añade una nota: aparece en la línea de tiempo.
  - Recarga la página: sigue igual, porque se guarda en el motor.
- [ ] **Suprimir:**
  - En el detalle de una alerta, pulsa «Suprimir en este equipo», con motivo y 24 horas.
  - Aparece en Detección → Supresiones con su caducidad.
- [ ] **Probador** (Detección → Probador): el ejemplo «Descarga con certutil» debe
  devolver la regla «Descarga con certutil o bitsadmin».
- [ ] **Avisos:**
  - Pulsa la campana de la cabecera, activa «Notificación del navegador» y acepta el permiso.
  - Pulsa «Probar sonido».
  - Con una alerta crítica nueva (paso 2), debe salir el aviso de Windows.
- [ ] **Modo NOC:**
  - Pulsa el botón del monitor en la cabecera (o `Ctrl+K` y escribe «noc»).
  - Debe ir a pantalla completa y rotar cada 20 s.
  - Las flechas cambian de pantalla, Espacio pausa y Esc sale.
- [ ] **Chip de sesión (cabecera):**
  - Muestra «local · Administrador».
  - Al pulsarlo se abre un panel con tus permisos y «Auditoría de la consola».
  - Tras reconocer una alerta, pulsa «Actualizar»: la acción aparece como «Triaje de alerta · Hecho».
- [ ] **Informe del incidente:**
  - En un incidente, pulsa «Informe .md» y luego «Informe imprimible».
  - Abre el `.html` descargado: se ve el caso con el grafo y la línea de tiempo.
  - El botón «Imprimir / guardar PDF» abre el diálogo de impresión.
  - El grafo del incidente solo muestra los equipos del caso, no los demás.
- [ ] **Detección → Inteligencia:** la pestaña existe (también `g l` o `Ctrl+K` «inteligencia»).
  Sin listas, dice cómo añadirlas. La tarjeta «Equipos en línea base» cuenta al menos 1.
- [ ] **Chip «detectores» (cabecera):**
  - Al pulsarlo se abre un panel completo, no recortado, con Correlador, Beaconing, Umbrales y Línea base.
  - Inteligencia solo aparece si hay listas cargadas.
  - Pulsar la fila «Correlador» lleva a Detección → Cadenas.
  - El panel de la campana de avisos también se ve entero.
- [ ] **Detección → Cadenas:**
  - Aparecen «Credenciales y ejecucion remota en varios equipos» y «Cuenta saltando entre equipos».
  - Ambas con la etiqueta «misma cuenta en N equipos o más».
  - Cada paso muestra sus alternativas (por ejemplo, «5 alternativas»).

## 2. Sensor ETW con red, registro y latido

- [x] **[admin]** Arranca el sensor (déjalo abierto):

  ```powershell
  & "$env:LOCALAPPDATA\bluetardigrade\bin\security-sensor.exe" --addr 127.0.0.1:7777 --spool "$env:LOCALAPPDATA\bluetardigrade\spool\sensor.ndjson"
  ```

  La primera línea debe terminar en `capture=process+sha256+network+dns+registry`.
- [x] **[normal]** Red: `Test-NetConnection example.com -Port 443`. En Flujo en vivo
  aparece un `network.connect` de `powershell.exe` hacia el puerto 443. **Nuevo:** en
  su detalle, `domain` debe ser `example.com`, porque el sensor recuerda la respuesta DNS.
- [x] **[normal]** DNS: `Resolve-DnsName example.org`. Aparece un `network.connect`
  con protocolo `dns`, dominio `example.org`, una IP de respuesta y `dns_status` 0.
  Si repites el comando en menos de un minuto, no sale otro: es intencionado.
  Si esperas más de un minuto sin repetirlo, la siguiente vez sí sale.
- [x] **[normal]** Ruta y hash del ejecutable. Ejecuta `whoami` y luego:

  ```powershell
  (Get-FileHash C:\Windows\System32\whoami.exe).Hash.ToLower()
  ```

  En Flujo en vivo, el `process.create` de `whoami.exe` debe tener
  `image = C:\Windows\System32\whoami.exe` y `hashes.sha256` igual al valor del comando.
- [x] Nombres largos: busca en Flujo en vivo un `RuntimeBroker.exe` o `SearchProtocolHost.exe`.
  El nombre debe salir completo, no cortado a 14 letras (`RuntimeBroker.`).
- [x] Con el sensor en marcha, el Administrador de tareas no debe mostrar más de un
  par de % de CPU para `security-sensor.exe` en reposo.
- [x] **[normal]** Registro (inofensivo). Debe saltar «Persistencia en clave Run via registro».
  Si la ventana de PowerShell ya estaba abierta antes de arrancar el sensor, la clave sale como
  `?\Software\Microsoft\Windows\CurrentVersion\Run`: el `?` indica que la raíz (HKCU) no se pudo
  resolver, y es normal.

  ```powershell
  New-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'bt-prueba' -Value 'C:\Windows\notepad.exe' -PropertyType String -Force
  ```

- [x] **[normal]** Borra la prueba:

  ```powershell
  Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'bt-prueba'
  ```

- [x] **Latido (Equipos):**
  - Tu equipo aparece «en línea», con el sensor `etw`, tu versión de Windows y
    «Último latido hace menos de 1 min».
- [x] **Sensor sin señal:**
  - Cierra la ventana del sensor (Ctrl+C) y espera 3 o 4 minutos.
  - En Equipos tu equipo pasa a «sin señal», con un contador rojo en la barra
    lateral, y en Alertas aparece «Sensor sin señal» (alta).
  - Vuelve a arrancar el sensor: el equipo vuelve a «en línea».
- [x] **El inventario sobrevive a un reinicio del motor (con el sensor en marcha):**
  - **[normal]** `sf-console -Stop; sf-console`
  - Equipos muestra tu equipo enseguida, sin esperar al siguiente latido.
  - Durante los 3 minutos siguientes **no** debe aparecer «Sensor sin señal».
- [x] **Tras Ctrl+C no queda ninguna sesión ETW abierta:**
  - **[admin]** Ejecuta `logman query -ets`.
  - En la lista no deben aparecer `bluetardigrade-sensor` ni `bluetardigrade-sensor-netreg`.

## 3. Sensor de Sysmon (corregido)

Su bucle en vivo llamaba a un método que .NET no tiene. Se ha cambiado por una
lectura por número de registro, y ahora también envía latido.

- [ ] **[admin]** Si no tienes Sysmon: `sf-sensor -SetupSysmon`.
- [ ] **[normal]** Ejecuta `sf-sensor`:
  - Los eventos salen al momento.
  - **No** debe repetirse «stream interrupted» cada 5 segundos.
- [ ] En Equipos, tu equipo muestra también la fuente `sysmon`.
- [ ] **[normal]** Con `sf-sensor` en marcha, `Resolve-DnsName example.org`. En Flujo en vivo,
  el `network.connect` con protocolo `dns` debe llevar también una IP de destino (antes
  salía vacía).

## 4. Flota remota (con un segundo equipo)

Guía completa: [FLOTA-REMOTA.md](FLOTA-REMOTA.md). En la consola: Equipos → «Añadir
equipos», que genera todos los comandos. Lo recomendado ahora es el **alta por token**
(sección 11): hazla primero en este equipo y repítela en el segundo con la IP del
portátil y TLS. Lo que sigue es el método manual, con identidad en fichero.

- [ ] **[normal]** Identidad: `sf-engine ingest-identity --name pc-prueba --host <NOMBRE-DEL-OTRO-EQUIPO>`.
  Guarda el token.
- [ ] **[normal]** Pega la entrada en `tools\config\ingest-identities.yaml` (el
  asistente lo abre con notepad).
- [ ] **[normal]** `sf-engine doctor` dice «Identidades de sensores: 1 identidad de sensor
  valida». Si dice «El motor no arrancaria», corrige el fichero antes de seguir.
- [ ] **[normal]** `sf-console -Stop; sf-console`
- [ ] **[normal]** Comprueba que el motor escucha en la red: `netstat -ano | findstr :7777`
  debe mostrar `0.0.0.0:7777`.
- [ ] El sensor de **este** equipo necesita ahora token: crea también una identidad
  para él, o arráncalo con `--token`.
- [ ] **[admin]** Cortafuegos:

  ```powershell
  New-NetFirewallRule -DisplayName "bluetardigrade ingest" -Direction Inbound -Protocol TCP -LocalPort 7777 -Action Allow -Profile Domain,Private
  ```

- [ ] **[otro equipo, admin]** Copia allí `security-sensor.exe` y arráncalo con
  `--addr <IP-del-servidor>:7777 --token "<token>"`. Debe aparecer en Equipos «en
  línea», con la IP del otro equipo en «Conexión desde».
- [ ] **Seguridad:** en el otro equipo, arranca el sensor con un token falso. Debe ser
  rechazado y el equipo no debe aparecer.
- [ ] **TLS (opcional):**
  - Crea el certificado con el comando de FLOTA-REMOTA.md y reinicia.
  - Copia `ingest-cert.pem` al otro equipo y añade `--tls-ca` al sensor.
  - Debe conectar igual. Sin `--tls-ca` debe fallar.
- [ ] **Tarea programada** (FLOTA-REMOTA.md): reinicia el otro equipo; el sensor debe
  arrancar solo y el equipo volver a «en línea».

## 5. Inteligencia offline (listas locales)

El motor no descarga listas: lee los ficheros que dejes en la carpeta `intel`.
Formato en `intel\README.md`. Con el sensor ETW en marcha:

- [x] **[normal]** Crea una lista de prueba con un dominio y el hash de `charmap.exe`:

  ```powershell
  Set-Content -Path "$env:LOCALAPPDATA\bluetardigrade\intel\prueba.txt" -Value @('# lista de prueba', 'example.net', (Get-FileHash C:\Windows\System32\charmap.exe).Hash)
  ```

- [ ] En unos 15 s, Detección → Inteligencia muestra la lista `prueba` con «Dominios 1» y «Hashes 1».
- [x] **[normal]** `Resolve-DnsName www.example.net`: salta «Indicador de amenaza conocido»
  (alta, regla `intel-match-prueba`) por el dominio, aunque la lista diga solo `example.net`.
- [x] **[normal]** `Start-Process charmap`: salta otra alerta, esta vez por el hash.
  Cierra el Mapa de caracteres.
- [ ] Las coincidencias aparecen en «Últimas coincidencias y procesos nuevos».
- [ ] **[normal]** `sf-engine doctor` muestra «Inteligencia: 2 indicadores en 1 lista».
- [ ] El chip «detectores» de la cabecera se pone ámbar y su fila Inteligencia cuenta las coincidencias.
- [x] **[normal]** Borra la lista. La pestaña vuelve a «Sin listas» en unos 15 s:

  ```powershell
  Remove-Item "$env:LOCALAPPDATA\bluetardigrade\intel\prueba.txt"
  ```

## 6. Línea base: proceso nunca visto

Por defecto aprende durante 24 horas. Para probarlo, se acorta a 3 minutos y luego
se deja como estaba.

- [x] **[normal]** Acorta el aprendizaje y reinicia:

  ```powershell
  Set-Content "$env:LOCALAPPDATA\bluetardigrade\tools\config\baseline.learn" '3m'; sf-console -Stop; sf-console
  ```

- [ ] Detección → Inteligencia, tarjeta «Equipos en línea base»: dice «periodo 3 min».
- [x] Con el sensor en marcha, usa el equipo 3 o 4 minutos y luego ejecuta `winver`.
  Debe salir «Proceso nunca visto en este equipo» (baja), con la ruta
  `C:\Windows\System32\winver.exe`. Si ya habías ejecutado `winver`, prueba con `msinfo32`.
- [ ] Ejecuta `winver` otra vez: **no** sale otra alerta (solo la primera vez).
- [ ] En Equipos, abre tu equipo. La tarjeta «Línea base de procesos»:
  - dice «Activa»;
  - lista los procesos conocidos (escribe `winver` en el filtro);
  - muestra arriba el proceso nuevo, que al pulsarlo abre su alerta.
- [x] **[normal]** `sf-engine doctor` muestra «Linea base: Aprendizaje de 3m0s
  (tools/config/baseline.learn)».
- [x] **[normal]** Vuelve a las 24 horas:

  ```powershell
  Remove-Item "$env:LOCALAPPDATA\bluetardigrade\tools\config\baseline.learn"; sf-console -Stop; sf-console
  ```

## 7. Inicio de sesión, verificación en dos pasos, cuentas y roles (también desde la consola)

Sin cuentas, la consola abre sin pedir nada a quien use el equipo. Con cuentas, pide iniciar
sesión y queda registrado quién hace cada cosa.

- [ ] **[normal]** `sf-stop` y después `sf-start`. Antes de arrancar pregunta «create the
  administrator account now? [Y/n]». Pulsa Intro, acepta el nombre que propone (o escribe
  `jefa`) y una contraseña de al menos 12 caracteres, dos veces. No se ve al escribirla.
  Debe decir «account … created (admin)» y, al final, «sign-in: console accounts (…)».
- [ ] **[normal]** Crea una cuenta de solo lectura:

  ```powershell
  sf-console -AddUser luis -Role viewer
  ```

- [ ] **[normal]** `sf-engine doctor` debe decir «Cuentas de la consola: 2 cuentas
  (administradores 1, analistas 0, lectores 1)».
- [ ] El navegador abre la página «Iniciar sesión», no el diálogo gris del navegador.
  - Con una contraseña mala vuelve al formulario con «Usuario o contraseña incorrectos».
  - Antes de entrar, abre `http://localhost:3000/equipos`: pide iniciar sesión y, al
    entrar, abre Equipos. Un enlace antiguo (`http://localhost:3000/?view=equipos`)
    hace lo mismo.
- [ ] Entra como `luis`:
  - En Ajustes › Mi cuenta sale `luis` con el rol «Lector».
  - En el detalle de una alerta, en lugar de los botones de triaje sale «Tu rol es de
    solo lectura: puedes consultar las alertas, pero no cambiarlas.».
- [ ] Entra como el administrador (ventana de incógnito):
  - Reconoce una alerta. En su detalle, en «Ciclo de vida», junto al id sale tu cuenta, no `· consola`.
  - En Ajustes › Auditoría salen los inicios de sesión de `luis` y el tuyo, y tu acción.
  - En ese mismo panel, «Cerrar sesión» vuelve al formulario. Recargar no entra sin contraseña.
- [ ] **[normal]** Con `luis` dentro en una ventana, cambia su contraseña:
  `sf-console -AddUser luis -Role viewer`. En unos segundos su ventana vuelve al formulario con
  «Tu sesión ha terminado».
- [ ] El fichero `"$env:LOCALAPPDATA\bluetardigrade\data\console-audit.jsonl"` tiene esas líneas,
  también los inicios y cierres de sesión.
- [ ] **[normal]** Verificación en dos pasos. Ten a mano una app de autenticación en el móvil
  (Microsoft o Google Authenticator, Aegis…).
  - Entra como el administrador. En el chip de sesión, «Verificación en dos pasos: Desactivada»
    → «Activar». Escanea el QR, escribe el código de 6 cifras y guarda los 10 códigos de
    recuperación que aparecen.
  - Cierra sesión y vuelve a entrar: tras la contraseña pide el código. Uno mal dice «Código
    incorrecto»; el de la app entra.
  - Vuelve a entrar con un código de recuperación en lugar del de la app. El chip dice
    «9 códigos de recuperación».
- [ ] **[normal]** Obligatoria por rol: `sf-console -RequireMfa viewer`. Debe decir que `luis` la
  configurará al entrar. Entra como `luis`: tras la contraseña muestra el QR y no entra hasta
  activarla. Para quitarla: `sf-console -ResetMfa luis` y `sf-console -RequireMfa none`.
- [ ] **[normal]** `sf-engine doctor` dice «verificacion en dos pasos: 1 de 2» (o los que hayas
  activado).
- [ ] Cuentas desde la consola. Entra como el administrador y abre Ajustes → Cuentas.
  - Crea la cuenta `marta` con rol Lector. Copia la contraseña temporal que aparece.
  - En otra ventana de incógnito entra como `marta` con esa contraseña: pide «Elige tu
    contraseña» y no entra hasta guardarla. Después entra con la suya.
  - Desde el administrador: cambia el rol de `marta` a Analista, deshabilítala (su ventana
    vuelve al formulario y no puede entrar), habilítala, restablece su contraseña y elimínala.
  - En tu propia fila no hay botones. En la auditoría del chip de sesión aparece cada acción
    con la cuenta afectada.
- [ ] En el chip de sesión, «Cambiar contraseña»: con la actual mal dice «La contraseña actual no
  es correcta»; con todo bien dice «Contraseña cambiada» y sigues dentro.
- [ ] **[normal]** `sf-console -RemoveUser luis`. Debe decir «cuenta luis eliminada».
- [ ] **[normal]** Para volver a la consola sin cuentas, borra el fichero, evita que `sf-start`
  vuelva a preguntar y reinicia:

  ```powershell
  Remove-Item "$env:LOCALAPPDATA\bluetardigrade\tools\config\console-users.json"
  New-Item -ItemType File "$env:LOCALAPPDATA\bluetardigrade\tools\config\no-console-accounts"
  sf-stop; sf-start
  ```

- [ ] La consola vuelve a abrir sin pedir contraseña y la cabecera dice «local · Administrador».
  `sf-status` dice «sign-in: none».

## 7b. Grupos de equipos

- [ ] **[normal]** `sf-stop` y `sf-start` (el lanzador pasa ahora `-host-groups`).
  `sf-engine doctor` dice «Grupos de equipos: Sin grupos de equipos…».
- [ ] Entra como administrador. En Ajustes → Grupos, «Nuevo grupo»: etiqueta
  `Este equipo` y como patrón el nombre de tu equipo (o el principio seguido de `*`).
  Al guardar dice «Grupos guardados.» y «1 equipo».
- [ ] En Equipos aparece el selector «Grupo». Al elegir el grupo solo queda tu
  equipo, que lleva la etiqueta del grupo. «Sin grupo» muestra el resto.
- [ ] Un patrón mal escrito, por ejemplo `pc-[`, no se guarda y dice
  «patrón mal formado».
- [ ] Si tienes el conector de Active Directory: un grupo con la OU de tu equipo,
  por ejemplo `OU=Equipos,DC=empresa,DC=local`, incluye tu equipo.
- [ ] Con una cuenta de analista, Ajustes → Grupos muestra los grupos pero dice
  «Solo un administrador cambia los grupos.».
- [ ] **[normal]** `sf-engine doctor` dice «Grupos de equipos: 1 grupo de equipos».
- [ ] Si tienes AD: en Ajustes → Active Directory, «Probar conexión» y «Guardar»
  responden. Antes la consola los rechazaba con «read_only».

## 7c. Permisos por grupo

Necesitas cuentas en la consola (sección 7) y un grupo con tu equipo (7b).

- [ ] Como administrador, en Ajustes → Cuentas crea una cuenta de analista y
  marca en «Grupos (opcional)» un grupo que **no** tenga tu equipo. La columna
  «Equipos» de esa cuenta muestra el grupo.
- [ ] Entra con esa cuenta en otra ventana privada. La ficha de sesión (tu
  nombre, arriba) dice «Ves solo los equipos del grupo …». Alertas, Equipos y
  el panel no muestran tu equipo, y el analista IA dice que no está disponible.
- [ ] Con el administrador, «Cambiar» en esa cuenta y marca el grupo de tu
  equipo. La ventana de la cuenta vuelve al inicio de sesión. Al entrar de
  nuevo ya ve tu equipo y sus alertas.
- [ ] **[normal]** `sf-console -SetGroups <cuenta> -Groups none` quita el
  límite. `sf-engine doctor` lo cuenta en «Cuentas de la consola» mientras
  tenga grupos, y avisa si nombra un grupo que el motor no tiene.

## 8. Reputación por hash (solo si tienes clave de VirusTotal)

- [ ] Con `SF_VT_API_KEY` configurada, abre una alerta de un proceso del sensor ETW.
  En «Reputación» aparece una fila «SHA-256» con el hash y su botón «Consultar».

## 10. Sensor como servicio de Windows (sin ventana de administrador)

Desde una PowerShell **normal**. Windows pedirá permiso (UAC) una sola vez. Si el sensor está
abierto en la ventana de administrador, ciérralo antes con Ctrl+C.

- [ ] **[normal]** `sf-etw -Install`. Acepta el UAC. Debe decir «service bluetardigrade-sensor running».
- [ ] **[normal]** `sf-etw`. Debe mostrar el servicio en «Running» y la línea «engine sees … online,
  … mode service».
- [ ] En Equipos, la ficha de tu equipo dice «Modo: Servicio de Windows (arranca con el equipo)».
- [ ] **[admin]** Lanza el sensor a mano como antes: debe negarse con «the sensor already runs as a
  Windows service».
- [ ] Reinicia Windows **sin abrir ninguna ventana de administrador**. Tras iniciar sesión, ejecuta
  `sf-console` (normal): en 1–2 minutos tu equipo vuelve a «en línea».
- [ ] **[normal]** `sf-etw -Stop`. A los 3–4 minutos salta «Sensor sin señal» (es lo esperado:
  alguien paró el sensor). Después, `sf-etw -Start` y vuelve a «en línea».
- [ ] **[normal]** `sf-etw -Uninstall`. Desaparece de `services.msc`. Para volver a tenerlo:
  `sf-etw -Install`.

## 11. Alta de equipos con token (con la sección 10)

Se hace en este portátil: su propio sensor se da de alta como si fuera un equipo nuevo. El
token y la aprobación son los mismos para un segundo equipo.

- [ ] **[normal]** Activa el modo red. Crea el certificado de ingesta (comando en
  FLOTA-REMOTA.md, «Certificado TLS del servidor», con la IP del portátil) y reinicia:
  `sf-console -Stop; sf-console`.
- [ ] En la consola, Equipos → **Añadir equipos** → «Con token de alta»:
  - la pestaña ya no dice que el alta está apagada;
  - crea un token con «Para qué es: prueba», servidor `127.0.0.1` y un equipo;
  - el token sale una sola vez, con sus comandos.
- [ ] **[normal]** Deja el sensor como servicio con ese token. Si el sensor manual sigue abierto,
  ciérralo antes con Ctrl+C. Acepta el UAC.

  ```powershell
  sf-etw -Install -EnrollToken <token>
  ```

  Debe terminar con «auth: enrolling».
- [ ] En Equipos aparece **«Pendientes de aprobación»** con tu equipo: IP 127.0.0.1, token
  «prueba» y «último intento hace …».
- [ ] **Aprobar**. En 1–2 minutos tu equipo está «en línea». En su ficha sale «Alta por token:
  aprobado» y, en «Identidad de ingesta», `enr-<tu-equipo>-…`. Lo que guardó mientras esperaba
  llega: sus eventos aparecen en la línea de tiempo con su hora original («Desbordados a disco»
  es un acumulado desde que arrancó el sensor: no vuelve a 0).
- [ ] Equipos → Añadir equipos: en «Tokens en uso» ya no está el de prueba (estaba agotado).
- [ ] **Revocar**: en la ficha, «Revocar identidad» → «Revocar». El sensor deja de entregar
  (`sf-etw` lo muestra) y a los 3–4 minutos salta «Sensor sin señal».
- [ ] Vuelve a darlo de alta: crea un token nuevo y ejecuta otra vez `sf-etw -Install -EnrollToken
  <nuevo>`. Aparece pendiente, apruébalo y vuelve a «en línea».
- [ ] **Segundo equipo (sección 4):** el mismo token sirve con la IP del portátil y TLS. La consola
  da los comandos: copiar `security-sensor.exe` e `ingest-cert.pem`, y arrancar con
  `--enroll-token`. Sin TLS, el motor rechaza el alta desde la red.

## 9. Al terminar

- [ ] Si algo falla, copia lo que muestre la ventana del sensor o la consola y pégamelo.
- [ ] Subir a GitHub (WSL):
  `cd /mnt/c/Users/rby/Desktop/Proyectos/Testing/bluetardigrade && git push origin feat/soc-dashboard-readme`.
  Después, PR con «Create a merge commit».
- [ ] Revocar el token de GitHub que se pegó en el chat al principio.
