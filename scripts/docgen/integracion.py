"""Integración del coordinador: hallazgos numerados (un defecto, un id), sondas, método y pendientes.

Origen: «verificado en el código» = el coordinador leyó la línea el 2026-12-08; «observado» = un agente lo
ejecutó en local y vio la salida; «leído por un agente» = sin ejecutar ni releer por el coordinador.
"""

# [id, hallazgo, severidad, rol/módulo, evidencia, estado y evidencia]
HALLAZGOS = [
    ["H-01", "El Worker no exige el Origin: el filtro es solo CORS. Con «Origin: https://malo.example» crea la sesión "
             "(201) y entrega la lectura (200), solo sin cabeceras CORS. Un navegador de otro sitio no lee la respuesta, "
             "pero curl o un script sí. El README del Worker lo reconoce.",
     "Riesgo aceptado", "Worker", "worker/src/index.js:38-40, 464-469; worker/README.md:43",
     "Abierto · observado (sonda local) y verificado en el código"],
    ["H-02", "seguir.html carga Leaflet desde unpkg.com sin atributo integrity (SRI): si el CDN sirviera otro archivo, "
             "el visor lo ejecutaría.", "Media", "Seguidor del vuelo", "seguir.html:19, 98",
     "Abierto · verificado en el código"],
    ["H-03", "Una reserva negativa da un combustible requerido negativo («Requerido* -5,1 L», «reserva -45 min "
             "(-22,5 L)»): no hay tope inferior en los campos de la aeronave.", "Media", "Piloto (web) y (app Android)",
     "js/app.js:407-408", "Abierto · observado y verificado en el código"],
    ["H-04", "Android consulta el IFIS directamente (NOTAM y aeródromos); si el IFIS bloquea ese cliente no hay "
             "respaldo por el Worker.", "Media", "Piloto (app Android)", "js/app.js:1981, 2025-2031",
     "Abierto · leído por un agente"],
    ["H-05", "Se acepta combustible a bordo negativo (-50); el aviso dice «faltan 89,9 L» pero no hay validación de "
             "mínimos.", "Baja", "Piloto (web)", "js/app.js:307-308, 328", "Abierto · observado"],
    ["H-06", "Con TAS 0 aparece el aviso de velocidad nula, pero junto a él siguen en verde «Margen de combustible "
             "sobre lo requerido: — L.» y «Ocaso en …: —».", "Baja", "Piloto (web)", "js/app.js:460-473",
     "Abierto · observado"],
    ["H-07", "Se acepta origen igual a destino: el resumen da «0 NM · 0:00» y el plan se puede guardar.", "Baja",
     "Piloto (web)", "js/app.js:124, 586-589", "Abierto · observado"],
    ["H-08", "Guardar un plan con un nombre existente lo reemplaza sin preguntar; para aeronaves sí se pide "
             "confirmación.", "Baja", "Piloto (web)", "js/app.js:589", "Abierto · observado"],
    ["H-09", "La misma matrícula con otro tipo se guarda como dos aeronaves sin aviso, y el aviso de duplicado muestra "
             "la matrícula tal como se escribió (minúsculas).", "Baja", "Piloto (web)", "js/app.js:330-331",
     "Abierto · observado"],
    ["H-10", "Se acepta una fecha de salida en el pasado (2020-01-01) sin aviso.", "Baja", "Piloto (web)",
     "js/app.js:359", "Abierto · observado"],
    ["H-11", "La hora inválida solo pone el campo en rojo, sin mensaje de texto.", "Baja", "Piloto (web)",
     "js/app.js:360", "Abierto · observado"],
    ["H-12", "«Invertir ruta» no comprueba que haya ruta y muestra «Ruta invertida» con la ruta vacía.", "Baja",
     "Piloto (web)", "js/app.js:584", "Abierto · leído por un agente"],
    ["H-13", "Un texto de ayuda nombra el botón «Carta visual VAC», pero el botón real es «Carta visual VAC (PDF)» o "
             "«Ver VAC en el mapa».", "Baja", "Piloto (web)", "js/app.js:1436 frente a 233-234",
     "Abierto · leído por un agente"],
    ["H-14", "Si se niegan las notificaciones, el error se ignora (catch vacío) y la navegación sigue: en Android 13+ "
             "el piloto podría no ver la notificación del servicio.", "Baja", "Piloto (app Android)", "js/app.js:1484",
     "Abierto · verificado en el código"],
    ["H-15", "Los NOTAM solo se refrescan con la app a la vista; con la pantalla apagada en vuelo quedan sin "
             "actualizar.", "Baja", "Piloto (app Android)", "js/app.js:2077-2079", "Abierto · leído por un agente"],
    ["H-16", "Si KeepAwake falla, el error se ignora sin aviso al piloto.", "Baja", "Piloto (app Android)",
     "js/app.js:1515", "Abierto · leído por un agente"],
    ["H-17", "La lectura de una sesión es pública por diseño: con el id se ven matrícula, tipo, ruta y posiciones. "
             "Mitiga: id de 12 caracteres sobre 31 símbolos y errores idénticos (404) para id inexistente o malo.",
     "Riesgo aceptado", "Worker / Seguidor", "worker/src/index.js:27-29, 186-190, 444-447",
     "Abierto · observado (sonda local)"],
    ["H-18", "La espera de 5 s entre lotes vive solo en memoria (ultLote) y vuelve a 0 si el Durable Object se "
             "reinicia.", "Baja", "Worker", "worker/src/index.js:161, 209", "Abierto · leído por un agente"],
    ["H-19", "El tipo de aeronave se sanea quitando solo < y >: «<b>C172</b>» queda «bC172/b».", "Baja", "Worker",
     "worker/src/index.js:112", "Abierto · observado (sonda local)"],
]

HALLAZGOS_CAPTURAS = [
    ["H-20", "En Plan, a 412 px de ancho, el campo de hora de salida (#p-dep-t) se sale por la derecha (scrollWidth 462 "
             "frente a 412): la hora se ve cortada («11:4») y aparece desplazamiento horizontal.", "Media",
     "02-pweb-plan.png", "Abierto · observado (getBoundingClientRect); regla verificada en css/styles.css:263 "
                         "(.dt-row 1fr 92px), index.html:88"],
    ["H-21", "La ficha de algunos aeródromos (p. ej. SCTB) muestra el nombre de una persona, correos y celulares, "
             "tomados del campo Observaciones del AIP. Es dato público del AIP; se evitó en las capturas.", "Baja",
     "05b-pweb-ficha.png (se usó SCRG)", "Abierto · observado (captura descartada); data/aerodromos.js"],
    ["H-22", "En seguir.html la atribución de Leaflet tapa la etiqueta del origen, y en «aterrizado» el avión tapa la "
             "etiqueta del destino.", "Baja", "06-seg-visor.png, 06c-seg-aterrizado.png", "Abierto · observado"],
]

CAPTURAS_SIN_FUNCIONALIDAD = ["05b-pweb-ficha", "07-pweb-mapa-claro", "06c-seg-aterrizado"]

# [sonda, Piloto (web), Piloto (app Android), Seguidor del vuelo / Worker]
SONDAS = [
    ["Borrarse a sí mismo", "No aplica: no hay cuentas.", "No aplica: no hay cuentas.",
     "DELETE con el propio token: 204 y la sesión queda en 404 (observado). El seguidor no puede borrar: 404."],
    ["Datos solapados", "Plan con nombre repetido: reemplaza sin preguntar (H-08). Aeronave duplicada: pide confirmar; "
                        "con otro tipo se guarda dos veces (H-09). Origen = destino: se acepta (H-07). Observado.",
     "Igual que la web (mismo código, localStorage). Leído.",
     "Posición con t repetido se ignora (worker/src/index.js:217, 228). Leído; no lo comprobé con una sonda."],
    ["Inicio posterior al fin", "Hora 25:99: rechazada, campo en rojo (H-11). ETA 99:99: «Revisa la ETA: usa el "
                                "formato HH:MM (24 h).». Salida en 2020: se acepta (H-10). Observado.",
     "No aplica: sin rangos propios de Android.",
     "No aplica (sin rangos). Salida fuera de −24 h..+48 h: 400 salida (observado)."],
    ["Dígito verificador", "No aplica: la matrícula no tiene dígito verificador.", "No aplica.",
     "No aplica: matrícula de texto libre saneado."],
    ["Fuera de ámbito", "No aplica en el cliente: el token vive solo en localStorage (vfrchile.track).",
     "No aplica: usa el mismo Worker.",
     "Leer sesión ajena: 200, pública por diseño (H-17). Escribir posiciones sin token o con token ajeno: 404/404. "
     "PATCH con token ajeno: 404. DELETE sin token, ajeno o basura: 404 y la sesión sigue. Observado."],
    ["Valor booleano o de lista falso", "Combustible -50 y 0, TAS 0, reserva -45: aceptados (H-03, H-05, H-06). "
                                        "Viento «abc»: «Formato de viento: 230/15». Aeronave vacía: «Indica al menos "
                                        "matrícula o tipo». Observado.",
     "No aplica: no hay escritura nativa a un servidor propio.",
     "lat 91, lon 200, string, null, gs −5, t futuro: 200 con 6 descartadas. NaN: 400. pos:true: 400. Lote de 201: "
     "413. >64 KB: 413. Estado inventado: 400. Observado."],
    ["Datos personales por la API", "El formulario envía solo matrícula, tipo, ruta, salida y ETA (js/app.js:1771-1799). "
                                    "Leído.",
     "Al IFIS se envía data: {} y el User-Agent (js/app.js:2025-2026). Leído.",
     "La lectura pública devuelve id, estado, matrícula, tipo, ruta, horas y posiciones; no nombre, teléfono, correo, "
     "IP ni token. Observado."],
    ["Origin no permitido (extra)", "—", "—", "OPTIONS: 403. GET y POST: 200/201 sin CORS (H-01). Observado."],
    ["Límite de tasa (extra)", "—", "—", "Segundo lote antes de 5 s: 429 muy_rapido. 7.ª sesión por IP en una hora: "
                                         "429 limite_sesiones. Observado."],
]

METODO = [
    "Generado el 2026-12-08 desde el repositorio (commit 05b3167; los cambios sin commit en android/ son solo de fin "
    "de línea: git diff --numstat vacío).",
    "Un agente por rol leyó index.html, js/app.js, seguir.html, worker/src/index.js y el código nativo; el "
    "coordinador comprobó en el código las afirmaciones fuertes (H-01, H-02, H-03, H-14).",
    "Sondas en local: app servida con python -m http.server y Chrome headless sin red externa; Worker con "
    "npx wrangler dev en 127.0.0.1. Nada contra producción.",
    "Capturas con Chrome headless por CDP, red externa bloqueada y respuestas de demostración con datos ficticios.",
    "No hay paquete anterior: esta es la versión 1, sin «Qué cambió» ni «Novedades».",
]

PRUEBAS_EXTRA = [
    "Sin señal: con un seguimiento activo, activar modo avión 20 s; la barra debe mostrar «SIN SEÑAL · N pendientes» "
    "y, al volver, enviarse la cola.",
    "Dos visores a la vez sobre el mismo enlace: ambos deben ver las mismas posiciones (lectura incremental ?desde=).",
    "Cola llena: más de 5000 puntos pendientes; comprobar que se descartan los más antiguos y no se cae la app.",
    "Android en segundo plano: pantalla apagada 5 min con GPS activo; la traza debe seguir avanzando en el visor.",
    "IFIS caído (Android): sin red al abrir; debe salir «sin conexión: se muestran los últimos datos guardados».",
]

NO_COMPROBADO = [
    "Crear o detener un seguimiento contra el Worker publicado (por regla, solo se probó en local).",
    "NOTAM, METAR/TAF, viento pronosticado y relieve con datos reales: no lo comprobé.",
    "La instalación de la PWA y de la app Android, y que el proyecto Android compile: no lo comprobé.",
    "GPS real, «Directo a», «Más cercanos» y SOS con posición real: no lo comprobé.",
    "La expiración real por alarma (12 h / 2 h) del Worker: solo se vio el campo expira.",
    "Los límites de 20 000 posiciones y de 500 sesiones globales por día: no lo comprobé.",
    "[POR VALIDAR: URL pública de la app web y canal de distribución de Android (Google Play o APK)]",
    "[POR VALIDAR: capturas en un teléfono Android real; el manual Android usa las capturas web]",
    "[POR VALIDAR: quién publica y administra el Worker (rol no documentado)]",
    "[POR VALIDAR: pasos de instalación en iOS/Safari]",
]
