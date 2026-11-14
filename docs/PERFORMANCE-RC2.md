# RC2: rendimiento, inmersión y Admin Test

Estado: `1.0.0-rc.2`. Solo pruebas locales con Chrome 157/Windows y Node 24.22.3, WASM oficial fijado. El usuario confirmó un combate completo PC ↔ iPhone en RC1, con ralentización; esta sesión no ejecutó Pokémon ni leyó ROMs/saves personales.

## Causa del límite Link

Se reprodujo la caída con dos procesos Chrome independientes, RTCDataChannel nativo y el protocolo original. Tras terminar las 16 transferencias, el núcleo sigue lento aunque ya no haya TRANSFERs: `lead_wait=true`, `reply_wait=false`, sin colas crecientes y con menos del 1% del intervalo empleado en llamadas síncronas medidas a RTT altos.

En [netcore.nim de la revisión fijada](https://github.com/mattrbeck/dingbat/blob/91709f81223ee6a8be61e251466a7d748141d458/src/dingbat/gba/netcore.nim), `effective_lead` baja a **16384 ciclos** cuando cualquiera de los juegos permanece en Multi/Normal SIO. Son ~0,98 ms GBA. El margen de tres frames (842688 ciclos) solo aplica fuera de esos modos. Se emite CLOCK cada 4096 ciclos y también al bloquear/completar frame. La ABI `_netlink_tick` avanza hasta completar frame o encontrar una espera; JS ya bombeaba inmediatamente tras feed.

El resultado depende de cuántas ventanas puedan confirmar ambos jugadores por RTT. Una aproximación al techo con SIO activo es `FPS ≈ 2 × 16384 / (280896 × RTT_segundos)`, con pequeñas diferencias por slices/jitter. Explica por qué un RTT de aplicación de unos 60 ms puede dar ~2 FPS, incluso caminando si el juego mantiene SIO activo. **No se midió el RTT de la partida original PC/iPhone**: el mecanismo se reprodujo, pero falta su traza real para atribuir toda la ralentización del dispositivo.

No hay setter de `lead_active` en la API JS oficial: `_netlink_attach`, `_netlink_tick`, `_netlink_feed`, `_netlink_drain`, `_netlink_exit`, `_netlink_set_speculative`, `_netlink_stalled`, `_netlink_peer_done`, `_netlink_crc_mismatch`, `_netlink_debug`, `_netlink_error_msg` y `_netlink_init`. Se sigue usando attach, nunca init para conectar.

## Mediciones antes/después

RTT objetivo añadido por FIFO, mitad en cada dirección, sobre un DataChannel real. El RTT observado incluye timers, SCTP, despacho del navegador y red local; no es una medición de red física pura. Cinco segundos por ventana estable; ambos jugadores en primer plano en procesos independientes. No se confunden callbacks RAF con frames GBA.

| RTT añadido | RTT observado después, host | FPS GBA antes | FPS GBA después | Retornos 2/s después | Intervalo en espera después |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 ms | 0,40 ms | 59,75 | 59,77 | 1010,0 | 20,06% |
| 10 ms | 11,74 ms | 10,19 | 10,19 | 871,1 | 99,86% |
| 30 ms | 30,94 ms | 3,80 | 3,79 | 487,6 | 99,97% |
| 80 ms | 82,22 ms | 1,40 | 1,40 | 342,0 | 99,97% |

Tabla: `linktest` después de completar sus 16 intercambios, todavía en modo Multi. Las variaciones locales de reintentos/espera no son una mejora de velocidad. Un retorno 2 es un intento que sigue esperando, no necesariamente un nuevo stall del núcleo; `core.stalls` y `stallEpisodes` son contadores distintos. `stalledMs` mide el intervalo entre respuestas de espera y un estado distinto, incluidos los breves reintentos.

Sin SIO activo, la ROM diagnóstica propia mantiene aproximadamente **59,7 FPS** con todos esos RTT. En la fase intensa de los 16 intercambios se midieron antes/después aproximadamente 59,20/59,47; 10,86/10,83; 4,04/4,03; 1,51/1,51 FPS. El host tardó unos 0,57 / 3,1 / 8,4 / 22,5 s en completarlos, según latencia. El invitado completó 59,77 / 10,19 / 3,79 / 1,40 FPS en las ventanas estables: no hay una diferencia relevante de velocidad entre roles. IRQ, registros, CRC, BYE, vuelta individual y saves independientes también se verifican.

En SIO lento la cola JS máxima fue 45 B y el bufferedAmount máximo 145–161 B, contando el retardo artificial del harness. CLOCK a 80 ms: ~96,5/s del host y 98,1/s del invitado; TRANSFER=0 durante la ventana posterior, sin crecimiento de colas. CPU síncrona a 30 ms: host 0,57%, invitado 0,64%; a 80 ms: 0,25%/0,28%. A RTT local ambos lados completan ~59,7 FPS. No hay evidencia de saturación ni de un cuello de CPU en ese recorrido.

El primer intervalo individual, incluyendo arranque/calentamiento del WASM, dio 55,29/56,09 FPS antes/después y un input-to-frame máximo de 185/300 ms. A 2x dio 119,66/119,73 FPS y audio silenciado. No se ocultan esos resultados fríos ni se atribuye su diferencia a una optimización. El perfil caliente separado, tras dos segundos de ejecución, dio **59,81 FPS a 1x y 119,61 a 2x**; input-to-frame medio/máximo **10,10/15,50 ms** a 1x y **5,32/9,00 ms** a 2x. CPU síncrona 6,20%/11,24%; Canvas 28,4 ms y audio 26,4 ms acumulados en la ventana 1x de unos seis segundos. Se necesita perfilado físico para el lag individual reportado; no se ha atribuido una traza específica a GC/GPU.

Una primera ejecución usando dos pestañas del mismo Chrome quedó invalidada por throttling RAF de la pestaña oculta (~1–4 FPS). Se corrigió el banco de pruebas, no se presentó ese artefacto como mejora del emulador.

## Cambios y límites deliberados

- Diagnóstico opt-in y benchmarks reproducibles. El scheduler mantiene tiempo real, deuda máxima de cuatro frames y bombeo inmediato al recibir; solo el resultado 1 consume deuda/publica vídeo/audio. No se retuvieron cambios experimentales del algoritmo ni se afirma mejora del límite Link.
- Se conservan los bytes y el framing original, copias necesarias antes de reutilizar heap, límites/backpressure, CRC estricto, SHA-256, saves separados y cierre BYE. No se activa speculative/rollback ni se fabrican CLOCKs o frames.
- RTT via sondeos de texto identificados y limitados en el mismo canal, separados del flujo del núcleo. Se negocia soporte mediante mensajes WebSocket opcionales antes de enviarlos; un cliente antiguo que no los reconoce sigue recibiendo solo binarios. No se añade otro DataChannel ni servidor.
- No se reduce la frecuencia CLOCK ni se descartan paquetes: eso no elimina el límite de avance y puede perjudicar la sincronización.

Para superar el techo SIO haría falta una tarea de núcleo: exponer/pensar una política de margen activo y demostrar convergencia/precisión, o validar rigurosamente el mecanismo de rollback del propio Dingbat. Ampliar simplemente el margen permite que el receptor pase el instante de muestreo; puede romper el Club Cable. Recompilar afectaría ABI, hashes, procedencia y aceptación con juegos reales. Alternativa inmediata: reducir el RTT de aplicación/red; no garantiza 60 FPS. Ninguna de estas modificaciones del núcleo se realizó.

## Diagnóstico en dispositivos reales

Abrir el mismo build con `?diagnostics=1`. Está apagado por defecto; no instala timers, observadores ni HUD en visitas normales. El monitor muestra GBA FPS, vídeo, tiempo síncrono medido, espera, RTT y cola. **Reiniciar medidas** al comenzar el tramo a estudiar; **Copiar métricas** copia solo agregados anónimos. También está disponible `emeraldDiagnostics.snapshot()` / `.reset()`.

Se mide `_netlink_tick/feed/drain`, estados 0–4, CLOCK/TRANSFER/REPLY por dirección, chunks/bytes, colas, bufferedAmount, RAF/gaps, deuda y despertares sin deuda, Canvas, audio, notificaciones y primer input pendiente hasta frame completado. No se retienen bytes de protocolo, ROM, save, identidad/nombre de archivo ni credenciales. La métrica CPU es tiempo síncrono por `performance.now()`, no uso total de CPU/GPU del sistema. Los promedios incluyen el intervalo seleccionado; reiniciarlos después de una pausa.

| Observación | Cómo distinguirla |
| --- | --- |
| CPU lenta | `tickMs/soloMs`, máximos por llamada y porcentaje del intervalo altos |
| Lockstep | `states[2]`, espera y `core.leadWait/replyWait`; poca CPU y colas pequeñas |
| Scheduler | `rafFps`, `rafGapMaxMs`, `debtCapHits`, `feedWithoutDebt`; contrastar con GBA FPS |
| Trabajo de mensajes | CLOCK/TRANSFER/chunks por segundo y coste feed/drain; volumen por sí solo no prueba saturación |
| Transporte saturado | `queueMaxBytes/Packets`, `bufferedMaxBytes` y RTT crecientes |
| Navegador móvil | RAF/gaps/foco, suspensión y RTT de aplicación; comparar con CPU y una red conocida |

Para PC ↔ iPhone: mantener ambos visibles, 1x, sin ahorro de energía si se quiere una referencia de hardware; medir caminar, diálogo, Club Cable y combate por separado en ambos roles. Copiar agregados de ambos. No usar el resultado headless como promesa de rendimiento iOS.

## Reproducir

Terminales locales independientes, comprobando puertos libres:

```sh
npx netlify dev --offline --no-open
npm run preview
```

Construir antes del preview. Ejecutar suites online consecutivamente:

```sh
npm run check
npm test
npm run build
npm run test:online
npm run test:link
npm run test:experience
npm run test:admin
npm run bench:link
```

Benchmark PowerShell con nombres de evidencia distintos:

```powershell
$env:BENCH_LABEL = 'mi-medicion'
npm.cmd run bench:link
# Perfil caliente aparte; no sobrescribe la evidencia fría.
$env:BENCH_LABEL = 'solo-caliente'
$env:BENCH_WARM = '1'
$env:BENCH_SOLO_ONLY = '1'
npm.cmd run bench:link
Remove-Item Env:BENCH_WARM, Env:BENCH_SOLO_ONLY, Env:BENCH_LABEL
```

`BENCH_RTTS` permite una lista como `0,10,30,80`; `BENCH_DURATION_MS` admite 2000–15000. Si el label ya existe el comando reemplaza únicamente ese informe de QA dentro de artifacts; elegir otro para conservarlo. Evidencia local ignorada: `performance-before.json`, `performance-after.json`, `rc2-fullscreen.json`, `rc-experience-results.json`, `admin-browser-results.json`. Las cuatro ROMs originales MIT y sus hashes permanecen intactos; no se prueban ROMs comerciales automáticamente.

## Inmersión y Home Screen

Se eliminan solo en inmersivo los topes 470/1260 px, padding de stage y decoración exterior. La consola usa `min(ancho útil, alto útil × proporción original)`. Canvas único de 240×160 y proporción 3:2; controles y salida visibles. Diseño normal conservado.

| Viewport | Carcasa antes | Carcasa después |
| --- | --- | --- |
| 390×844 | 353×764 | 390×844 |
| 844×390 | 719×332 | 844×390 |
| 1920×1080 | 1260×582 | 1920×886 |
| 1080×1920 | 470×1017 | 888×1920 |

Las bandas restantes en relaciones diferentes son necesarias para mantener la geometría completa. La prueba exige máximo escalado uniforme, controles sin recorte, cero scroll y salida en cinco tamaños/rotaciones. Un ajuste experimental basado en píxeles visualViewport retuvo alturas antiguas al rotar; se retiró y se conserva `100dvh` con safe areas, sin temporizadores de escalado. Fullscreen API nativa se verificó en Chrome; iPhone usa fallback CSS.

Manifest/metadatos mínimos y el icono derivado de la marca existente permiten iniciar en modo standalone desde Home Screen. [Apple documenta esos metadatos](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html). No hay service worker ni garantía offline; Safari puede conservar barras o restricciones del sistema. Instalación real/notch/indicador de inicio pendientes en hardware.

En esta copia solo estaban disponibles `references/portrait.jpg` y `landscape.jpg`; no aparecieron `immersive-portrait.jpg`/`immersive-landscape.jpg`. El escalado se verificó contra la carcasa aprobada y con capturas de QA, no se afirma haber contrastado esas dos imágenes ausentes.

## Admin Test y guardados

El estado remoto no se consultó ni modificó. Se reprodujo localmente el caso de sesión válida sin ROM/save: antes solo había un mensaje genérico y no se cargaba nada. Ahora se identifica el recurso ausente y se distingue HTTP 401/403/404/429/503, tamaño/formato e incompletitud. La contraseña **no sube archivos**. Un store desconocido/cruzado sigue desactivando el handler; no se revelan secretos ni objetos arbitrarios.

Si hay una partida local válida, el usuario elige **Continuar partida local** (sin descargar plantilla) o **Usar plantilla privada…**. Reemplazar exige confirmación y un respaldo de batería persistido, releído y verificado en IndexedDB antes de importar. Si falla el respaldo, el progreso vigente queda intacto. El respaldo es exportable desde ··· incluso tras logout y recarga con la ROM local.

IndexedDB pasa de v2 a v3 añadiendo únicamente `save-backups`; preserva `saves` y `local-access`. Los respaldos se añaden, nunca se borran automáticamente; no contienen ROMs. La UI exporta el último de esa ROM. No se sustituyen registros corruptos automáticamente. La plantilla remota sigue siendo de solo lectura; backend/auth/CSRF/Origin/cuotas/contextos no cambian.

Pruebas locales: ausencia de archivos, save inválido/incompleto, elección explícita, fallo simulado de respaldo sin sobrescritura, respaldo y plantilla byte a byte, logout, recarga y descarga .sav recuperable; además migración v2→v3 real. La causa exacta del fallo del Deploy Preview original y su configuración siguen pendientes de verificación manual.

## Pendientes

El límite Link con latencia sigue presente; no se cumplió el objetivo de ~60 FPS durante SIO remoto con este WASM. Falta repetir mediciones y combate RC2 en PC/iPhone, Android, audio físico, controles/Gamepad físico, safe areas/Home Screen, suspensión y NAT distintos. Sin TURN no se garantiza atravesar todas las redes. No hubo compilación del núcleo, cambios en producción, secretos remotos, commits ni pushes.

## Cierre de verificación

`npm run check` correcto; `npm test` **42/42**; build correcto, **19 archivos**; `test:online` **8/8**; `test:link` **8/8**; `test:experience` **9/9**; `test:admin` **5/5**. Benchmark antes/después: **8 escenarios por pasada**, todos con CRC/BYE/saves/colas comprobados, más perfil individual frío y caliente. Las suites se ejecutaron consecutivamente, no en producción. La prueba de experiencia conserva la aserción estricta que detectó y permitió corregir la rotación.

Build final: fuentes **1.220.719 B**, dist **1.170.687 B**, gzip **396.698 B**, Brotli **311.920 B** (compresión estimada). El núcleo oficial y sus avisos conservan sus hashes; dos builds idénticos, sin secretos/sourcemaps/archivos privados. Respecto a RC1, dist suma 31.135 B por las funciones solicitadas y los iconos; no se afirma que ese aumento ni la minificación mejoren FPS o carga.

Archivos del cambio (sin dependencias añadidas):

```text
AGENTS.md
README.md
docs/PERFORMANCE-RC2.md
package.json
package-lock.json
netlify.toml
public/index.html
public/style.css
public/app.webmanifest
public/icon.svg
public/icon.png
public/js/emulator.js
public/js/link.js
public/js/diagnostics.js
public/js/immersive.js
public/js/admin.js
public/js/main.js
public/js/storage.js
scripts/build.mjs
scripts/dev.mjs
tests/admin-fixture.mjs
tests/admin.integration.test.mjs
tests/build.test.mjs
tests/core.test.mjs
tests/diagnostics.test.mjs
tests/experience.browser.test.mjs
tests/link.browser.test.mjs
tests/link-harness.mjs
tests/link.test.mjs
tests/performance.browser.mjs
```

`controls.js`, `multiplayer.js`, los handlers de Netlify y los artefactos Dingbat no requirieron modificaciones. Las imágenes/informes de QA están solo en artifacts ignorado. La rama main y los archivos personales no se tocaron.
