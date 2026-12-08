# VFR-Chile · Plan de mejora

Fecha: 2026-12-08 · Base: commit 05b3167 · Registro: [PROBLEMAS.md](PROBLEMAS.md).

Este plan **propone**; no modifica código. Cada esfuerzo es una **estimación** (no medida). Donde algo no se midió se escribe «no lo comprobé».

## Comprobación de las líneas citadas

Abrí cada archivo en la línea que cita `integracion.py` el 2026-12-08. También abrí `css/styles.css:263` e `index.html:88` (H-20): coinciden. Coinciden todas salvo una:

- **P-005 (H-05), `js/app.js:353`: no coincide.** La línea 353 es el comentario «Hora de salida en formato 24 h…». El combustible a bordo se lee en `js/app.js:307-308` (campo `ac-fuel` del panel, `parseFloat` sin mínimo) y en `js/app.js:328` (formulario «Nueva aeronave»). La 328 sí coincide.
- Matiz en P-003: `js/app.js:406` es la pierna a la alternativa; la causa está en `407` (`reserve = ff * (+ac.res || 0) / 60`) y `408` (suma en `required`).

## Base común: arnés de pruebas (requisito de casi todo el plan)

El repo no tiene suite de pruebas. Se propone, antes de tocar código:

1. **`pruebas/app.test.mjs`** (node, sin dependencias): carga `index.html` + `js/app.js` en Chrome headless por CDP (igual que las capturas del generador), con red externa bloqueada, y ejecuta funciones globales (`computePlan`, `routeValid`, manejadores `#act-*`) leyendo el DOM y `localStorage`. Sale con código ≠ 0 si una aserción falla.
2. **`pruebas/worker.sondas.sh`**: sondas `curl` contra `npx wrangler dev` en 127.0.0.1 (nunca producción), comparando código HTTP y cuerpo esperado.
3. Regla: cada prueba nueva se ejecuta **antes** del arreglo y debe verse en rojo; si sale verde, la prueba está mal.

Esfuerzo (estimación): 1 día. Decide: [POR VALIDAR] el mantenedor del repo — ¿se acepta una carpeta `pruebas/` y Chrome como dependencia de desarrollo?

---

## Media

### P-003 · Reserva negativa da combustible requerido negativo (H-03)
- **Causa raíz (leída):** `js/app.js:407` `const reserve = ff * (+ac.res || 0) / 60, taxi = +ac.taxi || 0;` y `:408` suma sin tope. El campo se guarda tal cual en `js/app.js:307-308`.
- **Solución:** función única `numAc(k, v)` con límites por campo (res ≥ 0, taxi ≥ 0, fuel ≥ 0, ff > 0, tas > 0) usada en el manejador de `acFields` (307), en `#nac-save` (328) y al cargar un perfil; además `Math.max(0, …)` defensivo en `computePlan`.
- **Descartadas:** solo `min="0"` en el HTML (el teclado y el pegado lo saltan; no corrige datos ya guardados); corregir en silencio sin avisar (oculta el error del piloto).
- **Pasos:** `js/app.js` → nueva `numAc`, usarla en 307-308 y 328; marcar el campo `.bad` con texto «La reserva no puede ser negativa»; sanear `S.ac` y `S.aircraft` al cargar desde `localStorage`.
- **Prueba (rojo antes):** en `app.test.mjs`, fijar `#ac-res = -45`, ruta SCEL→SCVM; afirmar `computePlan().required > 0` y que exista el aviso. Hoy da negativo.
- **Aceptación:** con cualquier valor negativo en res/taxi/fuel el requerido nunca es negativo y se ve un mensaje.
- **Riesgos:** perfiles con negativos ya guardados en `localStorage` de usuarios existentes: migrar a 0 y avisar una vez, no borrar. Android usa el mismo código: sin riesgo nativo.
- **Dependencias:** arnés; agrupar con P-005. **Quién decide:** ¿corregir a 0 o bloquear el cálculo hasta que el piloto corrija? [POR VALIDAR]
- **Esfuerzo:** 0,5 día (estimación).

### P-002 · Leaflet desde unpkg sin SRI (H-02)
- **Causa raíz (leída):** `seguir.html:19` `<link … href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="anonymous">` y `:98` `<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin="anonymous">`, sin `integrity`.
- **Solución:** servir Leaflet desde el propio repo (la PWA ya lo necesita sin conexión) o, si se mantiene el CDN, añadir `integrity="sha384-…"` calculado del archivo descargado.
- **Descartadas:** cambiar a otro CDN sin SRI (mismo riesgo); CSP sola (no fija el contenido).
- **Pasos:** comprobar si `index.html` ya trae Leaflet local y reutilizar esa ruta en `seguir.html`; si no, calcular el hash con `openssl dgst -sha384 -binary | openssl base64 -A`.
- **Prueba (rojo antes):** `grep -E '<(script|link)[^>]+unpkg' seguir.html | grep -v integrity` debe devolver vacío; hoy devuelve 2 líneas. Y cargar `seguir.html` en headless con un `leaflet.js` alterado: debe bloquearse.
- **Aceptación:** ningún recurso externo sin SRI o local; el visor sigue mostrando el mapa.
- **Riesgos:** caché del service worker sirviendo la versión anterior; actualizar su versión.
- **Dependencias:** ninguna. **Quién decide:** ¿local o CDN con SRI? [POR VALIDAR]
- **Esfuerzo:** 1-2 h (estimación).

### P-004 · Android consulta el IFIS sin respaldo (H-04)
- **Causa raíz (leída):** `js/app.js:1981` `const IFIS_API = 'https://aipchile.dgac.gob.cl/api/', IFIS_UA = 'VFR-Chile/1.0 (Android)';` y `:2025-2031` `NP.Http.request({ method: 'POST', url: IFIS_API + path, … })`; si falla lanza error y solo queda la copia local.
- **Solución:** en el `catch` de la consulta nativa, reintentar por el Worker (`/ifis/notam|aerodrome`, que ya existe en `worker/src/index.js:466-467`).
- **Descartadas:** usar solo el Worker (añade un punto único de falla y costo); no hacer nada (la copia local envejece sin aviso de causa).
- **Pasos:** en la función que llama `NP.Http.request`, envolver y caer a `fetch(WORKER + '/ifis/' + path)` con el mismo validador `Array.isArray(d)`.
- **Prueba (rojo antes):** en headless simulando `NATIVO` con un `NP.Http` falso que devuelve 403 y un Worker local con `/ifis` respondiendo: debe obtener datos frescos (`stale:false`). Hoy queda `stale`.
- **Aceptación:** con el IFIS bloqueado y el Worker arriba, NOTAM actualizados.
- **Riesgos:** el Worker de `/ifis` cachea 5 min/6 h; compatibilidad Android sin cambio nativo. No lo comprobé contra el IFIS real (ver P-024).
- **Dependencias:** arnés, P-031 (quién opera el Worker). **Quién decide:** ¿el Worker asume tráfico IFIS de Android? [POR VALIDAR]
- **Esfuerzo:** 0,5 día (estimación).

### P-020 · Hora de salida cortada a 412 px (H-20)
- **Causa raíz (leída):** `css/styles.css:263` `.dt-row{display:grid;grid-template-columns:1fr 92px;gap:6px}`; en `index.html:88` la `.dt-row` va dentro de un `.grid2` de dos columnas junto a «Altitud crucero», y el `input type="date"` tiene un ancho mínimo intrínseco que la columna `1fr` no puede reducir (sin `min-width:0`). La línea 263 coincide.
- **Solución:** `.dt-row{grid-template-columns:minmax(0,1fr) 5.5em}` y `.dt-row input{min-width:0}`; si no basta, que el campo de salida ocupe la fila completa del `.grid2` bajo ~480 px.
- **Descartadas:** `overflow-x:hidden` en el cuerpo (esconde el corte, la hora sigue ilegible); reducir la fuente (accesibilidad).
- **Pasos:** `css/styles.css` regla `.dt-row`; media query para `.grid2` en pantallas angostas.
- **Prueba (rojo antes):** en `app.test.mjs`, viewport 412×915, vista Plan: afirmar `document.documentElement.scrollWidth <= 412` y que `#p-dep-t` quede dentro del viewport (`getBoundingClientRect().right <= 412`). Hoy 462 > 412. Además, captura y mirarla.
- **Aceptación:** sin desplazamiento horizontal a 360, 412 y 480 px; la hora completa visible.
- **Riesgos:** compatibilidad Android (WebView dibuja `type=date` distinto a Chrome): verificar en teléfono; el service worker debe invalidar el CSS en caché.
- **Dependencias:** arnés. **Quién decide:** [POR VALIDAR] ¿fecha y hora en la misma fila o apiladas en móvil?
- **Esfuerzo:** 1 h (estimación).

### P-023 · Seguimiento contra el Worker publicado no probado
- **Causa raíz:** regla del método: solo se probó en local (`scripts/docgen/integracion.py:120`).
- **Solución:** sonda de humo controlada contra producción con matrícula de prueba: crear, enviar 1 lote, leer, DELETE con el token.
- **Descartadas:** pruebas de carga contra producción (afectan límites reales).
- **Pasos:** `pruebas/worker.sondas.sh --prod` con confirmación explícita.
- **Prueba (rojo antes):** apuntar la sonda a una URL inexistente y verla fallar; luego a producción.
- **Aceptación:** 201 / 200 / 200 / 204 y la sesión queda 404.
- **Riesgos:** consume una de las 500 sesiones diarias; deja rastro si el DELETE falla.
- **Dependencias:** P-031. **Quién decide:** ¿se autoriza probar contra producción? [POR VALIDAR]
- **Esfuerzo:** 1 h (estimación).

### P-024 · Datos meteorológicos y NOTAM reales no probados
- **Causa raíz:** `scripts/docgen/integracion.py:121`; las sondas bloquearon la red externa.
- **Solución:** sesión manual con red, registrando fuente, hora y salida (captura) por cada servicio.
- **Descartadas:** confiar en las respuestas de demostración.
- **Pasos:** lista de chequeo en `pruebas/manual.md`; un caso por servicio y un caso «sin red».
- **Prueba (rojo antes):** cortar la red y verificar que aparece el aviso de datos desactualizados.
- **Aceptación:** cada servicio con evidencia (captura con fecha).
- **Riesgos:** servicios externos con límites de tasa.
- **Dependencias:** ninguna. **Quién decide:** [POR VALIDAR] quién ejecuta la verificación.
- **Esfuerzo:** 2 h (estimación).

### P-025 · Instalación PWA/Android y compilación no probadas
- **Causa raíz:** `scripts/docgen/integracion.py:122`.
- **Solución:** `npx cap sync android` + `./gradlew assembleDebug` en CI (GitHub Actions ya se usa en el repo) e instalación manual en un teléfono.
- **Descartadas:** solo compilar sin instalar (no prueba permisos ni servicio).
- **Pasos:** workflow nuevo `android-build.yml`; lista de chequeo de instalación.
- **Prueba (rojo antes):** romper a propósito `android/app/build.gradle` en una rama y ver el job en rojo.
- **Aceptación:** APK generado y abierto en un teléfono.
- **Riesgos:** los cambios sin commit en `android/` (fin de línea) pueden ensuciar el diff.
- **Dependencias:** P-029. **Quién decide:** [POR VALIDAR].
- **Esfuerzo:** 0,5-1 día (estimación).

### P-026 · GPS real, «Directo a», «Más cercanos» y SOS no probados
- **Causa raíz:** `scripts/docgen/integracion.py:123`.
- **Solución:** prueba en tierra con teléfono real (trayecto en auto) y registro de la traza en el visor.
- **Descartadas:** simular GPS solamente (no prueba permisos ni segundo plano).
- **Pasos:** casos de `PRUEBAS_EXTRA` (integracion.py:110-117).
- **Prueba (rojo antes):** negar el permiso de ubicación y verificar el mensaje de error.
- **Aceptación:** traza continua 5 min con pantalla apagada; SOS muestra posición.
- **Riesgos:** **privacidad de la ubicación**: usar sesión de prueba y borrarla.
- **Dependencias:** P-025. **Quién decide:** [POR VALIDAR].
- **Esfuerzo:** 0,5 día (estimación).

---

## Riesgo aceptado (se conserva; se propone revisión)

### P-001 · El Worker no exige el Origin (H-01)
- **Causa raíz (leída):** `worker/src/index.js:38-40` `function cors(req) { const o = req.headers.get('Origin'); if (!origenPermitido(o)) return {};` — solo omite cabeceras; `:464` bloquea únicamente `OPTIONS` (403) y `:468` atiende igual el resto. `worker/README.md:43` lo reconoce.
- **Solución propuesta (si se decide revisar):** rechazar con 403 las escrituras (`POST/PATCH/DELETE`) con un `Origin` presente y no permitido; mantener sin `Origin` (app nativa, curl) porque Capacitor puede no enviarlo.
- **Descartadas:** exigir Origin siempre (rompe la app Android y no detiene a curl, que puede falsificarlo); claves de API en el cliente (se extraen del APK).
- **Pasos:** en `fetch` (462-470) antes de `atender`, chequear método y `origenPermitido`.
- **Prueba (rojo antes):** `curl -X POST -H 'Origin: https://malo.example' …/s` hoy da 201; debe dar 403.
- **Aceptación:** sitio ajeno no crea sesiones desde un navegador; la app web y Android siguen funcionando.
- **Riesgos:** despliegue del Worker (versión vieja de la app en caché); compatibilidad Android si Capacitor envía `Origin` distinto: no lo comprobé.
- **Dependencias:** P-031. **Quién decide:** ¿se mantiene como riesgo aceptado? [POR VALIDAR]
- **Esfuerzo:** 2 h (estimación).

### P-017 · Lectura pública de una sesión (H-17)
- **Causa raíz (leída):** `worker/src/index.js:27-29` (alfabeto de 31 símbolos, id de 12, `ID_RE`), `:186-190` `publico()` devuelve matrícula, tipo, ruta, horas; `:444-447` `GET` sin token llama `leer(desde)`.
- **Solución propuesta:** mantener el diseño; documentar en la app que el enlace equivale a una contraseña y ofrecer «detener y borrar» visible; opcional, ocultar posiciones tras `cierre`.
- **Descartadas:** token de lectura aparte (complica compartir por WhatsApp); login de seguidores (fuera de alcance).
- **Pasos:** texto en el diálogo de compartir de `js/app.js`; revisar expiración (P-027).
- **Prueba (rojo antes):** sonda `GET` a una sesión cerrada: hoy devuelve posiciones; si se adopta el opcional, debe devolver 404 o sin posiciones.
- **Aceptación:** decisión escrita y texto visible al compartir.
- **Riesgos:** **privacidad de la ubicación** de pilotos; seguidores con enlaces viejos.
- **Dependencias:** P-027. **Quién decide:** ¿qué datos ve el seguidor tras el cierre? [POR VALIDAR]
- **Esfuerzo:** 2 h (estimación).

---

## Baja

### P-005 · Combustible a bordo negativo (H-05)
- **Causa raíz (leída):** `js/app.js:307-308` `S.ac[k] = (e.target.type === 'number') ? (v === '' ? 0 : parseFloat(v)) : v;` y `:328` igual en «Nueva aeronave». **La línea citada 353 no coincide** (es un comentario de hora).
- **Solución / pasos:** la misma `numAc` de P-003 (fuel ≥ 0).
- **Descartadas:** solo HTML `min`.
- **Prueba (rojo antes):** `#ac-fuel = -50` → debe aparecer «El combustible no puede ser negativo»; hoy solo «faltan 89,9 L».
- **Aceptación:** negativo rechazado con mensaje. **Riesgos:** datos en localStorage (migrar). **Dependencias:** P-003. **Quién decide:** el mismo que P-003. **Esfuerzo:** incluido en P-003 (estimación).

### P-006 · Con TAS 0 siguen avisos en verde (H-06)
- **Causa raíz (leída):** `js/app.js:460` agrega el aviso de GS nula, pero `:462` agrega igual `['ok', 'Margen…']` y `:471` `['ok', 'Ocaso…']` con valores NaN («—»).
- **Solución / pasos:** en `renderNavlog`, si algún `l.gs <= 0`, omitir margen y ocaso (return temprano tras el aviso).
- **Descartadas:** mostrar «—» en gris (sigue pareciendo válido).
- **Prueba (rojo antes):** TAS 0 → no debe existir ningún `.ok` en avisos; hoy hay 2.
- **Aceptación:** solo el aviso rojo. **Riesgos:** ninguno conocido. **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-007 · Origen igual a destino (H-07)
- **Causa raíz (leída):** `js/app.js:124` `routeValid()` exige 2 puntos y no que sean distintos; `:586-589` guarda si `computePlan()` devuelve algo.
- **Solución / pasos:** en `routeValid`, rechazar si todos los puntos son el mismo id y no hay waypoints; aviso «Origen y destino iguales».
- **Descartadas:** prohibirlo siempre (un vuelo local con waypoints es legítimo).
- **Prueba (rojo antes):** SCEL→SCEL sin waypoints → `#act-save` debe mostrar aviso y no guardar; hoy guarda «0 NM · 0:00».
- **Aceptación:** no se guarda ese plan. **Riesgos:** planes ya guardados así en localStorage: se dejan. **Dependencias:** arnés. **Quién decide:** ¿se permiten vuelos locales con waypoints? [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-008 · Plan con nombre existente se reemplaza sin preguntar (H-08)
- **Causa raíz (leída):** `js/app.js:589` `S.saved = S.saved.filter(s => s.name !== name); S.saved.unshift(…)`.
- **Solución / pasos:** si `S.saved.some(s => s.name === name)`, `confirm('Ya existe … ¿Reemplazarlo?')`, igual que aeronaves (331).
- **Descartadas:** renombrar automático «(2)» (acumula duplicados).
- **Prueba (rojo antes):** guardar dos veces con el mismo nombre con `confirm` simulado a `false` → deben quedar los datos originales; hoy se pierden.
- **Aceptación:** se pide confirmación. **Riesgos:** ninguno. **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 30 min (estimación).

### P-009 · Matrícula duplicada con otro tipo (H-09)
- **Causa raíz (leída):** `js/app.js:330` compara `reg` **y** `type`; `:331` muestra `acLabel(ac)` con la matrícula tal como se escribió.
- **Solución / pasos:** normalizar `reg` a mayúsculas al guardar; buscar duplicado solo por `reg` si no está vacía, y avisar «misma matrícula con otro tipo».
- **Descartadas:** clave compuesta (es la causa).
- **Prueba (rojo antes):** guardar «cc-abc/C172» y «CC-ABC/PA28» → debe preguntar; hoy guarda dos.
- **Aceptación:** una aeronave por matrícula salvo confirmación. **Riesgos:** perfiles existentes duplicados en localStorage: no fusionar en automático. **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-010 · Fecha de salida en el pasado (H-10)
- **Causa raíz (leída):** `js/app.js:359` valida solo formato (`/^\d{4}-\d\d-\d\d$/`), no el rango.
- **Solución / pasos:** en `depChanged`, si la salida es anterior a ahora − 1 h, aviso `warn` (no bloquear: se planifican vuelos pasados para revisar).
- **Descartadas:** bloquear (impide revisar planes).
- **Prueba (rojo antes):** fecha 2020-01-01 → debe aparecer aviso; hoy no.
- **Aceptación:** aviso visible. **Riesgos:** zona horaria del teléfono. **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-011 · Hora inválida sin texto (H-11)
- **Causa raíz (leída):** `js/app.js:360` `ti.classList.toggle('bad', !ok && ti.value.length >= 4);` sin mensaje.
- **Solución / pasos:** junto al toggle, texto «Usa HH:MM (24 h)» con `aria-describedby` (accesible para lectores de pantalla).
- **Descartadas:** `toast` (desaparece).
- **Prueba (rojo antes):** escribir «25:99» → debe existir texto de error visible; hoy solo clase `bad`.
- **Aceptación:** mensaje visible y leído por lector. **Riesgos:** ninguno. **Dependencias:** P-010 (misma función). **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 30 min (estimación).

### P-012 · «Invertir ruta» con ruta vacía (H-12)
- **Causa raíz (leída):** `js/app.js:584` invierte y llama `toast('Ruta invertida')` sin comprobar nada.
- **Solución / pasos:** `if (!P.dep && !P.dest && !P.wps.length) return toast('No hay ruta que invertir');`.
- **Prueba (rojo antes):** plan nuevo → clic → toast esperado «No hay ruta…»; hoy «Ruta invertida».
- **Aceptación:** mensaje correcto. **Riesgos:** ninguno. **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 15 min (estimación).

### P-013 · Texto de ayuda con nombre de botón distinto (H-13)
- **Causa raíz (leída):** `js/app.js:1436` dice `botón "Carta visual VAC"`; los botones reales en `:233` «Carta visual VAC (PDF)» y `:234` «Ver VAC en el mapa».
- **Solución / pasos:** cambiar el texto de 1436 para nombrar ambos botones.
- **Prueba (rojo antes):** script que extrae los textos de botón de 233-234 y verifica que la ayuda los contiene; hoy falla.
- **Aceptación:** la ayuda nombra los botones reales. **Riesgos:** ninguno. **Dependencias:** ninguna. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 15 min (estimación).

### P-014 · Permiso de notificaciones negado se ignora (H-14)
- **Causa raíz (leída):** `js/app.js:1484` `try { … await NP.Notif.requestPermissions(); } catch (e) { }`; tampoco se mira el resultado de `requestPermissions`.
- **Solución / pasos:** leer el resultado; si no es `granted`, `toast` «Sin permiso de notificaciones: el seguimiento sigue, pero no verás el aviso del servicio» y registrar en la barra de estado.
- **Descartadas:** detener la navegación (el GPS funciona igual).
- **Prueba (rojo antes):** en headless con `NP.Notif` falso que devuelve `denied`: debe aparecer el aviso; hoy no.
- **Aceptación:** aviso visible. **Riesgos:** compatibilidad Android 13+ (`POST_NOTIFICATIONS`): no lo comprobé en un teléfono. **Dependencias:** arnés, P-025. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-015 · NOTAM sin refrescar con la pantalla apagada (H-15)
- **Causa raíz (leída):** `js/app.js:2077` `setInterval(() => { if (document.visibilityState === 'visible') this.actualizarNotam(); }, NOTAM_CADA);` y `:2078-2079` solo al volver a la vista.
- **Solución propuesta:** mantener (ahorra batería y datos) y mostrar la antigüedad de los NOTAM al volver; alternativa: refresco en el servicio nativo.
- **Descartadas:** quitar el filtro de visibilidad (WebView suspendido no ejecuta igual).
- **Prueba (rojo antes):** simular `visibilityState='hidden'` 11 min y volver: la vista debe indicar «NOTAM de hace 11 min» antes de refrescar; hoy no lo indica (no lo comprobé en la UI).
- **Aceptación:** el piloto ve la antigüedad. **Riesgos:** consumo de batería si se opta por refresco nativo. **Dependencias:** P-004. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 2 h (estimación).

### P-016 · Falla de KeepAwake se ignora (H-16)
- **Causa raíz (leída):** `js/app.js:1515` `if (NATIVO) { try { await NP.Awake.keepAwake(); this.wake = true; } catch (e) { } return; }`.
- **Solución / pasos:** en el catch, `toast('La pantalla podría apagarse: no se pudo mantener encendida')`.
- **Prueba (rojo antes):** `NP.Awake.keepAwake` falso que lanza → debe haber toast; hoy no.
- **Aceptación:** aviso visible. **Riesgos:** compatibilidad Android. **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 30 min (estimación).

### P-018 · Espera entre lotes solo en memoria (H-18)
- **Causa raíz (leída):** `worker/src/index.js:161` `this.ultLote = 0; // … (en memoria)` y `:209` `const espera = this.ultLote + LOTE_MIN_MS - ahora;`.
- **Solución / pasos:** guardar `ultLote` en la tabla `meta` del Durable Object (SQL ya disponible) al aceptar un lote y leerlo en el constructor.
- **Descartadas:** dejarlo (el reinicio del DO es raro; el impacto es un lote extra). Es alternativa válida si se decide no tocar.
- **Prueba (rojo antes):** en `wrangler dev`, enviar lote, reiniciar wrangler, enviar otro antes de 5 s → debe dar 429; hoy 200 (no lo comprobé).
- **Aceptación:** 429 tras reinicio. **Riesgos:** despliegue del Worker y migración de esquema de `meta`. **Dependencias:** P-031. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 2 h (estimación).

### P-019 · Saneo del tipo de aeronave (H-19)
- **Causa raíz (leída):** `worker/src/index.js:112` `texto = … v.replace(/[\u0000-\u001f\u007f<>]/g, '')` quita solo los caracteres.
- **Solución / pasos:** para `tipo`, lista blanca `[A-Za-z0-9 \-/.]` como hace `matricula()` (114), o quitar etiquetas completas; el visor ya debe escapar al pintar.
- **Descartadas:** HTML-escape en el Worker (doble escape en el visor).
- **Prueba (rojo antes):** sonda `POST` con `tipo:"<b>C172</b>"` → `GET` debe devolver «C172»; hoy «bC172/b».
- **Aceptación:** sin restos de etiquetas. **Riesgos:** despliegue del Worker; tipos con caracteres legítimos fuera de la lista. **Dependencias:** arnés de sondas. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-021 · Datos personales en la ficha del aeródromo (H-21)
- **Causa raíz (leída por mí):** `js/app.js:222` `${a.o ? `<div class="obs">${esc(a.o)}</div>` : ''}` muestra el campo de observaciones del AIP tal cual, generado en `data/aerodromos.js`. No abrí la entrada SCTB en `data/aerodromos.js`: la presencia de nombre/correo/celular es observada por el agente de capturas, no la comprobé.
- **Solución:** mantener el dato (es público del AIP y útil al piloto para pedir autorización) pero no reproducirlo en documentación ni capturas; opcional: mostrar contactos tras un toque («Ver contacto»).
- **Descartadas:** borrar contactos del extractor (el piloto necesita llamar al administrador de un aeródromo privado).
- **Pasos:** lista de aeródromos excluidos de capturas en `scripts/docgen`; si se decide ocultar, plegable en la ficha (`js/app.js:222`).
- **Prueba (rojo antes):** script que busca correos/teléfonos (regex) en el texto de las capturas o en los .docx generados: debe fallar si aparece SCTB.
- **Aceptación:** ningún dato personal en la documentación. **Riesgos:** privacidad de terceros; si se oculta en la app, un toque más en vuelo. **Dependencias:** ninguna. **Quién decide:** ¿se muestra el contacto directo o plegado? [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-022 · Etiquetas tapadas en seguir.html (H-22)
- **Causa raíz (leída):** `seguir.html:123` `L.map('map', { zoomControl: true, attributionControl: true })` deja la atribución abajo a la derecha, y `fitBounds` no reserva margen para ella ni para el icono del avión. No encontré la línea exacta del `fitBounds`: no lo comprobé.
- **Solución:** `fitBounds(b, { paddingBottomRight: [.., ..], paddingTopLeft: [..] })`; en «aterrizado», desplazar la etiqueta del destino (`offset` del tooltip) o bajar el avión de `zIndexOffset`.
- **Descartadas:** quitar la atribución (lo exige la licencia de OpenStreetMap).
- **Prueba (rojo antes):** en headless, comparar los `getBoundingClientRect` de la etiqueta de origen y `.leaflet-control-attribution`: no deben intersectar; hoy intersectan (observado en captura).
- **Aceptación:** capturas 06 y 06c sin solapes. **Riesgos:** ninguno de datos. **Dependencias:** P-002 (mismo archivo). **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-027 · Expiración por alarma no observada
- **Causa raíz:** `scripts/docgen/integracion.py:124`; solo se vio el campo `expira`.
- **Solución / pasos:** en `wrangler dev`, variable de entorno de prueba que acorte 12 h/2 h a segundos y sonda que espere y lea 404.
- **Prueba (rojo antes):** leer antes de la expiración (200) — la sonda que espera 404 falla — y después (404).
- **Aceptación:** sesión desaparece tras la alarma. **Riesgos:** privacidad (datos que no expiran). **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 2 h (estimación).

### P-028 · Límites de 20 000 posiciones y 500 sesiones/día no probados
- **Causa raíz:** `scripts/docgen/integracion.py:125`.
- **Solución / pasos:** sonda local con límites reducidos por variable de entorno, o bucle contra `wrangler dev`.
- **Prueba (rojo antes):** sonda que espera 429/413 al pasar el límite; correrla con el límite subido para verla fallar.
- **Aceptación:** respuesta de límite correcta. **Riesgos:** ninguno en local. **Dependencias:** arnés. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 2 h (estimación).

### P-029 · URL pública y canal de distribución Android [POR VALIDAR]
- **Causa raíz:** dato no documentado (`scripts/docgen/integracion.py:126`).
- **Solución / pasos:** preguntar al responsable y registrarlo en `scripts/docgen/config.py`.
- **Prueba:** el validador `scripts/validar_documentacion.py` debe fallar mientras quede «[POR VALIDAR: URL…]».
- **Aceptación:** dato escrito con fuente. **Riesgos:** ninguno. **Dependencias:** ninguna. **Quién decide:** ¿Google Play o APK directo? [POR VALIDAR]. **Esfuerzo:** 15 min (estimación).

### P-030 · Capturas en un teléfono Android real [POR VALIDAR]
- Se cierra con P-033. **Quién decide:** ¿hay teléfono o emulador disponible? [POR VALIDAR]. **Esfuerzo:** ver P-033.

### P-031 · Quién publica y administra el Worker [POR VALIDAR]
- **Causa raíz:** rol no documentado (`scripts/docgen/integracion.py:128`).
- **Solución / pasos:** documentar responsable, cuenta Cloudflare y procedimiento de `wrangler deploy` en `worker/README.md`.
- **Prueba:** el validador falla mientras quede el marcador.
- **Aceptación:** responsable con nombre de rol. **Riesgos:** cambios en el Worker sin dueño (bloquea P-001, P-004, P-018, P-019, P-023). **Quién decide:** el dueño del repo. **Esfuerzo:** 30 min (estimación).

### P-032 · Instalación en iOS/Safari [POR VALIDAR]
- **Causa raíz:** `scripts/docgen/integracion.py:129`.
- **Solución / pasos:** probar «Agregar a pantalla de inicio» en un iPhone y documentar; si no hay equipo, declarar «no soportado / no probado».
- **Prueba:** el validador falla mientras quede el marcador.
- **Aceptación:** pasos con captura o declaración explícita. **Riesgos:** limitaciones de PWA en iOS (GPS en segundo plano). **Quién decide:** ¿se soporta iOS? [POR VALIDAR]. **Esfuerzo:** 1 h (estimación).

### P-033 · Generador: capturas Android son las de la web
- **Causa raíz (leída):** `scripts/docgen/roles/piloto_android.py:197` `# No hay emulador: se reutilizan las capturas web. [POR VALIDAR: capturas en un teléfono real]` y `:198-200` `CAPTURAS = { "Abrir la app en el teléfono": "01-pweb-mapa", … }`.
- **Solución:** capturas con emulador Android (AVD) + `adb exec-out screencap -p`, o Chrome headless con emulación de dispositivo como paso intermedio, marcando cada imagen con su origen.
- **Descartadas:** mantener las web sin rótulo (engaña al lector).
- **Pasos:** script `scripts/docgen/capturas_android.*`; cambiar el mapa `CAPTURAS` a prefijo `papp-`; mientras tanto, rotular «captura de la versión web» en el manual.
- **Prueba (rojo antes):** aserción en `scripts/validar_documentacion.py`: ningún valor de `piloto_android.CAPTURAS` empieza con `pweb`; hoy falla.
- **Aceptación:** capturas propias de Android o rótulo explícito. **Riesgos:** las capturas pueden mostrar ubicación: usar datos ficticios. **Dependencias:** P-025, P-030. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 0,5-1 día (estimación).

### P-034 · Generador: cobertura por raíz de 5 letras
- **Causa raíz (leída):** `scripts/generar_documentacion.py:55` `return [p[:5] for p in pal if p not in _VACIAS and len(p) > 2]` y `:66-67` basta que **una** raíz aparezca como subcadena en el flujo o el nombre del caso.
- **Solución:** declarar la trazabilidad explícita (`traz` del caso ya apunta a la funcionalidad) y mantener la heurística solo como señal secundaria, rotulada «heurística».
- **Descartadas:** subir a 6-7 letras (sigue siendo heurística); NLP (desproporcionado).
- **Pasos:** en `cobertura()`, columna «El flujo la nombra (heurística)»; y en el texto (línea ~158) explicar el método.
- **Prueba (rojo antes):** caso sintético: funcionalidad «Consultar NOTAM» y flujo «notar el viento» → hoy cuenta como nombrada (`notam`[:5] = «notam» no; usar «Planificar ruta» vs. «planificación…» u otro par que la heurística acepte); la prueba espera «No» y debe verse en rojo.
- **Aceptación:** el informe distingue trazabilidad declarada de heurística. **Riesgos:** ninguno para usuarios. **Dependencias:** ninguna. **Quién decide:** [POR VALIDAR]. **Esfuerzo:** 2 h (estimación).

---

## Hoja de ruta

- **Inmediato (esta semana):** arnés de pruebas; P-031, P-029 (decisiones sin código); P-003 + P-005 (seguridad del cálculo de combustible); P-002; P-020; P-013, P-012.
- **Corto plazo (2-4 semanas):** P-004, P-006, P-007, P-008, P-009, P-010, P-011, P-014, P-016, P-019, P-021, P-022, P-023, P-024, P-034; revisión de los riesgos aceptados P-001 y P-017.
- **Mediano plazo (1-3 meses):** P-025, P-026, P-015, P-018, P-027, P-028, P-030, P-032, P-033.

## Tabla resumen

| Problema | Fase | Esfuerzo (estimación) | Responsable |
|---|---|---|---|
| P-001 | Corto (revisión) | 2 h | [POR VALIDAR] |
| P-002 | Inmediato | 1-2 h | [POR VALIDAR] |
| P-003 | Inmediato | 0,5 día | [POR VALIDAR] |
| P-004 | Corto | 0,5 día | [POR VALIDAR] |
| P-005 | Inmediato | incluido en P-003 | [POR VALIDAR] |
| P-006 | Corto | 1 h | [POR VALIDAR] |
| P-007 | Corto | 1 h | [POR VALIDAR] |
| P-008 | Corto | 30 min | [POR VALIDAR] |
| P-009 | Corto | 1 h | [POR VALIDAR] |
| P-010 | Corto | 1 h | [POR VALIDAR] |
| P-011 | Corto | 30 min | [POR VALIDAR] |
| P-012 | Inmediato | 15 min | [POR VALIDAR] |
| P-013 | Inmediato | 15 min | [POR VALIDAR] |
| P-014 | Corto | 1 h | [POR VALIDAR] |
| P-015 | Mediano | 2 h | [POR VALIDAR] |
| P-016 | Corto | 30 min | [POR VALIDAR] |
| P-017 | Corto (revisión) | 2 h | [POR VALIDAR] |
| P-018 | Mediano | 2 h | [POR VALIDAR] |
| P-019 | Corto | 1 h | [POR VALIDAR] |
| P-020 | Inmediato | 1 h | [POR VALIDAR] |
| P-021 | Corto | 1 h | [POR VALIDAR] |
| P-022 | Corto | 1 h | [POR VALIDAR] |
| P-023 | Corto | 1 h | [POR VALIDAR] |
| P-024 | Corto | 2 h | [POR VALIDAR] |
| P-025 | Mediano | 0,5-1 día | [POR VALIDAR] |
| P-026 | Mediano | 0,5 día | [POR VALIDAR] |
| P-027 | Mediano | 2 h | [POR VALIDAR] |
| P-028 | Mediano | 2 h | [POR VALIDAR] |
| P-029 | Inmediato | 15 min | [POR VALIDAR] |
| P-030 | Mediano | ver P-033 | [POR VALIDAR] |
| P-031 | Inmediato | 30 min | [POR VALIDAR] |
| P-032 | Mediano | 1 h | [POR VALIDAR] |
| P-033 | Mediano | 0,5-1 día | [POR VALIDAR] |
| P-034 | Corto | 2 h | [POR VALIDAR] |
