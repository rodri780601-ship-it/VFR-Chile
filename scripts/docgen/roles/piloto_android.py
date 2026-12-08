# -*- coding: utf-8 -*-
"""Rol «Piloto (app Android)». Datos leídos en el código (js/app.js ramas NATIVO, capacitor.config.json,
android/app/src/main/AndroidManifest.xml, android/app/build.gradle, android/variables.gradle,
tools/build-web.mjs, package.json). Nada se ejecutó en un teléfono ni en emulador."""

WEB = "Igual que en Piloto (web): ver el caso homónimo del manual web; mismo código en js/app.js sin rama NATIVO."


def _f(nombre, objetivo, pasos, resultado, pre=None, val=None, err=None, cons=None, rest=None, alt=None):
    return {"nombre": nombre, "objetivo": objetivo, "quien": "Piloto que usa la app Android VFR Chile",
            "precondiciones": pre or ["App Android instalada y abierta; aviso «Antes de comenzar» aceptado"],
            "pasos": pasos, "resultado": resultado, "validaciones": val or [], "errores": err or [],
            "consideraciones": cons or [], "restricciones": rest or [], "alternativos": alt or []}


_IGUAL = [  # (nombre, objetivo, nota de diferencia o None)
    ("Consultar el mapa", "Ver aeródromos, zonas y la posición sobre el mapa",
     "En Android Leaflet viene local (www/vendor/leaflet, tools/build-web.mjs) y las teselas se guardan en el caché de la app (TILES, js/app.js:991)."),
    ("Crear un punto de ruta en el mapa", "Crear un punto propio manteniendo presionado el mapa", None),
    ("Consultar las cartas VAC y rutas visuales en el mapa", "Superponer cartas VAC y rutas visuales",
     "En Android cada imagen de carta se guarda una vez en el caché de la app y se reutiliza sin conexión (js/app.js:1057-1070)."),
    ("Usar el botón SOS", "Ver los aeródromos más cercanos ante una emergencia",
     "En Android la posición se pide con el plugin Geolocation (timeout 12 s); si falla se usa la última posición conocida (js/app.js:1308-1312)."),
    ("Planificar la ruta", "Definir origen, destino y puntos intermedios", None),
    ("Gestionar las aeronaves", "Registrar y elegir la aeronave del plan", None),
    ("Consultar el navlog", "Ver rumbos, distancias y tiempos por tramo", None),
    ("Consultar el viento pronosticado", "Ver el viento de Open-Meteo aplicado a la ruta", None),
    ("Gestionar los planes guardados", "Guardar, cargar y borrar planes", None),
    ("Invertir la ruta", "Invertir el orden de la ruta", None),
    ("Compartir el briefing", "Enviar el texto del plan a otra app",
     "En Android usa el menú Compartir del sistema (plugin Share, diálogo «Compartir briefing»); cancelar no muestra error (js/app.js:636-640)."),
    ("Exportar GPX", "Obtener el archivo GPX de la ruta",
     "En Android el archivo se escribe en el caché de la app y se abre el menú Compartir; si falla: «No se pudo exportar el archivo» (js/app.js:648-653)."),
    ("Consultar METAR / TAF", "Ver METAR y TAF de meteochile", None),
    ("Consultar el pronóstico por aeródromo", "Ver el pronóstico Open-Meteo de un aeródromo", None),
    ("Consultar la meteo de la ruta", "Ver la meteorología a lo largo de la ruta", None),
    ("Usar «Directo a»", "Navegar directo a un punto", None),
    ("Consultar los más cercanos", "Ver aeródromos más cercanos durante el vuelo", None),
    ("Exportar la traza GPX", "Obtener la traza volada en GPX",
     "En Android se guarda en caché y se comparte con el menú de Android (saveFile, js/app.js:648)."),
    ("Compartir el seguimiento", "Enviar el enlace de seguimiento en vivo",
     "En Android usa el menú Compartir (diálogo «Compartir seguimiento», js/app.js:1736) y no muestra el aviso web de pantalla apagada (js/app.js:1768)."),
    ("Detener el seguimiento", "Terminar el envío de posiciones al seguidor", None),
    ("Consultar los aeródromos", "Buscar aeródromos y ver su ficha",
     "En Android la lista se actualiza desde la API del IFIS una vez al día (AD_CADA, js/app.js:1982) y reemplaza a data/aerodromos.js si trae más de 100 registros (js/app.js:18-23)."),
    ("Consultar los NOTAM", "Ver los NOTAM de un aeródromo dentro de la app",
     "En Android los NOTAM se piden directo al IFIS (aipchile.dgac.gob.cl/api) sin pasar por el Worker, cada 10 min con la app visible (js/app.js:1981-1982, 2074-2080)."),
]

_FUNC = [
    _f("Abrir la app en el teléfono", "Entrar a VFR Chile desde el ícono de Android",
       ["Tocar el ícono «VFR Chile» en el teléfono.",
        "Esperar la pantalla de inicio (fondo #0b1320).",
        "La primera vez, leer el aviso «Antes de comenzar» y tocar «Entiendo»."],
       "Se abre el mapa; la app no pide cuenta ni contraseña (no hay autenticación).",
       pre=["App Android instalada"],
       cons=["No usa service worker: la app ya está en el dispositivo (js/app.js:2146-2147).",
             "Al abrir, con o sin red, arranca la descarga de NOTAM y aeródromos del IFIS (js/app.js:2160)."]),
    _f("Instalar la app Android", "Tener VFR Chile instalada en el teléfono",
       ["Obtener el paquete APK/AAB de la app (README.md:90, 129-134). [POR VALIDAR: canal de distribución publicado (Google Play o APK) y su enlace]",
        "Instalarlo en el teléfono (Android 7.0 o superior: minSdkVersion 24, android/variables.gradle:2).",
        "Abrir la app."],
       "La app queda instalada como «VFR Chile» (appId cl.vfrchile.app, versión 1.12.0, versionCode 3).",
       pre=["Teléfono Android 7.0 (API 24) o superior"],
       cons=["El botón «Instalar» de la web depende de beforeinstallprompt (js/app.js:2143-2145), evento propio del navegador: dentro de la app no aplica (leído, no comprobado en teléfono)."]),
]
for _n, _o, _d in _IGUAL:
    _FUNC.append(_f(_n, _o, [WEB] + ([_d] if _d else []), "Mismo resultado que en la web" + (" con la diferencia indicada." if _d else ".")))
_FUNC.insert(next(i for i, x in enumerate(_FUNC) if x["nombre"] == "Usar «Directo a»"), _f(
    "Iniciar la navegación", "Seguir la ruta con el GPS del teléfono",
    ["Ir a la vista Vuelo y tocar «Iniciar GPS».",
     "Aceptar el permiso de notificaciones si Android lo pide (js/app.js:1484).",
     "Aceptar el permiso de ubicación (requestPermissions: true, js/app.js:1488).",
     "Ver el indicador cambiar de «GPS…» a «GPS»."],
    "La app navega con un servicio en primer plano y mantiene la pantalla encendida (KeepAwake, js/app.js:1515).",
    err=["«Permiso de ubicación denegado» (detiene la navegación, js/app.js:1493)", "«Sin señal GPS»", "«No se pudo iniciar el GPS»"]))
_FUNC.insert(next(i for i, x in enumerate(_FUNC) if x["nombre"] == "Exportar la traza GPX"), _f(
    "Simular el vuelo", "Recorrer la ruta a 10× sin moverse",
    [WEB, "En Android existe igual: NAV.simulate no tiene rama NATIVO (js/app.js:1544-1560); no inicia el servicio de ubicación."],
    "Indicador «SIM» y toast «Simulación a 10× sobre la ruta».", err=["«Define una ruta para simular»"]))
_FUNC.append(_f("Registrar el vuelo con la pantalla apagada", "Seguir registrando la traza y enviando el seguimiento con la pantalla apagada u otra app delante",
    ["Iniciar la navegación («Iniciar GPS»).", "Aceptar notificaciones y ubicación.",
     "Apagar la pantalla o cambiar de app: queda la notificación «VFR Chile registrando el vuelo» (o «VFR Chile · registrando y compartiendo el vuelo» si hay seguimiento)."],
    "La traza y el seguimiento siguen mediante BackgroundGeolocation como servicio en primer plano (js/app.js:1480-1497).",
    cons=["No usa ACCESS_BACKGROUND_LOCATION: el manifiesto lo quita (AndroidManifest.xml:42); usa FOREGROUND_SERVICE_LOCATION (AndroidManifest.xml:39)."],
    rest=["Funciona solo con GPS real; en simulación no se reinicia el servicio (js/app.js:1502)."]))
_FUNC.append(_f("Usar el mapa sin conexión", "Ver el mapa y las cartas ya vistos sin internet",
    ["Con conexión, recorrer el mapa de la zona del vuelo (consejo de la app, js/app.js:2134).", "Sin conexión, abrir la app: las teselas ya vistas salen del caché."],
    "Se muestran hasta 3000 teselas guardadas (TILE_MAX, js/app.js:991); al superarse se borran las más antiguas.",
    cons=["El indicador muestra «Sin conexión» según el plugin Network (js/app.js:145-148).",
          "«Borrar todos los datos guardados» también borra teselas, NOTAM y aeródromos guardados en Android (js/app.js:2139)."]))

ROL = {
    "clave": "Piloto_Android", "nombre": "Piloto (app Android)", "archivo": "Manual_Rol_Piloto_Android.docx",
    "resumen": "Piloto que usa VFR Chile empaquetada con Capacitor en Android. Hace lo mismo que en la web; cambia en "
               "GPS en segundo plano, NOTAM y aeródromos directos del IFIS, menú Compartir de Android y mapa sin conexión.",
    "acceso": "Ícono «VFR Chile» del teléfono. Sin cuentas ni contraseña.",
    "objetivo": "Planificar y volar VFR en Chile con apoyo del teléfono, también sin conexión y con la pantalla apagada.",
    "alcance": ["Todas las tareas de Piloto (web), con las diferencias propias de Android",
                "Registro del vuelo en segundo plano", "Mapa y cartas sin conexión"],
    "fuera_alcance": ["iOS (README.md:90 lo menciona; no hay proyecto ios/ revisado) [POR VALIDAR]",
                      "Compilar o publicar el APK/AAB"],
    "requisitos": ["Android 7.0 o superior (minSdkVersion 24)",
                   "Permisos: ubicación precisa y aproximada, notificaciones, servicio en primer plano de ubicación, internet (AndroidManifest.xml:33-40)",
                   "GPS del teléfono"],
    "interfaz": [["Indicador «En línea» / «Sin conexión»", "Estado de red según el plugin Network"],
                 ["Indicador GPS / GPS… / SIM", "Estado del GPS o de la simulación"],
                 ["Notificación «VFR Chile registrando el vuelo»", "Servicio en primer plano mientras se navega"],
                 ["Menú Compartir de Android", "Briefing, GPX, traza y enlace de seguimiento"],
                 ["Barra de estado", "Cambia de color con el tema claro/oscuro (js/app.js:2118-2121)"]],
    "funcionalidades": _FUNC,
    "errores_frecuentes": ["Negar el permiso de ubicación: «Permiso de ubicación denegado» y la navegación se detiene",
                           "Negar notificaciones: la app sigue sin avisar (js/app.js:1484) [POR VALIDAR: qué ve el piloto en Android 13+]",
                           "Volar a una zona no vista antes con conexión: sin teselas"],
    "buenas_practicas": ["Abrir el mapa de la zona con conexión antes de volar",
                         "Aceptar notificaciones para ver el servicio de registro",
                         "Revisar la hora de actualización de los NOTAM antes de operar"],
    "faq": [["¿Necesito cuenta?", "No. La app no tiene cuentas."],
            ["¿Sigue registrando con la pantalla apagada?", "Sí, con un servicio en primer plano y su notificación (leído en el código, no comprobado en teléfono)."],
            ["¿Cada cuánto se actualizan los NOTAM?", "Cada 10 minutos mientras la app está visible, directo desde el IFIS."],
            ["¿Puedo simular el vuelo?", "Sí, igual que en la web: botón «Simular»."]],
}


def _c(n, fun, flujo, resultado, rn=None, fe=None, fa=None, pre=None, verif=None, pant="App Android", serv="—", alm="localStorage", mod="js/app.js"):
    return {"id": "CU-PAND-%03d" % n, "nombre": fun, "objetivo": "Verificar «%s» en Android" % fun,
            "descripcion": flujo[0], "permisos": "Sin cuentas; permisos Android según la tarea",
            "precondiciones": pre or ["App Android instalada y abierta"], "entradas": ["Ruta ficticia SCEL–SCVM, aeronave CC-ZZZ"],
            "flujo": flujo, "resultado": resultado, "fa": fa or [], "fe": fe or [], "rn": rn or [],
            "validaciones": [], "datos": "Matrícula de fantasía CC-ZZZ; ruta SCEL–SCVM; sin datos de personas.",
            "traz": [mod, fun, pant, serv, alm], "verifica": verif or ["LEÍDO en el código; no lo comprobé en un teléfono"]}


CASOS = []
_n = 0
for f in _FUNC:
    _n += 1
    nm = f["nombre"]
    if nm == "Iniciar la navegación":
        CASOS.append(_c(_n, nm, ["Tocar «Iniciar GPS»", "Aceptar notificaciones", "Aceptar ubicación"],
                        "Navegación activa con servicio en primer plano", rn=["RN-41", "RN-42"],
                        fe=["Ubicación negada: «Permiso de ubicación denegado» y se detiene (js/app.js:1493)",
                            "Notificaciones negadas: continúa sin aviso (js/app.js:1484)",
                            "Error del plugin: «No se pudo iniciar el GPS»"],
                        serv="BackgroundGeolocation, LocalNotifications, KeepAwake"))
    elif nm == "Consultar los NOTAM":
        CASOS.append(_c(_n, nm, ["Abrir la ficha de un aeródromo", "Tocar «NOTAM (n)»"],
                        "Lista de NOTAM con «IFIS (DGAC) · actualizado …» (sin «vía servidor de VFR Chile»)", rn=["RN-43", "RN-44"],
                        fe=["IFIS falla con copia guardada: «sin conexión: se muestran los últimos datos guardados»",
                            "IFIS falla sin copia: «Aún no hay NOTAM descargados (sin conexión con el IFIS).»"],
                        serv="POST https://aipchile.dgac.gob.cl/api/notam", alm="localStorage vfrchile.notam"))
    elif nm == "Consultar los aeródromos":
        CASOS.append(_c(_n, nm, ["Abrir la vista de aeródromos", "Abrir «Acerca de» y leer «actualizados el …»"],
                        "Lista del IFIS actualizada si pasaron 24 h; si no, la guardada", rn=["RN-45"],
                        fe=["Lista con menos de 100 registros o códigos inválidos: se descarta («Lista de aeródromos incompleta») y queda la anterior"],
                        serv="POST https://aipchile.dgac.gob.cl/api/aerodrome", alm="localStorage vfrchile.ad"))
    elif nm == "Registrar el vuelo con la pantalla apagada":
        CASOS.append(_c(_n, nm, ["Iniciar GPS", "Apagar la pantalla 5 min", "Encender y revisar la traza"],
                        "La traza no tiene corte en ese intervalo", rn=["RN-41", "RN-42"],
                        serv="BackgroundGeolocation (servicio en primer plano)", alm="memoria (NAV.track)"))
    elif nm == "Usar el mapa sin conexión":
        CASOS.append(_c(_n, nm, ["Con red, recorrer la zona", "Activar modo avión", "Reabrir la app y mover el mapa a la zona"],
                        "Teselas de la zona visibles; indicador «Sin conexión»", rn=["RN-40", "RN-46"],
                        fa=["Zona no vista antes: teselas vacías"], serv="Filesystem CACHE tiles/", alm="Filesystem + localStorage vfrchile.tiles"))
    elif nm in ("Compartir el briefing", "Exportar GPX", "Exportar la traza GPX", "Compartir el seguimiento"):
        CASOS.append(_c(_n, nm, ["Ejecutar la acción", "Elegir una app en el menú Compartir de Android"],
                        "El texto o archivo llega a la app elegida", rn=["RN-47"],
                        fa=["Cancelar el menú: no se muestra error"], fe=["GPX: «No se pudo exportar el archivo»"], serv="Share / Filesystem"))
    elif nm == "Instalar la app Android":
        CASOS.append(_c(_n, nm, ["Instalar el APK/AAB en Android 7.0+", "Abrir la app"],
                        "App «VFR Chile» 1.12.0 instalada", rn=["RN-48"], fa=["Android < 7.0: no se instala (minSdk 24)"],
                        verif=["LEÍDO en android/app/build.gradle y variables.gradle; no lo comprobé (no compilé ni instalé)"], alm="—"))
    elif nm == "Abrir la app en el teléfono":
        CASOS.append(_c(_n, nm, ["Tocar el ícono", "Tocar «Entiendo»"], "Mapa abierto sin pedir cuenta", rn=["RN-49"]))
    elif nm == "Consultar el mapa" or nm == "Consultar las cartas VAC y rutas visuales en el mapa":
        CASOS.append(_c(_n, nm, ["Abrir el mapa sin conexión de red a CDN"], "Leaflet carga desde www/vendor/leaflet", rn=["RN-40"]))
    else:
        CASOS.append(_c(_n, nm, ["Repetir el caso web homónimo en la app Android"], "Mismo resultado que en la web",
                        verif=["Igual a la web por código compartido; no lo comprobé en un teléfono"]))

REGLAS_NUEVAS = [
    ["RN-40", "Mapa local y sin conexión", "En Android Leaflet viene empaquetado y las teselas vistas se guardan en el caché de la app (máx. 3000; se borran las más antiguas).", "tools/build-web.mjs:18-20; js/app.js:991-1004"],
    ["RN-41", "Ubicación con servicio en primer plano", "La navegación nativa usa BackgroundGeolocation con notificación; no pide ubicación en segundo plano.", "js/app.js:1480-1497; android/app/src/main/AndroidManifest.xml:38-42"],
    ["RN-42", "Permiso de ubicación negado detiene la navegación", "Error NOT_AUTHORIZED: toast «Permiso de ubicación denegado» y NAV.stop().", "js/app.js:1491-1494"],
    ["RN-43", "NOTAM directos del IFIS", "Android consulta el IFIS sin el Worker, con User-Agent «VFR-Chile/1.0 (Android)».", "js/app.js:1981; js/app.js:2025-2031"],
    ["RN-44", "NOTAM cada 10 minutos con la app visible", "Se refrescan cada 10 min y al volver a la app si la copia es más vieja.", "js/app.js:1982; js/app.js:2074-2080"],
    ["RN-45", "Aeródromos una vez al día", "Se actualizan cada 24 h; se aceptan solo con 100 o más registros y códigos OACI de 4 caracteres.", "js/app.js:1982; js/app.js:2048-2056; js/app.js:18-23"],
    ["RN-46", "Estado de red por plugin", "En Android el indicador En línea/Sin conexión usa el plugin Network y al reconectar reintenta IFIS y seguimiento.", "js/app.js:145-149"],
    ["RN-47", "Compartir con el menú de Android", "Briefing, GPX, traza y seguimiento se entregan al menú Compartir; cancelar no es error.", "js/app.js:636-653; js/app.js:1736"],
    ["RN-48", "Versión mínima Android 7.0", "minSdkVersion 24; versionName 1.12.0, versionCode 3.", "android/variables.gradle:2; android/app/build.gradle:8-11"],
    ["RN-49", "Sin service worker en Android", "El service worker solo se registra en la web.", "js/app.js:2146-2147"],
]

ENDPOINTS = [["POST", "https://aipchile.dgac.gob.cl/api/notam", "NOTAM (IFIS DGAC, servicio externo)", "La app Android, sin credenciales"],
             ["POST", "https://aipchile.dgac.gob.cl/api/aerodrome", "Aeródromos (IFIS DGAC, servicio externo)", "La app Android, sin credenciales"]]

# No hay emulador: se reutilizan las capturas web. [POR VALIDAR: capturas en un teléfono real]
CAPTURAS = {
    "Abrir la app en el teléfono": "01-pweb-mapa", "Consultar el mapa": "01-pweb-mapa",
    "Usar el mapa sin conexión": "01-pweb-mapa",
    "Crear un punto de ruta en el mapa": "01b-pweb-punto-ruta",
    "Consultar las cartas VAC y rutas visuales en el mapa": "01c-pweb-cartas", "Usar el botón SOS": "01d-pweb-sos",
    "Consultar los NOTAM": "01e-pweb-notam", "Planificar la ruta": "02-pweb-plan", "Gestionar las aeronaves": "02b-pweb-aeronave",
    "Consultar el navlog": "02c-pweb-navlog", "Gestionar los planes guardados": "02d-pweb-planes",
    "Consultar METAR / TAF": "03-pweb-meteo", "Consultar el pronóstico por aeródromo": "03b-pweb-pronostico",
    "Iniciar la navegación": "04-pweb-vuelo", "Registrar el vuelo con la pantalla apagada": "04-pweb-vuelo",
    "Consultar los más cercanos": "04b-pweb-cercanos", "Compartir el seguimiento": "04c-pweb-seguimiento",
    "Consultar los aeródromos": "05-pweb-aerodromos",
}

# Cambios sin commit en disco (git diff --numstat vacío: solo fin de línea LF/CRLF, sin cambio de contenido):
CAMBIOS_SIN_COMMIT = ["android/app/capacitor.build.gradle", "android/capacitor.settings.gradle"]
