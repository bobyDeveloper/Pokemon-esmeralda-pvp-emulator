# Emerald PvP · 1.0.0-rc.2

Emulador GBA web con JavaScript vanilla, Dingbat WASM oficial y una consola morada responsive: Advance SP en vertical y Advance clásica en horizontal. Usa un único Canvas de 240 × 160, guardados locales y cable Link original sobre WebRTC, con salas de dos personas en Netlify Server.

**RC2:** el usuario completó un combate PC ↔ iPhone en RC1, con ralentización extrema. Se reprodujo el límite del lockstep con latencia y se mejoraron inmersión y Admin Test. El objetivo de ~60 FPS durante SIO remoto sigue pendiente con el WASM actual; no se declara una versión final. [Mediciones, causas y límites de RC2](docs/PERFORMANCE-RC2.md). No se distribuyen juegos ni BIOS propietarios.

| Vertical · 390 × 844 | Horizontal · 844 × 390 |
| --- | --- |
| ![Advance SP, sin ROM cargada](docs/screenshots/portrait.png) | ![Advance clásica, sin ROM cargada](docs/screenshots/landscape.png) |

Capturas del build actual, sin ROM ni credenciales. Las referencias originales permanecen en `references/portrait.jpg` y `references/landscape.jpg`, ignoradas y fuera del sitio.

## Entorno y desarrollo

Requiere Node.js 24 y npm existentes. No se necesitan compiladores, herramientas globales ni frameworks. En PowerShell puede usarse `npm.cmd` / `npx.cmd` si la política de scripts bloquea los comandos sin extensión.

```sh
npm ci
npx netlify dev --offline --no-open
```

Abrir **http://localhost:8888**: frontend y API juntos. `npm run dev:online` inicia Netlify Dev normalmente; `npm run dev` sirve solo fuentes en **5173**, sin API. Netlify Dev arranca ese mismo servidor: comprobar puertos y evitar ejecutarlo dos veces. No abrir el HTML como `file://`.

```sh
npm run build
npm run preview
```

El preview estático sirve `dist/` en **4173**, sin API. Para probar **el build y el servidor juntos**, detener los servidores propios anteriores y ejecutar:

```sh
npx netlify dev --offline --no-open --command "npm run preview" --target-port 4173 --port 8888
```

SHA-256 y otras APIs requieren HTTPS o localhost; HTTP por IP de LAN en un teléfono no equivale a localhost. Netlify proporciona HTTPS.

## Jugar y guardar

1. **Cargar ROM** abre una ROM local `.gba` válida de hasta 32 MiB. El núcleo se descarga solo al cargarla. El audio requiere un gesto del usuario.
2. **···** permite pausar, reanudar, reiniciar, importar y exportar batería `.sav`, silenciar y abrir salas. Reiniciar conserva la batería; importar un save reinicia para aplicarlo. Exportar copias de seguridad antes de reemplazar una partida.
3. Guardar dentro del juego. IndexedDB persiste la batería cuando cambia, aproximadamente cada dos segundos, y al pausar, cambiar de ROM u ocultar la página. La identidad es el SHA-256 de la ROM; renombrarla no cambia su partida.
4. **Recordar acceso a esta ROM local** exige autorización explícita. **Continuar** revalida el SHA-256 y solicita permiso o selección del mismo archivo cuando sea necesario. Solo se guarda identidad y, si el navegador lo permite, una referencia de lectura; nunca bytes de ROM. Desmarcar olvida el acceso y conserva los saves.
5. **⏩** alterna 1x/2x acelerando el scheduler real, con trabajo acotado. A 2x se silencia el audio. Reservar Link fuerza 1x y bloquea fast-forward, cambio de ROM, reset e importación.
6. **Pantalla completa** usa el máximo escalado uniforme dentro del viewport, sin los topes de tamaño del modo normal. Conserva todos los controles, proporciones y salida visible. Usa Fullscreen API si se concede; iPhone utiliza CSS con `100dvh` y safe areas. El mismo botón o Escape permiten salir. Desde **Compartir → Añadir a pantalla de inicio** puede abrirse en modo standalone e inmersivo; no hay garantía de ocultar barras de Safari ni de funcionamiento offline.

Los saves admiten 512 B, 8/32/64/128 KiB y un RTC opcional de 16 B, sujetos al chip de la partida vigente. Se comprueban integridad y transacción de escritura. Un registro corrupto se conserva, bloquea el autoguardado y requiere importar explícitamente una copia válida. Sin IndexedDB se informa la limitación y sigue disponible la exportación. No hay save states ni rewind.

Al elegir reemplazar una partida local desde Admin Test, se exige confirmación y un respaldo verificado en IndexedDB antes de importar. **··· → Exportar respaldo anterior .sav** permite recuperarlo incluso tras logout/recarga. La DB v3 conserva los stores anteriores y añade `save-backups`; no borra respaldos automáticamente.

ROMs seleccionadas y progreso permanecen locales; no se suben al backend. Admin Test, opcional, descarga archivos autorizados desde un almacén privado. No sincroniza el progreso. Navegación privada, cuotas, borrado de datos o cierre forzado pueden perder almacenamiento o impedir la última escritura.

### Controles

| GBA | Teclado |
| --- | --- |
| Cruceta | Flechas o WASD |
| A / B | X / Z o K / J |
| L / R | Q / E |
| Start | Intro |
| Select | Mayúsculas o Retroceso |

Multitouch, cruceta deslizante, teclado y Gamepad estándar se agregan por fuente. Tab/Espacio permiten activar controles. Cancelar un puntero, perder captura/foco, ocultar la página, abrir diálogos o girar libera entradas sin soltar otra fuente activa.

Perder foco/visibilidad pausa CPU y audio. En individual se reanuda desde **···**; con Link se reanuda al regresar únicamente una pausa automática. Una pausa manual requiere reanudación explícita y detiene también al rival. Girar conserva Canvas, núcleo y memoria sin reiniciar.

## Salas y Link

En ambos dispositivos, cargar **exactamente la misma ROM (SHA-256)**; los saves pueden ser distintos. Abrir **··· → Salas**: el host crea y comparte el código de diez símbolos; el invitado se une. Se rechaza un tercer jugador. Pulsar **Conectar cable Link** en ambos antes de iniciar la conexión dentro del Club Cable del juego. Estar en una sala no significa tener el cable conectado.

El WebSocket permanece abierto para membresía y señales SDP/ICE. Un único DataChannel `link`, fiable, ordenado y binario, transporta el protocolo SIO original. No intercambia ROMs, BIOS, saves ni estados. El attach conserva la partida, usa lockstep sin rollback y mantiene CRC estricto; las incompatibilidades SHA/CRC sobreviven a cierres genéricos. Solo un frame completado avanza el reloj; un stall espera al rival.

Al desconectar se drena BYE y se vuelve a individual. Abandonar/cerrar como host invalida la sala; al salir el invitado queda libre su plaza. Tras caída/reinicio se descarta la membresía; la reconexión limitada no reproduce operaciones ni restaura salas.

**Red:** STUN vacío por defecto; configuración opcional mediante el array JSON `localStorage['emerald:link:stun']`, solo URL `stun:`/`stuns:`. No se añade ningún proveedor automáticamente. Sin TURN no se garantiza conectar entre NAT/CGNAT distintos. Una suspensión móvil dura puede cerrar sockets y exigir reconectar explícitamente.

### API de salas

`GET /api/health` devuelve salud, protocolo e instancia. `/api/signal` requiere upgrade WebSocket (426 sin upgrade), valida Origin de navegador y acepta JSON con `type` y `requestId` (1–64 caracteres alfanuméricos, `_` o `-`).

| Tipo | Campos | Efecto |
| --- | --- | --- |
| `create` | — | Crea sala; rol host asignado al socket |
| `join` | `code` | Se une como guest |
| `leave` | — | Abandona |
| `close` | — | Solo host; cierra para ambos |
| `signal` | `data`: objeto JSON | Solo al compañero de la misma sala |

Respuestas: `room`, `left`, `room-closed`, `ok`; errores `{ type: 'error', requestId, code, message }`. Al conectar se recibe `welcome`. Los roles/destinatarios no se aceptan del payload.

Por instancia: 200 conexiones, 8/IP, 100 salas; códigos seguros de 50 bits; mensajes de 16 KiB, profundidad 8, señales de hasta 512 valores y cola de 64 KiB. Ráfaga de 20 mensajes/socket con recarga de 10/s; crear/unirse admite 10 intentos/IP con recarga de 0,5/s. Excesos, binarios y receptores lentos se rechazan. El apagado notifica y cierra con 1012.

## Arquitectura

| Archivos | Responsabilidad |
| --- | --- |
| `public/index.html`, `style.css` | DOM/Canvas compartido, carcasas y diálogos |
| `js/main.js` | UI, archivos y ciclo de vida |
| `js/controls.js` | Única fuente de entradas; emite `emerald:input` |
| `js/emulator.js`, `storage.js` | Dingbat/MEMFS, scheduler, audio/Link ABI; IndexedDB/SHA-256 |
| `js/multiplayer.js`, `link.js` | Salas/señalización; negociación RTC y transporte binario |
| `js/immersive.js`, `admin.js` | Fullscreen/fallback; acceso privado y descargas |
| `js/diagnostics.js` | Agregados anónimos opcionales; apagados salvo `?diagnostics=1` |
| `netlify/server/{index,rooms,admin,password}.mjs` | Handler oficial, salas efímeras, autorización y scrypt |
| `scripts/`, `tests/` | Servidor estático, build/generador de credenciales y QA local |

Las rutas `js/` de la tabla son relativas a `public/`. No hay backend de emulación ni base de datos de partidas. Blobs conserva solo archivos privados autorizados y registros administrativos de sesión.

## Admin Test y Blobs

**Desactivado por defecto; el acceso público normal no exige credenciales.** El candado en **···** abre el formulario; el backend autoriza cada lectura. No existe uploader público.

Generar credenciales en una terminal interactiva, con contraseña nueva (mínimo 16 bytes); no se muestra ni se escribe a un archivo:

```sh
npm run admin:password
```

El comando imprime únicamente el hash scrypt y un secreto aleatorio para copiarlos a Netlify. No pegar esos valores en Git, README, logs de QA, frontend ni `netlify.toml`.

En el proyecto Netlify correcto configurar manualmente estas cuatro variables, **scope Functions, contexto Deploy Previews**:

| Variable | Valor |
| --- | --- |
| `EMERALD_ADMIN_ENABLED` | `true` |
| `EMERALD_ADMIN_PASSWORD_HASH` | Hash generado |
| `EMERALD_SESSION_SECRET` | Secreto generado |
| `EMERALD_PRIVATE_STORE` | `emerald-private-preview` |

En **Production**, dejar `EMERALD_ADMIN_ENABLED` ausente o `false`; no heredar el `true` de preview. Solo una habilitación explícita futura usaría credenciales separadas y `emerald-private-production`. Cambiar variables exige redesplegar: Server recibe valores con [scope Functions fijados por deploy](https://docs.netlify.com/build/server/configuration/#environment-variables).

El servidor selecciona el store por [`context.deploy.context`](https://docs.netlify.com/build/server/api/#deploy), y falla cerrado ante contexto desconocido o configuración cruzada. Dev usa los indicadores locales oficiales `NETLIFY_DEV`/`NETLIFY_LOCAL` y siempre preview; su `deploy.context` puede estar vacío. **Netlify Dev usa almacenamiento local aislado, no los objetos remotos.** Los stores de [`getStore` son compartidos por el sitio](https://docs.netlify.com/build/data-and-storage/netlify-blobs/#deploy-specific-stores): la separación preview/producción la impone este servidor.

### Validación remota con health.txt

Estos pasos son **manuales y escriben en el sitio vinculado**; no forman parte del build ni de las pruebas locales. Con la CLI ya autenticada, comprobar primero `npx netlify status` y confirmar el proyecto. Desde PowerShell:

```powershell
New-Item -ItemType Directory -Path artifacts -Force | Out-Null
Set-Content -LiteralPath artifacts/health.txt -Value 'Diagnostico privado correcto' -Encoding utf8
npx.cmd netlify blobs:set emerald-private-preview admin/health --input artifacts/health.txt
npx.cmd netlify blobs:get emerald-private-preview admin/health --output artifacts/health-received.txt
Get-Content -LiteralPath artifacts/health-received.txt
```

1. Abrir el **Deploy Preview por HTTPS**. Sin sesión, `/api/admin/health` debe devolver 401; con Admin desactivado devuelve 404.
2. Autenticarse desde el candado y pulsar **Verificar diagnóstico**: debe aparecer el texto. Revisar cookie `__Host-` con Secure/HttpOnly/SameSite=Strict, respuestas `private, no-store`, ausencia de URLs directas y rechazo de Origin/CSRF ajenos.
3. Cerrar sesión: la cookie anterior ya no debe autorizar nuevas lecturas. En producción, `/api/admin/health` siempre es 404; Admin desactivado tampoco expone los demás endpoints.
4. Eliminar únicamente el objeto de prueba y confirmar que deja de estar disponible:

```sh
npx netlify blobs:delete emerald-private-preview admin/health
```

Solo después, si se dispone de derechos para el uso remoto, las claves de archivos autorizados son `admin/rom` y `admin/save`. La CLI admite el mismo `blobs:set STORE KEY --input RUTA` y `blobs:delete STORE KEY`. No subir ni distribuir ROMs comerciales como parte del RC. `game_test/` sigue ignorado y nunca se lee durante el build.

**Cargar prueba** reutiliza el loader normal y explica si falta la ROM o la plantilla .sav; autenticarse no sube archivos. Si hay progreso local válido, se elige explícitamente **Continuar partida local** o **Usar plantilla privada…** con confirmación y respaldo local verificado. Un registro corrupto requiere recuperación explícita. La plantilla remota es de solo lectura; logout revoca nuevas lecturas y conserva la emulación/progreso ya cargados.

### Seguridad y límites

- Contraseñas: scrypt N=65536, r=8, p=1, sal de 16 B y clave de 32 B; comparaciones constantes. Máximo dos hashes concurrentes; login JSON acotado a 2 KiB/3 s, cuotas de cinco intentos/IP con recuperación de uno/minuto.
- Sesiones de 15 min, sid aleatorio de 32 B firmado con HMAC y ligado a origen/store/credencial. Cookie HttpOnly, SameSite Strict y Secure/`__Host-` en HTTPS; HTTP únicamente loopback local. Cada petición lee su registro en Blobs con consistencia fuerte; no hay caché de autorización. Logout elimina el registro antes de confirmar.
- Origin/Fetch Metadata y cabecera de login; CSRF para logout/binarios. CSRF solo en memoria; `sessionStorage` guarda únicamente un booleano de restauración, nunca contraseña ni token. Cookies falsificadas se rechazan antes de consultar Blobs.
- Rutas fijas: `/api/admin/{login,session,logout,rom,save,health}`. No se aceptan store, key ni query arbitrarios. Sin CORS público, URLs firmadas, logs de credenciales ni caché pública.
- Lecturas autenticadas por stream: ROM hasta 32 MiB, save hasta 131088 B, diagnóstico hasta 1 KiB; 15 s sin datos/120 s totales. El frontend también cuenta bytes y termina/valida antes de cargar; nunca inicia descargas parciales.
- Rate limiting por instancia/IP, no distribuido; se reinicia al reemplazar el servidor. Rotar secreto o hash y redesplegar revoca globalmente. Los registros caducados se eliminan al consultarlos; los huérfanos se limpian manualmente en Blobs, dentro de `admin/sessions/`.

## Pruebas y métricas del RC

Con Netlify Dev sirviendo preview en 4173/8888 mediante el comando anterior, ejecutar consecutivamente:

```sh
npm run check
npm test
npm run build
npm run test:online
npm run test:link
npm run test:experience
npm run test:admin
```

| Comando | Resultado local |
| --- | --- |
| `check` | Sintaxis correcta |
| `test` | 42/42; hashes oficiales, seguridad, salas, negociación y dos builds idénticos |
| `build` | 19 archivos permitidos en dist |
| `test:online` | 8/8; WebSockets reales, aislamiento, cuotas y desconexión |
| `test:link` | 8/8; cuatro diagnósticos MIT, 16 intercambios por ROM, IRQ/EWRAM, stalls, SHA/CRC y retorno individual |
| `test:experience` | 9/9; 1x/2x, controles, foco/rotación, fullscreen, IndexedDB y build minificado |
| `test:admin` | 5/5; SDK Blobs real local, texto/binarios, reinicios, revocación y navegador |

QA usa el Chrome instalado (`CHROME_PATH` opcional), perfiles aislados y evidencia en `artifacts/`. No instala navegador/framework. El Gamepad de QA es inyectado. Admin usa `@netlify/dev` ya transitivo de la CLI y un sandbox loopback propio con secretos efímeros y archivos legales generados; las unidades de seguridad sí usan mocks. Ninguna suite usa stores personales/cloud ni saves del usuario.

Build: **1.220.719 → 1.170.687 B**, gzip estimado **396.698 B**, Brotli estimado **311.920 B**, 19 assets permitidos. esbuild transforma solo JS/CSS propios, sin bundle ni sourcemaps; conserva rutas, núcleo y licencias. No incluye tests, referencias, archivos privados ni secretos. Núcleo diferido, HTTP con revalidación, CSP/MIME conservados. Los nuevos assets son diagnóstico, manifest e iconos; no se presenta el aumento de bytes como mejora de rendimiento.

Medición histórica RC1: cinco cargas locales dieron documento 54,7–219,3 ms (mediana 163,5) y arranque a frame 35,6–522,3 ms (mediana 37,9). Otra comparación previa empeoró de 163 a 233 ms pese a reducir bytes. No son mediciones móviles/CDN ni prueba de que minificar acelere la carga. RC2 separa compilación fría, ejecución caliente y espera Link; véase el informe.

Última auditoría npm, RC1: 0 vulnerabilidades de producción y 15 avisos de desarrollo (13 moderados, 2 bajos) en dependencias de la CLI. RC2 no añade dependencias ni aplica `audit fix --force`, que proponía degradar la CLI requerida por Server.

## Licencias y procedencia

[Dingbat](https://github.com/mattrbeck/dingbat), Matthew Beck, MIT, fijado en `91709f81223ee6a8be61e251466a7d748141d458`. `public/core/em.js` y `em.wasm` oficiales permanecen intactos; hashes/procedencia y avisos en [core/README](public/core/README.md), [LICENSE](public/core/LICENSE) y [THIRD_PARTY_NOTICES](public/core/THIRD_PARTY_NOTICES.md). El hash de JS se verifica con LF canónico para tolerar CRLF de Git.

Los cuatro [diagnósticos Link originales](tests/fixtures/link/README.md) conservan hashes y [licencia MIT](tests/fixtures/link/LICENSE). El harness carga esos programas sin cabecera en MEMFS aislado; la validación de producción no se debilita. No se incluyen ROMs comerciales ni BIOS. Proyecto independiente, sin afiliación con Nintendo, Game Freak o The Pokémon Company.

## Validar RC2

`netlify.toml`: Node 24, build `npm run build`, publicación `dist/`, Server `/api/*`, escala máxima 1. No hay rewrite SPA. Las salas siguen siendo efímeras: reinicios, despliegues o reemplazos pueden perder membresías incluso con ese máximo.

Con Netlify Dev y preview locales activos, `npm run bench:link` prueba RTT añadidos de 0/10/30/80 ms. Guarda evidencia en `artifacts/`, sin usar archivos personales ni servicios remotos. [Comandos y definiciones de las métricas](docs/PERFORMANCE-RC2.md#reproducir).

En un mismo build RC2, abrir `?diagnostics=1` en ambos dispositivos y pulsar **Reiniciar medidas** al iniciar cada tramo. **Copiar métricas** exporta solo agregados sin ROM/save/nombres/credenciales. No confundir FPS de RAF con GBA. Los sondeos RTT son opcionales y se negocian fuera del protocolo del núcleo.

Para validar un Deploy Preview manual: revisar el diff en `feat/online-pvp`, ejecutar las siete verificaciones, mantener Admin desactivado en producción y aplicar el procedimiento privado de `health.txt` de arriba. No se modificaron secretos ni se ejecutaron subidas, despliegues, commits o pushes.

Pendientes: perfilado del iPhone original, Android físicos, audio, safe areas/Home Screen, suspensión, Gamepad físico, NAT distintos y repetir el combate completo en RC2. El combate de RC1 fue confirmado por el usuario; los diagnósticos de esta sesión no equivalen a esa prueba. El techo Link con latencia requiere una decisión de núcleo separada; no se modificó ni recompiló Dingbat.
