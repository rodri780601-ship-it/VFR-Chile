# VFR Chile · Planificador de vuelo

App web progresiva (PWA) para planificar vuelos VFR en Chile, orientada a pilotos civiles. Funciona en el navegador del teléfono, se puede instalar y sigue funcionando sin conexión (salvo la meteorología).

## Funciones

- **Mapa** con los 452 aeródromos y helipuertos del AIP Chile, coloreados por tipo (público, privado, militar, helipuerto). Capas OpenStreetMap, topográfica y satélite. METAR del área visible con categoría de vuelo (VFR / MVFR / IFR / LIFR). Mantén presionado el mapa para crear puntos de ruta propios.
- **Plan de vuelo**: origen, puntos intermedios, destino y alternativa. Navlog por tramo con rumbo verdadero, corrección por viento, rumbo magnético, velocidad sobre tierra, tiempos, ETA y combustible. Viento pronosticado en altura (Open-Meteo) según la altitud de crucero. Avisos de combustible, ocaso, aeródromos privados o cerrados. Guardar planes, invertir ruta, compartir briefing y exportar GPX.
- **Meteorología**: METAR y TAF decodificados (Dirección Meteorológica de Chile), pronóstico horario por aeródromo, orto, ocaso y fin del crepúsculo civil. Enlaces a METAR, NOTAM y cámaras de la DGAC.
- **Vuelo**: GPS del teléfono con velocidad sobre tierra, altitud, track, velocidad vertical, distancia, rumbo y ETE al próximo punto, desviación lateral (XTK), distancia y ETA al destino, combustible restante y autonomía estimados, indicador de rumbo, secuencia automática de puntos, "Directo a", aeródromos más cercanos, registro de la traza en GPX y pantalla siempre encendida. Incluye un modo simulación a 10× para practicar en tierra.
- **Aeródromos**: buscador con filtros por tipo, uso y región, orden por cercanía y ficha completa (frecuencias, elevación, horario, administrador, observaciones y enlace al PDF del AIP).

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
sw.js                   Service worker (sin conexión y caché de mapas)
manifest.webmanifest    Manifiesto PWA
icons/, screenshots/    Íconos y capturas para la tienda
package.json            Scripts y dependencias de la versión Android
capacitor.config.json   Configuración de Capacitor (appId cl.vfrchile.app)
tools/build-web.mjs     Copia la web a www/ para la app Android
assets/logo.png         Origen de íconos y splash de Android
android/                Proyecto Android Studio (generado por Capacitor)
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

## Fuentes de datos

- Aeródromos: IFIS / AIP Chile, Dirección General de Aeronáutica Civil.
- METAR / TAF: Dirección Meteorológica de Chile, meteochile.gob.cl (portal METAER).
- Pronóstico y viento en altura: Open-Meteo.
- Mapas: OpenStreetMap, OpenTopoMap.

## Aviso

Herramienta de apoyo. No es una fuente oficial ni reemplaza el AIP vigente, los NOTAM, el briefing meteorológico de la DGAC, las cartas aeronáuticas ni los instrumentos de la aeronave. La altitud y la velocidad del GPS del teléfono son referenciales. El piloto al mando es responsable de verificar toda la información.
