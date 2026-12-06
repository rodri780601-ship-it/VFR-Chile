# Worker de seguimiento en vivo (Cloudflare)

Recibe las posiciones que envía la app de VFR Chile durante un vuelo y las entrega al visor público `seguir.html`. Es un Worker de Cloudflare en JavaScript (módulo ES) sin dependencias. Cada vuelo compartido es un **Durable Object con SQLite**. No usa KV.

Esta carpeta no se copia a la app Android (`tools/build-web.mjs` no la incluye) ni se publica en GitHub Pages (`_config.yml` la excluye).

## Cómo funciona

- **Sesión.** `POST /track` crea un Durable Object `Sesion` con un `id` público de 12 caracteres y un `token` secreto de 32 bytes.
  - La base SQLite de la sesión tiene dos tablas. `meta` guarda una fila con los datos que envió el piloto y el **SHA-256 del token**; el token mismo no se guarda. `pos` guarda una fila por posición, con `t` como clave primaria, así que un `t` repetido se ignora.
  - Una **alarma** borra todo a las 12 h de la creación, o 2 h después de marcar «aterrizado» o «finalizado», lo que ocurra primero. `DELETE` borra todo de inmediato.
- **Límite por IP.** El Durable Object `Limitador` (uno por día UTC) cuenta las sesiones creadas.
  - Guarda solo `SHA-256(sal aleatoria del día + IP)` y la hora de cada creación; nunca la IP. Al terminar el día, una alarma lo borra todo, sal incluida.
  - Límites por defecto: 6 sesiones por hora y 20 por día por IP, y 500 por día en total. Se cambian en `[vars]` de `wrangler.toml`.
- **Sin registros.** `wrangler.toml` deja `observability` desactivado, para que Cloudflare no guarde registros de solicitudes.

## API

Todas las respuestas son JSON con `Cache-Control: no-store`. Los errores tienen la forma `{"error": "codigo", "mensaje": "…"}`.

| Método y ruta | Autorización | Cuerpo | Respuesta |
|---|---|---|---|
| `POST /track` | — | `{matricula?, tipo?, ruta?: [{id, lat, lon}], salida?, eta?}` | `201 {id, token, expira}` |
| `POST /track/:id/pos` | `Bearer <token>` | `[{t, lat, lon, alt_ft?, gs_kt?, trk?, vs_fpm?, acc_m?}]` (o `{pos: […]}`), de 1 a 200 | `200 {aceptadas, duplicadas, descartadas, total, estado}` |
| `PATCH /track/:id` | `Bearer <token>` | `{eta?, ruta?, estado?}` | `200` con los datos públicos de la sesión |
| `DELETE /track/:id` | `Bearer <token>` | — | `204` |
| `GET /track/:id?desde=<t>` | pública | — | `200 {id, estado, matricula, tipo, ruta, salida, eta, creado, cierre, expira, ahora, total, ultima, pos, mas}` |

- **Horas.** Todas en milisegundos UTC (`Date.now()`). `salida` y `eta` deben quedar entre 1 día antes y 2 días después de ahora; `null` borra el valor.
- **Estados.** `en_vuelo` (inicial), `aterrizado` y `finalizado`. Volver de `aterrizado` a `en_vuelo` (toque y despegue) restaura el plazo de 12 h. Después de `finalizado` no se aceptan más cambios ni posiciones (`409`).
- **Validación de posiciones.**
  - `t` entre 1 h antes de la creación de la sesión y 5 min después de ahora; `lat` entre −90 y 90; `lon` entre −180 y 180.
  - `alt_ft` entre −2000 y 60000; `gs_kt` entre 0 y 1000; `trk` entre 0 y 360; `vs_fpm` entre −20000 y 20000; `acc_m` entre 0 y 100000.
  - Los puntos fuera de rango se cuentan en `descartadas` y el resto del lote se guarda. Se guardan ordenados por `t`.
- **Límites.**
  - 1 lote cada 5 s por sesión: si no, `429` con `Retry-After`.
  - 20 000 posiciones por sesión: si no, `409 limite_posiciones`.
  - 64 KB por solicitud.
- **GET.**
  - Sin `desde`, entrega todas las posiciones; con `desde`, solo las con `t > desde`. Como máximo 2000 por respuesta: si hay más, `mas: true` y se vuelve a pedir con `desde` igual al último `t`.
  - `ultima` es siempre la posición más reciente.
- **Errores genéricos.** Un `id` inexistente, expirado o mal formado y un token incorrecto responden igual: `404 no_encontrado`. Así no se puede averiguar qué sesiones existen.
- **CORS.** Solo para `https://rodri780601-ship-it.github.io`, `https://localhost`, `capacitor://localhost`, `http://localhost:<puerto>` y `http://127.0.0.1:<puerto>`. curl y las apps nativas no envían `Origin`, así que no les afecta.

## NOTAM y aeródromos del IFIS (`/ifis`)

La API del IFIS de la DGAC (`https://aipchile.dgac.gob.cl/api/notam` y `/api/aerodrome`) no envía cabeceras CORS, así que la app web no puede consultarla directo. El Worker la consulta por ella. La app Android sigue consultando el IFIS directo con CapacitorHttp.

| Método y ruta | Respuesta |
|---|---|
| `GET /ifis/notam` | `200` con la lista de NOTAM vigentes (campos `Serie`, `Tipo`, `CasillaA`–`CasillaD` y `Texto`, o `CasillaE` si no hay `Texto`) |
| `GET /ifis/aerodrome` | `200` con la lista de aeródromos (los campos que usa `apiToAd()` en `js/app.js`) |

- **Caché.** La Cache API no guarda nada en `*.workers.dev`, por eso la caché vive en un Durable Object `CacheIfis`, uno por recurso. El IFIS recibe como máximo una consulta cada **5 minutos** para NOTAM y cada **6 horas** para aeródromos, sin importar cuántos usuarios haya. Las consultas simultáneas comparten la misma petición en curso.
- **Si el IFIS falla** o tarda más de 10 s, se entrega la última copia buena (hasta 24 h) con la cabecera `X-Datos-Desactualizados: 1`, y no se reintenta durante 1 minuto. Sin copia, responde `502 {"error": "ifis_no_disponible", …}`.
- **Cabeceras.** `X-Actualizado` trae la hora (ISO 8601, UTC) en que el Worker obtuvo los datos del IFIS. `Access-Control-Expose-Headers` permite leer ambas desde la web.
- **Solo `GET` y `OPTIONS`**, con el mismo CORS restringido de `/track`. No es un proxy abierto: solo consulta esas dos direcciones fijas del IFIS.
- **User-Agent** hacia el IFIS: `VFR-Chile/1.0 (+https://rodri780601-ship-it.github.io/VFR-Chile/)`.
- **Consumo.** Cada consulta a `/ifis/*` es una solicitud al Worker y otra al Durable Object. Renovar la copia escribe 1 fila: como máximo unas 300 filas al día por los NOTAM.

## Límites del plan gratuito de Cloudflare

Consultados en la documentación de Cloudflare (Workers y Durable Objects: *Pricing* y *Limits*) en diciembre de 2026. Revísalos antes de publicar, porque pueden cambiar.

| Recurso | Plan gratuito |
|---|---|
| Durable Objects | Solo con almacenamiento SQLite, el que usa este Worker |
| Solicitudes a Workers | 100 000 por día |
| Solicitudes a Durable Objects | 100 000 por día (incluye alarmas) |
| Duración de Durable Objects | 13 000 GB-s por día |
| Filas leídas (SQLite) | 5 millones por día |
| Filas escritas (SQLite) | 100 000 por día (los borrados y `setAlarm` también cuentan) |
| Almacenamiento | 5 GB en total en la cuenta |
| CPU por solicitud | 10 ms |
| Memoria por instancia | 128 MB |

Los contadores diarios se reinician a las 00:00 UTC. Si se pasa un límite, las solicitudes fallan con error hasta el reinicio; no hay cobro automático. Cuando el Worker falla, la app sigue funcionando y guarda los puntos pendientes.

**Cuánto consume un vuelo de 2 h.** La app guarda 1 punto cada 5 s y envía un lote cada 15 s o más.
- Unas 1500 filas escritas al guardar y otras 1500 al borrar la sesión: alrededor de **3000 filas por vuelo**.
- Unos 500 envíos desde la app, y unas **720 consultas por cada persona** que mira el visor (una cada 10 s).

Con el plan gratuito alcanza para unos 30 vuelos al día con 3 personas mirando cada uno.

## Probar en local

Necesitas Node.js 20 o superior. No hace falta una cuenta de Cloudflare.

```bash
cd worker
npm install
npx wrangler dev          # http://127.0.0.1:8787, con Durable Objects y SQLite simulados en .wrangler/
```

En otra terminal (Git Bash):

```bash
B=http://127.0.0.1:8787

# 1. Crear la sesión (anota id y token)
curl -s -X POST $B/track -H 'Content-Type: application/json' \
  -d '{"matricula":"CC-ABC","tipo":"C172","ruta":[{"id":"SCTB","lat":-33.456,"lon":-70.547},{"id":"SCCH","lat":-36.582,"lon":-72.031}]}'

ID=xxxxxxxxxxxx
TK=el_token_recibido
T=$(node -pe 'Date.now()')

# 2. Enviar posiciones
curl -s -X POST $B/track/$ID/pos -H "Authorization: Bearer $TK" -H 'Content-Type: application/json' \
  -d "[{\"t\":$T,\"lat\":-33.5,\"lon\":-70.6,\"alt_ft\":4500,\"gs_kt\":105,\"trk\":195,\"vs_fpm\":0,\"acc_m\":6}]"

# 3. Leer (público), completo y desde un instante
curl -s $B/track/$ID
curl -s "$B/track/$ID?desde=$T"

# 4. Cambiar ETA y estado
curl -s -X PATCH $B/track/$ID -H "Authorization: Bearer $TK" -H 'Content-Type: application/json' \
  -d "{\"eta\":$((T + 5400000)),\"estado\":\"aterrizado\"}"

# 5. Terminar y borrar
curl -s -X DELETE -w '%{http_code}\n' $B/track/$ID -H "Authorization: Bearer $TK"
curl -s $B/track/$ID      # 404
```

En local, la IP de todas las pruebas es la misma, así que después de 6 creaciones en una hora `POST /track` responde `429`. Para probar con más sesiones, crea `worker/.dev.vars` (no se sube al repositorio) con:

```
LIMITE_IP_HORA=1000
LIMITE_IP_DIA=1000
```

y reinicia `wrangler dev`. Para empezar de cero, borra la carpeta `worker/.wrangler/`.

## Publicar

```bash
cd worker
npx wrangler login        # abre el navegador para autorizar tu cuenta de Cloudflare (gratuita)
npx wrangler deploy
```

- La primera vez, Cloudflare te pide elegir un subdominio `workers.dev`. La URL queda así: `https://vfr-chile-track.<tu-subdominio>.workers.dev`.
- Pon esa URL, sin `/` al final, en `TRACK_API` de `js/app.js` y en `seguir.html`.
- Para revisar el servicio publicado: `curl -s https://vfr-chile-track.<tu-subdominio>.workers.dev/track/zzzzzzzzzzzz` debe responder `404 no_encontrado`, y `curl -s -D - -o /dev/null https://vfr-chile-track.<tu-subdominio>.workers.dev/ifis/notam` debe responder `200` con la cabecera `X-Actualizado`.
- Cada cambio en `src/index.js` o en `wrangler.toml` se publica con `npx wrangler deploy`. **No borres ni cambies las migraciones `v1` y `v2`**: si en el futuro hay que cambiar las clases de los Durable Objects, agrega una migración nueva (`v3`).
- Para ver errores en vivo: `npx wrangler tail`. Muestra los registros solo mientras está abierto; no los guarda.
