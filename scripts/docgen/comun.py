# -*- coding: utf-8 -*-
"""Base común del paquete documental de VFR Chile: arquitectura, Worker, estados del seguimiento,
reglas comunes RN-01..RN-19, permisos y hallazgos transversales.

Fuentes leídas: worker/src/index.js, worker/wrangler.toml, worker/README.md, seguir.html, js/app.js (rangos),
sw.js, _config.yml, .github/workflows/*.yml, tools/update_cartas.py (rangos).
Sondas: Worker levantado SOLO en local (npx wrangler dev --local, 2026-12-08); los códigos HTTP citados como
OBSERVADO salen de esas sondas. Nada se probó contra el Worker publicado, el IFIS, meteochile ni Open-Meteo.
"""

SISTEMA = {
    "nombre": "VFR Chile",
    "descripcion": (
        "Aplicación web progresiva (PWA) y app Android (Capacitor) de apoyo a la planificación y navegación de "
        "vuelos VFR en Chile, sin cuentas de usuario. Incluye un servicio de seguimiento en vivo: el piloto "
        "comparte un enlace y cualquiera que lo tenga ve la posición del vuelo en el visor público seguir.html. "
        "No es una fuente oficial (js/app.js:2133)."
    ),
    "arquitectura": [
        "Frontend estático (index.html, css/, js/app.js, data/) publicado en GitHub Pages; _config.yml excluye la carpeta worker (_config.yml:1-3).",
        "La misma web empaquetada como app Android con Capacitor (rama NATIVO en js/app.js; tools/build-web.mjs no copia worker/, worker/README.md:5).",
        "Service worker sw.js (solo web, js/app.js:2147): caché de la app y librerías, teselas (máx. 3000) y cartas; nunca cachea meteochile, Open-Meteo ni *.workers.dev (sw.js:2-9, sw.js:80).",
        "Cloudflare Worker «vfr-chile-track» (worker/src/index.js, worker/wrangler.toml:2) con tres Durable Objects SQLite: Sesion (una por vuelo compartido), Limitador (uno por día UTC) y CacheIfis (uno por recurso del IFIS). No usa KV (worker/src/index.js:8).",
        "Visor público seguir.html: lee la sesión con GET /track/:id cada 10 s (60 s con la pestaña oculta) (seguir.html:104, seguir.html:257).",
        "Sin servidor de cuentas ni autenticación: el Worker solo diferencia por cabecera Origin (CORS) y por el token secreto de cada sesión.",
        "Mantenimiento de datos AIP con GitHub Actions (.github/workflows/actualizar-aip.yml y cartas.yml) y scripts Python de tools/.",
    ],
    "componentes": [
        ["App web (PWA)", "index.html, js/app.js, css/styles.css", "Planificación, navegación, meteo, NOTAM y emisor del seguimiento en vivo"],
        ["Service worker", "sw.js", "Funcionamiento sin conexión: caché versionada (VERSION 'vfrchile-v1.12.1', sw.js:2), teselas y cartas"],
        ["App Android", "android/, capacitor.config.json", "La misma app con GPS nativo y envío en segundo plano (rama NATIVO de js/app.js)"],
        ["Visor de seguimiento", "seguir.html", "Página pública que muestra un vuelo compartido en el mapa"],
        ["Worker de seguimiento", "worker/src/index.js", "API /track (sesiones y posiciones) y /ifis (caché de NOTAM y aeródromos)"],
        ["Durable Object Sesion", "worker/src/index.js:153-272", "Guarda meta (datos y SHA-256 del token) y posiciones de un vuelo; alarma de borrado"],
        ["Durable Object Limitador", "worker/src/index.js:277-296", "Cuenta creaciones por hash de (sal del día + IP); se borra al terminar el día UTC"],
        ["Durable Object CacheIfis", "worker/src/index.js:333-382", "Copia de la API del IFIS para la web (la API no envía CORS)"],
        ["Datos AIP", "data/aerodromos.js, data/espacio-aereo.js, data/pistas.js", "Aeródromos, espacio aéreo y pistas que usa la app"],
        ["Actualizador AIP", ".github/workflows/actualizar-aip.yml, tools/update_airspace.py, tools/update_pistas.py", "Regenera espacio aéreo y pistas cada día"],
        ["Cartas VAC / ENR 7", ".github/workflows/cartas.yml, tools/update_cartas.py", "Georreferencia cartas y las publica en la rama cartas cada lunes"],
    ],
    "fuentes_datos": [
        ["IFIS / AIP Chile (DGAC)", "https://aipchile.dgac.gob.cl/api/notam y /api/aerodrome",
         "NOTAM vigentes y aeródromos",
         "Web: vía Worker /ifis, como máximo 1 consulta cada 5 min (NOTAM) o 6 h (aeródromos) (worker/src/index.js:309, :320). Android: directo, NOTAM cada 10 min y aeródromos 1 vez al día (js/app.js:1983)"],
        ["AIP Chile (espacio aéreo y pistas)", "Workflow actualizar-aip.yml (tools/update_airspace.py, tools/update_pistas.py)",
         "data/espacio-aereo.js y data/pistas.js", "Todos los días 09:17 UTC; commit solo si cambió (.github/workflows/actualizar-aip.yml:8, :40-50)"],
        ["Cartas VAC y ENR 7 (AIP)", "Workflow cartas.yml → rama cartas en raw.githubusercontent.com",
         "Imágenes de cartas georreferenciadas", "Lunes 10:41 UTC, commit único con force-push (.github/workflows/cartas.yml:3-8, :61-70)"],
        ["Dirección Meteorológica de Chile", "meteochile.gob.cl", "METAR / TAF", "Consulta desde la app; siempre red (sw.js:80). [POR VALIDAR: intervalo exacto de refresco]"],
        ["Open-Meteo", "open-meteo.com", "Pronóstico y viento", "Consulta desde la app; siempre red (sw.js:80). [POR VALIDAR: intervalo exacto de refresco]"],
        ["OpenStreetMap / OpenTopoMap", "tile.openstreetmap.org, tile.opentopomap.org", "Teselas del mapa", "Caché del service worker, máx. 3000 teselas (sw.js:6-7)"],
        ["GPS del teléfono del piloto", "Worker de seguimiento (POST /track/:id/pos)", "Posiciones del vuelo compartido",
         "Un punto cada 5 s (o ≥1 s si el rumbo cambia más de 15°), lote cada 15 s o con 20 puntos (js/app.js:1658, :1676)"],
    ],
}

ENDPOINTS_WORKER = [
    ["OPTIONS", "cualquier ruta", "Preflight CORS", "Origin permitido → 204; cualquier otro → 403",
     "204 con cabeceras CORS; 403 sin cuerpo (worker/src/index.js:464). OBSERVADO en local: 204 y 403"],
    ["POST", "/track", "Crear una sesión de seguimiento",
     "Cualquiera: el Origin solo decide si van cabeceras CORS (OBSERVADO: con Origin no permitido también responde 201)",
     "201 {id, token, expira}; 400 json_invalido/datos_invalidos (ruta, salida, eta); 413 muy_grande; 429 limite_sesiones; 500 interno (worker/src/index.js:398-421)"],
    ["GET", "/track/:id?desde=<t>", "Leer la sesión y sus posiciones (visor)",
     "Público: cualquiera con el id; sin token",
     "200 {id, estado, matricula, tipo, ruta, salida, eta, creado, cierre, expira, ahora, total, ultima, pos, mas}; 404 no_encontrado (worker/src/index.js:260-266, :444-448)"],
    ["POST", "/track/:id/pos", "Enviar un lote de posiciones",
     "Solo con «Authorization: Bearer <token>» de esa sesión",
     "200 {aceptadas, duplicadas, descartadas, total, estado}; 400 datos_invalidos 'pos' o json_invalido; 404 no_encontrado (sin token, token ajeno o id inexistente); 409 finalizado o limite_posiciones; 413 muy_grande (más de 200 o >64 KB); 429 muy_rapido con Retry-After (worker/src/index.js:205-233, :433-441)"],
    ["PATCH", "/track/:id", "Cambiar eta, ruta o estado",
     "Solo con el token de esa sesión",
     "200 con los datos públicos; 400 datos_invalidos (eta, ruta, estado); 404 no_encontrado; 409 finalizado (worker/src/index.js:235-252, :449-453)"],
    ["DELETE", "/track/:id", "Borrar la sesión y todas sus posiciones",
     "Solo con el token de esa sesión", "204; 404 no_encontrado (worker/src/index.js:254-258, :454-457)"],
    ["GET", "/ifis/notam", "NOTAM vigentes del IFIS (caché)", "Público; CORS solo para orígenes permitidos",
     "200 lista JSON con X-Actualizado y, si es copia vieja, X-Datos-Desactualizados: 1; 502 ifis_no_disponible; 405 metodo para otro método (worker/src/index.js:384-395). No se probó contra el IFIS real"],
    ["GET", "/ifis/aerodrome", "Aeródromos del IFIS (caché)", "Público; CORS solo para orígenes permitidos",
     "Igual que /ifis/notam (worker/src/index.js:384-395)"],
    ["Otros", "/track con GET, /track/:id con PUT, /track/:id/pos con GET; rutas desconocidas", "—", "—",
     "405 metodo «Método no permitido.»; 404 no_encontrado para rutas fuera de /track (worker/src/index.js:425-429, :458). OBSERVADO en local"],
]

ESTADOS_SEGUIMIENTO = [
    ["en_vuelo", "Estado inicial al crear la sesión (worker/src/index.js:198), o PATCH estado en_vuelo tras «aterrizado» (toque y despegue: vuelve el plazo de 12 h, :245)",
     "«En vuelo» con «Posición recibida hace N min.»; «Esperando la primera posición» si aún no hay puntos; «Sin señal · última posición hace N min» si la última tiene más de 2 min (seguir.html:196-198)"],
    ["aterrizado", "La app detecta 2 min bajo 30 kt y envía PATCH estado aterrizado (js/app.js:1652-1654, :1694-1702); el plazo pasa a 2 h (worker/src/index.js:246)",
     "«Aterrizó en <lugar> a las HH:MM» y «El enlace deja de estar disponible 2 horas después del aterrizaje.» (seguir.html:192-194)"],
    ["finalizado", "El piloto usa «Detener seguimiento» sin borrar: PATCH estado finalizado (js/app.js:1868); ya no acepta cambios (409)",
     "«Seguimiento finalizado» y «El piloto terminó el seguimiento a las …»; el visor deja de consultar (seguir.html:191, :247)"],
    ["(borrada o expirada)", "DELETE con el token («Finalizar y borrar ahora», js/app.js:1849, :1868) o alarma de expiración (worker/src/index.js:268-271)",
     "«Seguimiento finalizado o expirado»: el GET responde 404 y el visor se detiene (seguir.html:229, :260-262)"],
]

REGLAS_COMUNES = [
    ["RN-01", "Vida máxima de 12 h", "Toda sesión de seguimiento expira 12 h después de creada; una alarma del Durable Object la borra.",
     "worker/src/index.js:17, worker/src/index.js:198-200"],
    ["RN-02", "Borrado 2 h tras aterrizar o finalizar", "Al pasar a «aterrizado» o «finalizado» la expiración queda en min(creación + 12 h, ahora + 2 h); volver a «en_vuelo» restaura las 12 h.",
     "worker/src/index.js:18, worker/src/index.js:245-247"],
    ["RN-03", "Sin datos personales", "La sesión guarda solo matrícula, tipo, ruta, salida, ETA y posiciones; el formulario dice «No se piden ni se envían nombre, teléfono ni correo.». El Limitador guarda un hash de (sal del día + IP), nunca la IP, y Cloudflare no guarda registros (observability desactivado).",
     "worker/src/index.js:406, worker/src/index.js:287, js/app.js:1772, worker/wrangler.toml:37-38"],
    ["RN-04", "Token secreto por sesión", "Al crear se entrega un token de 32 bytes; el Worker guarda solo su SHA-256 y lo compara en tiempo constante. Escribir, cambiar y borrar exigen «Authorization: Bearer <token>».",
     "worker/src/index.js:413-414, worker/src/index.js:179, worker/src/index.js:104-107"],
    ["RN-05", "Errores indistinguibles", "Id inexistente, expirado o mal formado y token ausente o ajeno responden igual: 404 «Seguimiento no encontrado o expirado.».",
     "worker/src/index.js:58, worker/src/index.js:430, worker/src/index.js:435"],
    ["RN-06", "Orígenes permitidos (CORS)", "Solo https://rodri780601-ship-it.github.io, https://localhost, capacitor://localhost y http://localhost|127.0.0.1:<puerto> reciben cabeceras CORS; un preflight de otro origen recibe 403. No bloquea la solicitud en el servidor.",
     "worker/src/index.js:32-33, worker/src/index.js:38-48, worker/src/index.js:464"],
    ["RN-07", "Tamaño máximo de solicitud", "64 KB por solicitud; si no, 413 «Solicitud demasiado grande.».",
     "worker/src/index.js:24, worker/src/index.js:94-98"],
    ["RN-08", "Lotes de posiciones", "De 1 a 200 posiciones por lote y como máximo 1 lote cada 5 s por sesión (429 «Demasiados envíos seguidos; espera unos segundos.» con Retry-After).",
     "worker/src/index.js:19-20, worker/src/index.js:209-210, worker/src/index.js:438-439"],
    ["RN-09", "Máximos por sesión y por lectura", "20 000 posiciones por sesión (409 limite_posiciones); 2000 por respuesta de GET, con «mas: true» si hay más.",
     "worker/src/index.js:21-22, worker/src/index.js:222, worker/src/index.js:263-264"],
    ["RN-10", "Límite de creación de sesiones", "6 por hora y 20 por día por IP, 500 por día en total (429 «Se alcanzó el límite de seguimientos creados. Intenta más tarde.»).",
     "worker/wrangler.toml:10-12, worker/src/index.js:408-411"],
    ["RN-11", "Validación de posiciones", "t entre 1 h antes de la creación y 5 min después de ahora; lat −90..90; lon −180..180; alt_ft −2000..60000; gs_kt 0..1000; trk 0..360; vs_fpm ±20000; acc_m 0..100000. Lo fuera de rango se descarta y el resto se guarda; un t repetido se ignora.",
     "worker/src/index.js:135-143, worker/src/index.js:214-228"],
    ["RN-12", "Validación de salida y ETA", "Entre 1 día antes y 2 días después de ahora; null borra el valor.",
     "worker/src/index.js:117-121"],
    ["RN-13", "Validación de la ruta compartida", "Hasta 60 puntos con lat/lon válidas; id recortado a 16 caracteres; coordenadas a 5 decimales.",
     "worker/src/index.js:23, worker/src/index.js:123-132"],
    ["RN-14", "Saneamiento de textos", "La matrícula queda en mayúsculas con solo A-Z, 0-9 y guion (máx. 12); el tipo pierde caracteres de control y < > (máx. 24).",
     "worker/src/index.js:112-114, worker/src/index.js:406"],
    ["RN-15", "Seguimiento finalizado es definitivo", "Tras «finalizado» no se aceptan posiciones ni cambios (409 «El seguimiento ya finalizó.»); solo se puede leer o borrar.",
     "worker/src/index.js:207, worker/src/index.js:237"],
    ["RN-16", "Caché del IFIS y del service worker", "El Worker consulta el IFIS como máximo cada 5 min (NOTAM) o 6 h (aeródromos), con timeout de 10 s; si falla entrega la última copia buena hasta 24 h marcada X-Datos-Desactualizados y no reintenta en 1 min; sin copia, 502. El service worker nunca cachea meteochile, Open-Meteo ni *.workers.dev.",
     "worker/src/index.js:305-320, worker/src/index.js:363-381, worker/src/index.js:387, sw.js:80"],
    ["RN-17", "Aviso de responsabilidad", "Al primer uso: «No uses esta app como medio primario de navegación. Verifica siempre AIP, NOTAM y meteorología oficial de la DGAC.»; en «Acerca de»: no es fuente oficial; en el visor: «No es un servicio oficial de seguimiento ni de búsqueda y salvamento.».",
     "js/app.js:2151-2153, js/app.js:2133, seguir.html:94"],
    ["RN-18", "Actualización automática de datos", "Espacio aéreo y pistas: todos los días 09:17 UTC, commit solo si cambió. Cartas VAC y ENR 7: lunes 10:41 UTC en la rama huérfana cartas.",
     ".github/workflows/actualizar-aip.yml:8, .github/workflows/actualizar-aip.yml:40-50, .github/workflows/cartas.yml:8"],
    ["RN-19", "Validación de cartas georreferenciadas", "Una carta no se publica si el error medio de sus puntos de control supera 250 m, ni si las escalas en x e y difieren 5 % o más.",
     "tools/update_cartas.py:33, tools/update_cartas.py:355-357"],
]

ROLES_NO_DOCUMENTADOS = [
    ["Mantenedor de datos", "Trabaja con GitHub Actions y tools/ (actualizar-aip.yml, cartas.yml); no tiene pantalla en la app. Decisión del dueño."],
    ["Administrador del Worker", "No existe un rol de administración en la API: se opera con «npx wrangler deploy» y wrangler.toml (worker/README.md, worker/wrangler.toml:1). [POR VALIDAR: quién publica el Worker]"],
]

HALLAZGOS = [
    "[HALLAZGO: El filtro por Origin es solo CORS: con un Origin no permitido el Worker igual crea la sesión (201) y entrega la lectura (200), solo sin cabeceras CORS; un navegador de otro sitio no puede leer la respuesta, pero curl o un script sí. El README lo reconoce | worker/src/index.js:38-40, worker/src/index.js:464-469, worker/README.md:43 | OBSERVADO | baja]",
    "[HALLAZGO: La lectura de una sesión es pública por diseño: cualquiera con el id ve matrícula, tipo, ruta y todas las posiciones sin token. El id tiene 12 caracteres de un alfabeto de 31 y los errores son iguales para id inexistente o mal formado, lo que dificulta enumerar | worker/src/index.js:186-190, worker/src/index.js:27-29, worker/src/index.js:444-447 | OBSERVADO | baja]",
    "[HALLAZGO: La espera de 5 s entre lotes se guarda solo en memoria (ultLote); si el Durable Object se reinicia el contador vuelve a 0 | worker/src/index.js:161, worker/src/index.js:209 | LEÍDO | baja]",
    "[HALLAZGO: seguir.html carga Leaflet desde unpkg.com sin atributo integrity (SRI) | seguir.html:19, seguir.html:98 | LEÍDO | media]",
    "[HALLAZGO: El tipo de aeronave se sanea quitando < y > pero conserva el resto: «<b>C172</b>» queda «bC172/b» | worker/src/index.js:112 | OBSERVADO | baja]",
]

PERMISOS = [
    ["Planificar, consultar mapa, meteo, NOTAM y aeródromos", "Sí", "Sí", "No (el visor solo muestra el vuelo compartido)"],
    ["Crear un enlace de seguimiento (POST /track)", "Sí", "Sí", "No"],
    ["Enviar posiciones (POST /track/:id/pos)", "Sí, solo con token", "Sí, solo con token", "No"],
    ["Cambiar ETA, ruta o estado (PATCH /track/:id)", "Sí, solo con token", "Sí, solo con token", "No"],
    ["Finalizar o borrar el seguimiento (PATCH / DELETE)", "Sí, solo con token", "Sí, solo con token", "No"],
    ["Ver la posición en vivo (GET /track/:id)", "Sí, con el enlace", "Sí, con el enlace", "Sí, con el enlace (sin token)"],
    ["Enviar posiciones con la pantalla apagada", "No (el envío se pausa, js/app.js:1768)", "Sí (segundo plano)", "No aplica"],
    ["Consultar /ifis/notam y /ifis/aerodrome del Worker", "Sí", "No (consulta el IFIS directo)", "No"],
]
