# VFR Chile · Planificador de vuelo

App web progresiva (PWA) para planificar vuelos VFR en Chile, orientada a pilotos civiles. Funciona en el navegador del teléfono, se puede instalar y sigue funcionando sin conexión (salvo la meteorología).

## Funciones

- **Mapa** con los 452 aeródromos y helipuertos del AIP Chile, coloreados por tipo (público, privado, militar, helipuerto). Capas OpenStreetMap, topográfica y satélite. METAR del área visible con categoría de vuelo (VFR / MVFR / IFR / LIFR). Mantén presionado el mapa para crear puntos de ruta propios.
- **Plan de vuelo**: origen, puntos intermedios, destino y alternativa. Navlog por tramo con rumbo verdadero, corrección por viento, rumbo magnético, velocidad sobre tierra, tiempos, ETA y combustible. Viento pronosticado en altura (Open-Meteo) según la altitud de crucero. Avisos de combustible, ocaso, aeródromos privados o cerrados. Guardar planes, invertir ruta, compartir briefing y exportar GPX.
- **Meteorología**: METAR y TAF decodificados (Dirección Meteorológica de Chile), pronóstico horario por aeródromo, orto, ocaso y fin del crepúsculo civil. Enlaces a METAR, NOTAM y cámaras de la DGAC.
- **Vuelo**: GPS del teléfono con velocidad sobre tierra, altitud, track, velocidad vertical, distancia, rumbo y ETE al próximo punto, desviación lateral (XTK), distancia y ETA al destino, combustible restante y autonomía estimados, indicador de rumbo, secuencia automática de puntos, "Directo a", aeródromos más cercanos, registro de la traza en GPX y pantalla siempre encendida. Incluye un modo simulación a 10× para practicar en tierra.
- **Seguimiento en vivo** (opcional): desde Vuelo, «Compartir seguimiento» crea un enlace para que familia o club vean la posición del avión durante el vuelo. Ver más abajo.
- **Aeródromos**: buscador con filtros por tipo, uso y región, orden por cercanía y ficha completa (frecuencias, elevación, horario, administrador, observaciones y enlace al PDF del AIP).

## Seguimiento en vivo

El piloto comparte un enlace (`seguir.html#<id>`) y quien lo abre ve el vuelo en un mapa. La app envía las posiciones a un Worker de Cloudflare propio (carpeta [`worker/`](worker/README.md)), que las guarda como máximo 12 horas.

- **Compartir.** En Vuelo, toca «Compartir seguimiento», revisa la matrícula, el tipo, la ruta y la ETA, y toca «Crear enlace y compartir».
  - Se abre el menú Compartir del teléfono; si no está disponible, la ventana ofrece WhatsApp y «Copiar enlace».
  - No se piden ni se envían nombre, teléfono ni correo.
- **Envío.**
  - La app guarda un punto cada 5 s, o antes si el rumbo cambia más de 15°, y los envía cada 15 s o al juntar 20.
  - Sin cobertura, los puntos quedan en cola (hasta 5000) y se envían cuando vuelve la señal.
  - La barra superior muestra **EN VIVO** (verde) o **SIN SEÑAL · N pendientes** (ámbar).
- **Aterrizaje.** Si después del despegue la velocidad queda bajo 30 kt durante 2 minutos, la app envía lo pendiente y marca «aterrizado». El enlace sigue disponible 2 horas y después se borra.
- **Detener.**
  - El botón «Detener seguimiento» finaliza la sesión, o la finaliza y la borra en el momento.
  - Al detener el GPS con un seguimiento activo, la app pregunta qué hacer.
- **SOS.** La ventana SOS muestra el enlace de seguimiento y permite compartirlo.
- **Web y Android.**
  - En el navegador, el envío se pausa con la pantalla apagada o con otra app delante.
  - En Android sigue en segundo plano, y la notificación cambia a «VFR Chile · registrando y compartiendo el vuelo».

### Activarlo

1. Publica el Worker siguiendo [worker/README.md](worker/README.md) (`npx wrangler login` y `npx wrangler deploy` dentro de `worker/`).
2. Pon la URL que entregó el deploy en `TRACK_API`, sin `/` al final, en **dos archivos**: `js/app.js` (la app) y `seguir.html` (el visor):
   ```js
   const TRACK_API = 'https://vfr-chile-track.TU-SUBDOMINIO.workers.dev';
   ```
   Mientras `TRACK_API` esté vacía, o si el Worker no responde, la app funciona igual y el botón explica que el seguimiento no está disponible.
3. Sube el cambio a GitHub (la web se actualiza sola) y, para Android, ejecuta `npm run sync` y compila de nuevo.

### El visor (`seguir.html`)

- **Mapa:** OpenStreetMap con el avión orientado según su rumbo, la traza recorrida, la ruta planificada y los extremos de origen y destino.
- **Panel:** matrícula y tipo, altitud, velocidad sobre tierra, rumbo, distancia directa al destino y ETA.
  - La ETA es la del piloto; si no la puso, se estima con la velocidad actual.
  - La hora de la última posición aparece en hora de Chile y en UTC.
- **Estados:**
  - Esperando la primera posición.
  - En vuelo.
  - Sin señal, cuando la última posición tiene más de 2 minutos, con la explicación de que es normal perder cobertura en vuelo.
  - Aterrizó en X a las HH:MM: X es el punto de la ruta o el aeródromo del AIP más cercano.
  - Finalizado, o finalizado o expirado.
- **Controles:** botón «Centrar en el avión» y opción «Seguir automáticamente». Al mover el mapa a mano se desactiva el seguimiento automático.
- **Consultas:** cada 10 s pide solo los puntos nuevos (`?desde=`); con la pestaña oculta, cada 60 s.
- **Privacidad:** `noindex`, sin analítica ni cookies. Tiene vista previa (Open Graph) para WhatsApp.
- **Publicación:** solo está en GitHub Pages; `npm run sync` no lo copia a la app Android.

### Probar con Simular (web)

1. Abre la app en el navegador, arma una ruta en Plan (por ejemplo SCTB → SCCH) y en Vuelo toca **Simular**.
2. Toca **Compartir seguimiento** → **Crear enlace y compartir** y copia el enlace.
3. Ábrelo en otro navegador o en otro teléfono: `seguir.html` muestra el avión en el mapa, la traza, la ruta y los datos, y se actualiza cada 10 s. La simulación va a 10× pero envía con la hora real.
4. Para probar sin señal, activa el modo avión o desconecta la red unos 20 s: la barra muestra «SIN SEÑAL · N pendientes» y, al reconectar, se envían los pendientes.
5. Toca **Detener sim.**: la app pregunta si finalizar el seguimiento.

Para probar contra el Worker en tu computador (`npx wrangler dev`), usa temporalmente `TRACK_API = 'http://127.0.0.1:8787'` y abre la app desde `http://localhost`, porque el Worker acepta `localhost`. Después vuelve a poner la URL publicada.

### Probar en el teléfono (Android)

1. Con `TRACK_API` configurada, ejecuta `npm run sync` y luego **Run ▶** en Android Studio.
2. Inicia el GPS en Vuelo y crea el seguimiento. La notificación debe cambiar a «VFR Chile · registrando y compartiendo el vuelo».
3. Apaga la pantalla unos minutos y revisa en el enlace, desde otro teléfono, que la posición siga avanzando (sirve caminando o en auto).
4. Activa el modo avión un rato: la barra muestra «SIN SEÑAL · N pendientes» y, al volver la señal, el recorrido se completa.

## Publicar en GitHub Pages

1. Crea un repositorio nuevo en GitHub y sube **el contenido de esta carpeta** (que `index.html` quede en la raíz del repositorio).
2. En el repositorio: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, rama `main`, carpeta `/ (root)`.
3. Espera uno o dos minutos y abre `https://TU_USUARIO.github.io/TU_REPOSITORIO/`.

La app necesita HTTPS para el GPS, la instalación y el modo sin conexión; GitHub Pages ya lo entrega.

## Generar la app con PWABuilder

1. Entra a https://www.pwabuilder.com e ingresa la URL de GitHub Pages.
2. Revisa el informe (manifiesto, service worker e íconos ya están incluidos).
3. Elige **Android** (Google Play / APK) o **iOS** y descarga el paquete.

## Versión Android

Además de la web, el repositorio incluye una app Android nativa hecha con [Capacitor](https://capacitorjs.com). Usa el mismo código (`index.html`, `css/`, `js/`, `data/`). La web de GitHub Pages no cambia: el código nativo solo se activa dentro de la app (`NATIVO` en `js/app.js`).

Diferencias en la app Android:

- **NOTAM en la app.** Los NOTAM vigentes se descargan del IFIS (`POST https://aipchile.dgac.gob.cl/api/notam`) al abrir la app y cada 10 minutos mientras está a la vista. La ficha y el mapa muestran «NOTAM (n)» con la hora de la última actualización. En la web el botón sigue abriendo la consulta del IFIS, porque esa API no permite CORS.
- **Aeródromos actualizados.** La lista se actualiza una vez al día desde `POST https://aipchile.dgac.gob.cl/api/aerodrome` y queda guardada en el teléfono.
- **Seguimiento en segundo plano.** El seguimiento en vivo sigue enviando con la pantalla apagada (en la web se pausa).
- **GPS en segundo plano.** Durante la navegación, el GPS sigue registrando con la pantalla apagada o con otra app delante. Para eso muestra la notificación «VFR Chile registrando el vuelo». No usa el permiso de ubicación en segundo plano.
- **Pantalla encendida, GPX y briefing.** La pantalla se mantiene encendida con keep-awake. El GPX y el briefing se comparten con el menú Compartir de Android.
- **Mapa sin conexión.** Las teselas vistas, hasta 3000, se guardan en el teléfono. En Android no se usa el service worker.
- **Librerías locales.** Leaflet se incluye en la app (`www/vendor/`), así que no depende de unpkg.

### Requisitos

- Node.js 20 o superior y npm.
- [Android Studio](https://developer.android.com/studio) reciente, con su JDK 21 incluido y el Android SDK (API 36).

### Comandos

```bash
npm install          # dependencias (Capacitor, plugins, Leaflet)
npm run android      # copia la web a www/, sincroniza el proyecto android/ y abre Android Studio
npm run sync         # solo copia y sincroniza (después de cambiar js/, css/, data/ o index.html)
npm run assets       # regenera íconos y splash desde assets/logo.png (copia de icons/icon-512.png)
```

`npm run build:web` (lo llaman `sync` y `android`) copia `index.html`, `manifest.webmanifest`, `css/`, `js/`, `data/` e `icons/` a `www/`. También copia Leaflet y el runtime de Capacitor a `www/vendor/`. `www/` no se sube al repositorio.

Los datos de `data/espacio-aereo.js` y `data/pistas.js` llegan a la app Android cuando se vuelve a compilar con `npm run sync`. El workflow diario solo actualiza la web.

### Probar en un teléfono

1. Activa las **opciones de desarrollador** y la **depuración USB** en el teléfono, y conéctalo.
2. Ejecuta `npm run android`. En Android Studio elige el dispositivo y presiona **Run ▶**.

### Generar el APK / AAB firmado

1. En Android Studio: **Build → Generate Signed App Bundle or APK…**
2. Elige **Android App Bundle** (para Google Play) o **APK** (para instalar directo).
3. En **Key store path**, usa **Create new…** la primera vez. Guarda el keystore **fuera de esta carpeta**, por ejemplo en `Documentos/llaves/vfr-chile.jks`. Anota las contraseñas y el alias.
4. Elige la variante **release** y presiona **Create**. El archivo queda en `android/app/release/`.

Respalda el keystore y sus contraseñas en un lugar seguro: sin ellos no podrás publicar actualizaciones de la app en Google Play. **Nunca lo subas al repositorio.** El `.gitignore` excluye `*.jks`, `*.keystore` y `keystore.properties` como protección adicional.

Para cada versión nueva, sube `versionCode` y `versionName` en `android/app/build.gradle`.

## Estructura

```
index.html              Interfaz
css/styles.css          Estilos
js/app.js               Lógica (navegación, meteo, mapa, GPS)
data/aerodromos.js      Base de aeródromos (AIP Chile, 06-11-2026)
seguir.html             Visor público del seguimiento en vivo (solo GitHub Pages)
sw.js                   Service worker (sin conexión y caché de mapas)
manifest.webmanifest    Manifiesto PWA
icons/, screenshots/    Íconos y capturas para la tienda
package.json            Scripts y dependencias de la versión Android
capacitor.config.json   Configuración de Capacitor (appId cl.vfrchile.app)
tools/build-web.mjs     Copia la web a www/ para la app Android
assets/logo.png         Origen de íconos y splash de Android
android/                Proyecto Android Studio (generado por Capacitor)
worker/                 Worker de Cloudflare para el seguimiento en vivo (ver worker/README.md)
_config.yml             Excluye worker/ de GitHub Pages
```

## Actualizar los aeródromos

Los datos provienen del servicio del Mapa Interactivo del IFIS (`https://aipchile.dgac.gob.cl/api/aerodrome`). Para actualizarlos, regenera `data/aerodromos.js` con el mismo formato y sube el cambio. Cambia también `VERSION` en `sw.js` para que los teléfonos descarguen la versión nueva.

## Espacio aéreo y cartas (actualización automática)

`data/espacio-aereo.js` contiene las zonas prohibidas, restringidas y peligrosas (AIP Chile ENR 5.1) y los enlaces a las cartas VAC y rutas visuales (ENR 7). Lo genera `tools/update_airspace.py` leyendo los PDF y las páginas índice de `aipchile.dgac.gob.cl`; la DGAC no publica estos datos en formato estructurado.

- El workflow `.github/workflows/actualizar-aip.yml` lo ejecuta a diario (y a mano desde *Actions → Run workflow*). Si algo cambió, hace commit en `main`.
- La app pide ese archivo a la red primero (`sw.js`), así que los cambios llegan sin subir la versión del service worker.
- Si el formato del PDF cambia tanto que se interpretan pocas zonas, el script falla y no toca los datos existentes.
- Las zonas definidas con arcos, radiales o coordenadas con errores se listan, pero no se dibujan ni se comparan con la ruta (geometría `null`).
- Las áreas terminales (TMA, ENR 2.1) se interpretan en `tools/tma.py`: arcos centrados en las radioayudas de ENR 4.1 y tramos por el límite internacional trazados con datos de Natural Earth (v5.1.2), recortando el territorio de Argentina, Bolivia y Perú. Esos tramos se marcan como aproximados.
- `data/pistas.js` (cabeceras, largo, ancho y superficie de pista) lo genera `tools/update_pistas.py` desde las tablas AD 2 / AD 3 del AIP; lo usa el botón SOS del mapa. Los teléfonos salen del campo de observaciones de `data/aerodromos.js`.
- Ejecución local: `pip install -r tools/requirements.txt && python tools/update_airspace.py`.

### Cartas VAC y ENR 7 georreferenciadas

- `tools/update_cartas.py` descarga los PDF de las cartas VAC y ENR 7 que lista `data/espacio-aereo.js` y busca en cada página de carta las marcas de coordenadas del borde del marco (trazos vectoriales) con sus rótulos. Con ellas ajusta un modelo píxel → lon/lat y reproyecta con GDAL a Web Mercator (WebP con transparencia).
- **Validación.** No publica una carta con error medio de los puntos de control sobre 250 m, ni una cuya escala en x e y difiera más de un 5 %. En las VAC tampoco publica una cuyo símbolo de pista quede a más de 2 km del punto de referencia del aeródromo; ese control solo detecta errores gruesos, porque el símbolo es esquemático.
- **Puntos manuales.** Las cartas cuyos rótulos están dibujados como figuras (no como texto) necesitan puntos manuales en `tools/cartas_gcp.json`. Las que no tienen grilla de coordenadas (p. ej. SCIC, SCIR, SCSD, SCSJ, SCVL) no se pueden georreferenciar desde la carta.
- **En la app.** Capas → «Cartas VAC y rutas visuales» (desactivada por defecto, con opacidad). Se ven desde zoom 9 las que cruzan la vista, bajo la ruta, las zonas y la posición; al tocar una se ve su fecha, AMDT, error estimado y el PDF oficial. La ficha de un aeródromo con VAC tiene «Ver VAC en el mapa» y la lista de cartas, «Ver en el mapa» en las ENR 7. Sin conexión: en la web el service worker guarda las imágenes vistas; en Android se guardan en el caché de la app. Si `cartas.json` no está disponible, quedan los enlaces a los PDF.
- **Publicación.** El workflow `.github/workflows/cartas.yml` corre los lunes y a mano. Publica `cartas.json`, las imágenes y `reporte.md` en la rama huérfana `cartas` (un solo commit con force-push), deja el reporte en el resumen del workflow y las vistas previas sobre OpenStreetMap como artefacto `vistas-previas`.

## Fuentes de datos

- Aeródromos: IFIS / AIP Chile, Dirección General de Aeronáutica Civil.
- METAR / TAF: Dirección Meteorológica de Chile, meteochile.gob.cl (portal METAER).
- Pronóstico y viento en altura: Open-Meteo.
- Mapas: OpenStreetMap, OpenTopoMap.

## Aviso

Herramienta de apoyo. No es una fuente oficial ni reemplaza el AIP vigente, los NOTAM, el briefing meteorológico de la DGAC, las cartas aeronáuticas ni los instrumentos de la aeronave. La altitud y la velocidad del GPS del teléfono son referenciales. El piloto al mando es responsable de verificar toda la información.

##Cambio#
