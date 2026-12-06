/* VFR Chile · seguimiento en vivo (Cloudflare Worker + Durable Objects con SQLite).
 * También entrega los NOTAM y aeródromos del IFIS (DGAC) a la app web en /ifis/notam y /ifis/aerodrome
 * (ver «CacheIfis» más abajo).
 *
 * Cada vuelo compartido es un Durable Object «Sesion» con su propia base SQLite:
 *   meta  una fila con los datos de la sesión (JSON) y el SHA-256 del token
 *   pos   una fila por posición, clave primaria t (milisegundos UTC)
 * Una alarma borra todo al expirar. No se usa KV.
 *
 * «Limitador» cuenta las sesiones creadas por IP y por día UTC. Guarda solo un hash de la IP
 * con una sal aleatoria del día; todo se borra al terminar el día.
 */
import { DurableObject } from 'cloudflare:workers';

// ---------- Constantes ----------
const H = 3600e3;
const VIDA_MAX = 12 * H;            // toda sesión expira 12 h después de creada
const VIDA_TRAS_CIERRE = 2 * H;     // y 2 h después de «aterrizado» o «finalizado»
const LOTE_MIN_MS = 5000;           // 1 lote de posiciones cada 5 s por sesión
const LOTE_MAX = 200;               // posiciones por lote
const POS_MAX = 20000;              // posiciones por sesión
const LECTURA_MAX = 2000;           // posiciones por respuesta de GET (si hay más, «mas: true»)
const RUTA_MAX = 60;                // puntos de ruta
const CUERPO_MAX = 64 * 1024;       // bytes por solicitud
const ESTADOS = ['en_vuelo', 'aterrizado', 'finalizado'];

const ALFABETO = '23456789abcdefghjkmnpqrstuvwxyz'; // sin 0/o, 1/l/i
const ID_LARGO = 12;
const ID_RE = /^[2-9a-hjkmnp-z]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const ORIGENES = new Set(['https://rodri780601-ship-it.github.io', 'https://localhost', 'capacitor://localhost']);
const ORIGEN_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

// ---------- Utilidades ----------
const origenPermitido = o => !!o && (ORIGENES.has(o) || ORIGEN_LOCAL.test(o));

function cors(req) {
  const o = req.headers.get('Origin');
  if (!origenPermitido(o)) return {};
  return {
    'Access-Control-Allow-Origin': o,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(req, status, body, extra = {}) {
  const h = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cors(req), ...extra };
  if (body === null) return new Response(null, { status, headers: h });
  h['Content-Type'] = 'application/json; charset=utf-8';
  return new Response(JSON.stringify(body), { status, headers: h });
}

const ERR = {
  no_encontrado: [404, 'Seguimiento no encontrado o expirado.'],
  json_invalido: [400, 'Cuerpo JSON inválido.'],
  datos_invalidos: [400, 'Datos inválidos.'],
  muy_grande: [413, 'Solicitud demasiado grande.'],
  muy_rapido: [429, 'Demasiados envíos seguidos; espera unos segundos.'],
  limite_sesiones: [429, 'Se alcanzó el límite de seguimientos creados. Intenta más tarde.'],
  limite_posiciones: [409, 'La sesión alcanzó el máximo de posiciones.'],
  finalizado: [409, 'El seguimiento ya finalizó.'],
  metodo: [405, 'Método no permitido.'],
  interno: [500, 'Error interno.'],
};
const fallo = (codigo, detalle) => ({ s: ERR[codigo][0], b: { error: codigo, mensaje: ERR[codigo][1], ...(detalle ? { detalle } : {}) } });

function aleatorio(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return b; }

function nuevoId() {
  // muestreo con rechazo para no sesgar el alfabeto de 31 caracteres
  let s = '';
  const lim = 256 - (256 % ALFABETO.length);
  while (s.length < ID_LARGO) for (const x of aleatorio(24)) { if (x < lim && s.length < ID_LARGO) s += ALFABETO[x % ALFABETO.length]; }
  return s;
}

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sha256hex(texto) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto)));
  return [...d].map(x => x.toString(16).padStart(2, '0')).join('');
}

function iguales(a, b) { // comparación en tiempo constante de dos hex de igual largo
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function leerJson(req) {
  const cl = +req.headers.get('Content-Length');
  if (cl > CUERPO_MAX) return { err: 'muy_grande' };
  const txt = await req.text();
  if (txt.length > CUERPO_MAX) return { err: 'muy_grande' };
  if (!txt.trim()) return { v: {} };
  try { const v = JSON.parse(txt); return v && typeof v === 'object' ? { v } : { err: 'json_invalido' }; }
  catch { return { err: 'json_invalido' }; }
}

async function hashToken(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') || '');
  return m && TOKEN_RE.test(m[1]) ? sha256hex(m[1]) : null;
}

// ---------- Validación ----------
const num = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const redondea = (v, d) => { const f = 10 ** d; return Math.round(v * f) / f; };
const texto = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max) : '';

function matricula(v) { return typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) : ''; }

/** Hora (ms UTC) razonable para salida o ETA: entre 1 día antes y 2 días después de ahora. null = sin dato. */
function hora(v, ahora) {
  if (v === null || v === undefined || v === '') return { ok: true, v: null };
  if (!num(v, ahora - 24 * H, ahora + 48 * H)) return { ok: false };
  return { ok: true, v: Math.round(v) };
}

function ruta(v) {
  if (v === null || v === undefined) return { ok: true, v: [] };
  if (!Array.isArray(v) || v.length > RUTA_MAX) return { ok: false };
  const out = [];
  for (const p of v) {
    if (!p || typeof p !== 'object' || !num(p.lat, -90, 90) || !num(p.lon, -180, 180)) return { ok: false };
    out.push({ id: texto(p.id, 16), lat: redondea(p.lat, 5), lon: redondea(p.lon, 5) });
  }
  return { ok: true, v: out };
}

/** Convierte una posición recibida en fila; null si está fuera de rango. */
function posicion(p, desde, hasta) {
  if (!p || typeof p !== 'object') return null;
  if (!num(p.t, desde, hasta) || !num(p.lat, -90, 90) || !num(p.lon, -180, 180)) return null;
  const opc = (v, min, max, d) => v === null || v === undefined ? null : num(v, min, max) ? redondea(v, d) : undefined;
  const alt = opc(p.alt_ft, -2000, 60000, 0), gs = opc(p.gs_kt, 0, 1000, 0), trk = opc(p.trk, 0, 360, 0),
    vs = opc(p.vs_fpm, -20000, 20000, 0), acc = opc(p.acc_m, 0, 100000, 0);
  if ([alt, gs, trk, vs, acc].includes(undefined)) return null;
  return [Math.round(p.t), redondea(p.lat, 6), redondea(p.lon, 6), alt, gs, trk === 360 ? 0 : trk, vs, acc];
}

const filaAPos = r => {
  const o = { t: r.t, lat: r.lat, lon: r.lon };
  if (r.alt !== null) o.alt_ft = r.alt; if (r.gs !== null) o.gs_kt = r.gs; if (r.trk !== null) o.trk = r.trk;
  if (r.vs !== null) o.vs_fpm = r.vs; if (r.acc !== null) o.acc_m = r.acc;
  return o;
};

// ---------- Durable Object: una sesión de seguimiento ----------
export class Sesion extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // No crear tablas aquí: una consulta a un id inexistente no debe dejar almacenamiento.
    this.existe = this.sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").toArray().length > 0;
    this.meta = this.existe ? JSON.parse(this.sql.exec('SELECT datos FROM meta WHERE k = 1').one().datos) : null;
    this.n = null;        // cantidad de posiciones (se cuenta una vez por instancia)
    this.ultLote = 0;     // hora del último lote aceptado (en memoria)
  }

  guardarMeta() { this.sql.exec('UPDATE meta SET datos = ? WHERE k = 1', JSON.stringify(this.meta)); }

  async purgar() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.existe = false; this.meta = null; this.n = 0;
  }

  /** true si la sesión existe y no ha expirado (si expiró, la borra). */
  async vigente() {
    if (!this.existe) return false;
    if (Date.now() >= this.meta.expira) { await this.purgar(); return false; }
    return true;
  }

  async autorizada(th) { return th && (await this.vigente()) && iguales(th, this.meta.tokenHash); }

  cantidad() {
    if (this.n === null) this.n = this.sql.exec('SELECT COUNT(*) AS n FROM pos').one().n;
    return this.n;
  }

  publico() {
    const m = this.meta;
    return { id: m.id, estado: m.estado, matricula: m.matricula, tipo: m.tipo, ruta: m.ruta, salida: m.salida, eta: m.eta,
      creado: m.creado, cierre: m.cierre, expira: m.expira };
  }

  async crear(id, tokenHash, datos) {
    if (this.existe) return { ok: false };
    const ahora = Date.now();
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k INTEGER PRIMARY KEY CHECK (k = 1), datos TEXT NOT NULL)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pos (t INTEGER PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL,
      alt REAL, gs REAL, trk REAL, vs REAL, acc REAL) WITHOUT ROWID`);
    this.meta = { id, tokenHash, creado: ahora, expira: ahora + VIDA_MAX, estado: 'en_vuelo', cierre: null, ...datos };
    this.sql.exec('INSERT INTO meta (k, datos) VALUES (1, ?)', JSON.stringify(this.meta));
    await this.ctx.storage.setAlarm(this.meta.expira);
    this.existe = true; this.n = 0;
    return { ok: true, expira: this.meta.expira };
  }

  async posiciones(th, lista) {
    if (!(await this.autorizada(th))) return fallo('no_encontrado');
    if (this.meta.estado === 'finalizado') return fallo('finalizado');
    const ahora = Date.now();
    const espera = this.ultLote + LOTE_MIN_MS - ahora;
    if (espera > 0) { const r = fallo('muy_rapido'); r.h = { 'Retry-After': String(Math.ceil(espera / 1000)) }; return r; }

    const filas = []; let descartadas = 0;
    const vistos = new Set();
    for (const p of lista) {
      const f = posicion(p, this.meta.creado - H, ahora + 5 * 60e3);
      if (!f) { descartadas++; continue; }
      if (vistos.has(f[0])) continue; // t repetido dentro del mismo lote
      vistos.add(f[0]); filas.push(f);
    }
    filas.sort((a, b) => a[0] - b[0]);
    const n = this.cantidad();
    if (n + filas.length > POS_MAX) return fallo('limite_posiciones', { total: n, maximo: POS_MAX });

    this.ultLote = ahora;
    let nuevas = 0;
    this.ctx.storage.transactionSync(() => {
      for (const f of filas) {
        nuevas += this.sql.exec('INSERT OR IGNORE INTO pos (t, lat, lon, alt, gs, trk, vs, acc) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ...f).rowsWritten > 0 ? 1 : 0;
      }
    });
    this.n = n + nuevas;
    return { s: 200, b: { aceptadas: nuevas, duplicadas: filas.length - nuevas, descartadas, total: this.n, estado: this.meta.estado } };
  }

  async actualizar(th, cambios) {
    if (!(await this.autorizada(th))) return fallo('no_encontrado');
    if (this.meta.estado === 'finalizado') return fallo('finalizado');
    const m = this.meta, ahora = Date.now();
    if ('eta' in cambios) { const e = hora(cambios.eta, ahora); if (!e.ok) return fallo('datos_invalidos', 'eta'); m.eta = e.v; }
    if ('ruta' in cambios) { const r = ruta(cambios.ruta); if (!r.ok) return fallo('datos_invalidos', 'ruta'); m.ruta = r.v; }
    if ('estado' in cambios) {
      if (!ESTADOS.includes(cambios.estado)) return fallo('datos_invalidos', 'estado');
      if (cambios.estado !== m.estado) {
        m.estado = cambios.estado;
        if (m.estado === 'en_vuelo') { m.cierre = null; m.expira = m.creado + VIDA_MAX; }       // p. ej. tras un toque y despegue
        else { m.cierre = ahora; m.expira = Math.min(m.creado + VIDA_MAX, ahora + VIDA_TRAS_CIERRE); }
        await this.ctx.storage.setAlarm(m.expira);
      }
    }
    this.guardarMeta();
    return { s: 200, b: this.publico() };
  }

  async borrar(th) {
    if (!(await this.autorizada(th))) return fallo('no_encontrado');
    await this.purgar();
    return { s: 204, b: null };
  }

  async leer(desde) {
    if (!(await this.vigente())) return fallo('no_encontrado');
    const ult = this.sql.exec('SELECT * FROM pos ORDER BY t DESC LIMIT 1').toArray()[0];
    const filas = this.sql.exec('SELECT * FROM pos WHERE t > ? ORDER BY t LIMIT ?', desde, LECTURA_MAX + 1).toArray();
    const mas = filas.length > LECTURA_MAX; if (mas) filas.length = LECTURA_MAX;
    return { s: 200, b: { ...this.publico(), ahora: Date.now(), total: this.cantidad(), ultima: ult ? filaAPos(ult) : null, pos: filas.map(filaAPos), mas } };
  }

  async alarm() {
    if (this.existe && Date.now() < this.meta.expira) { await this.ctx.storage.setAlarm(this.meta.expira); return; }
    await this.purgar();
  }
}

// ---------- Durable Object: límite de creación de sesiones por IP ----------
// Hay uno por día UTC («lim-AAAA-MM-DD»). Guarda solo el SHA-256 de (sal aleatoria del día + IP) y la hora
// de cada creación; nunca la IP. Una alarma borra todo, sal incluida, al terminar el día.
export class Limitador extends DurableObject {
  async consumir(ip, porHora, porDia, globalDia) {
    const sql = this.ctx.storage.sql, ahora = Date.now();
    if (!sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sal'").toArray().length) {
      sql.exec('CREATE TABLE sal (k INTEGER PRIMARY KEY CHECK (k = 1), v TEXT NOT NULL)');
      sql.exec('CREATE TABLE c (h TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (h, t)) WITHOUT ROWID');
      sql.exec('INSERT INTO sal (k, v) VALUES (1, ?)', b64url(aleatorio(32)));
      const fin = new Date(ahora); fin.setUTCHours(24, 5, 0, 0); // 00:05 UTC del día siguiente
      await this.ctx.storage.setAlarm(fin.getTime());
    }
    const h = (await sha256hex(sql.exec('SELECT v FROM sal').one().v + '|' + ip)).slice(0, 32);
    const g = sql.exec('SELECT COUNT(*) AS n FROM c').one().n;
    const d = sql.exec('SELECT COUNT(*) AS n, SUM(t > ?) AS hr FROM c WHERE h = ?', ahora - H, h).one();
    if (g >= globalDia || d.n >= porDia || (d.hr || 0) >= porHora) return false;
    sql.exec('INSERT OR IGNORE INTO c (h, t) VALUES (?, ?)', h, ahora);
    return true;
  }

  async alarm() { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); }
}

// ---------- Durable Object: caché de la API del IFIS (DGAC) ----------
// La API del IFIS no envía cabeceras CORS, así que la app web la consulta a través de este Worker.
// En *.workers.dev la Cache API no guarda nada; por eso la caché vive en un Durable Object por recurso
// («ifis-notam», «ifis-aerodrome»): la DGAC recibe como máximo una consulta por intervalo, sin importar
// cuántos usuarios haya, y las consultas simultáneas comparten la misma petición en curso.
const IFIS_BASE = 'https://aipchile.dgac.gob.cl/api/';
const IFIS_UA = 'VFR-Chile/1.0 (+https://rodri780601-ship-it.github.io/VFR-Chile/)';
const IFIS_TIMEOUT = 10e3;            // más de 10 s esperando al IFIS = falla
const IFIS_COPIA_MAX = 24 * H;        // la última copia buena se entrega hasta 24 h
const IFIS = {
  notam: {
    ttl: 5 * 60e3,
    // solo los campos que usa js/app.js (IFIS.actualizarNotam); Texto reemplaza a CasillaE si existe
    reducir: l => l.filter(n => n && n.CasillaA).map(n => {
      const o = { Serie: n.Serie, Tipo: n.Tipo, CasillaA: n.CasillaA, CasillaB: n.CasillaB, CasillaC: n.CasillaC, CasillaD: n.CasillaD };
      if (n.Texto) o.Texto = n.Texto; else o.CasillaE = n.CasillaE;
      for (const k in o) if (o[k] === null || o[k] === undefined || o[k] === '') delete o[k];
      return o;
    }),
    minimo: 1,
  },
  aerodrome: {
    ttl: 6 * H,
    // campos que usa apiToAd() en js/app.js
    reducir: l => l.filter(b => b && b.DesignadorOaci).map(b => {
      const o = {};
      for (const k of ['DesignadorOaci', 'DesignadorIata', 'Aerodromo', 'AerodromoTipoId', 'Publico', 'Fir', 'Latitud', 'Longitud',
        'Elevacion', 'HorasOperacion', 'Met', 'ServicioAts', 'Frecuencia', 'FrecuenciaDistintivo', 'FrecuenciaObservacion',
        'ServicioAtsObservacion', 'AipLinkNombre', 'AipLink', 'Observaciones', 'Cerrado', 'Estado']) if (b[k] !== null && b[k] !== undefined) o[k] = b[k];
      return o;
    }),
    minimo: 100,
  },
};

export class CacheIfis extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS copia (k INTEGER PRIMARY KEY CHECK (k = 1), at INTEGER NOT NULL, cuerpo TEXT NOT NULL)');
    this.mem = this.sql.exec('SELECT at, cuerpo FROM copia WHERE k = 1').toArray()[0] || null;
    this.enCurso = null;
  }

  async descargar(recurso) {
    const conf = IFIS[recurso];
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), IFIS_TIMEOUT);
    try {
      const r = await fetch(IFIS_BASE + recurso, {
        method: 'POST', body: '{}', signal: ac.signal,
        headers: { 'User-Agent': IFIS_UA, 'Content-Type': 'application/json', Accept: 'application/json' },
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const datos = await r.json();
      if (!Array.isArray(datos)) throw new Error('respuesta inesperada');
      const lista = conf.reducir(datos);
      if (lista.length < conf.minimo) throw new Error('lista incompleta');
      const copia = { at: Date.now(), cuerpo: JSON.stringify(lista) };
      this.sql.exec('INSERT OR REPLACE INTO copia (k, at, cuerpo) VALUES (1, ?, ?)', copia.at, copia.cuerpo);
      this.mem = copia;
      return copia;
    } finally { clearTimeout(t); }
  }

  /** { cuerpo, at, desactualizado } o { error } si no hay copia utilizable. */
  async obtener(recurso) {
    const conf = IFIS[recurso];
    if (!conf) return { error: 'recurso' };
    const ahora = Date.now();
    if (this.mem && ahora - this.mem.at < conf.ttl) return { cuerpo: this.mem.cuerpo, at: this.mem.at, desactualizado: false };
    const copia = () => this.mem && ahora - this.mem.at < IFIS_COPIA_MAX ? { cuerpo: this.mem.cuerpo, at: this.mem.at, desactualizado: true } : { error: 'ifis' };
    // tras una falla no se reintenta durante 1 minuto: se responde de inmediato con la copia (o el error)
    if (this.pausaHasta && ahora < this.pausaHasta) return copia();
    if (!this.enCurso) this.enCurso = this.descargar(recurso).finally(() => { this.enCurso = null; });
    try {
      const c = await this.enCurso;
      this.pausaHasta = 0;
      return { cuerpo: c.cuerpo, at: c.at, desactualizado: false };
    } catch (e) {
      console.error('ifis', recurso, e && e.message);
      this.pausaHasta = Date.now() + 60e3;
      return copia();
    }
  }
}

async function atenderIfis(req, env, recurso) {
  if (req.method !== 'GET') return json(req, 405, { error: 'metodo', mensaje: 'Método no permitido.' }, { Allow: 'GET, OPTIONS' });
  const r = await env.CACHE_IFIS.get(env.CACHE_IFIS.idFromName('ifis-' + recurso)).obtener(recurso);
  if (r.error) return json(req, 502, { error: 'ifis_no_disponible', mensaje: 'No se pudo consultar el IFIS (DGAC) y no hay una copia reciente.' });
  const h = {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'X-Actualizado': new Date(r.at).toISOString(), 'Access-Control-Expose-Headers': 'X-Actualizado, X-Datos-Desactualizados',
    ...cors(req),
  };
  if (r.desactualizado) h['X-Datos-Desactualizados'] = '1';
  return new Response(r.cuerpo, { status: 200, headers: h });
}

// ---------- Rutas ----------
async function crearSesion(req, env) {
  const ahora = Date.now();
  const { v, err } = await leerJson(req);
  if (err) return fallo(err);
  const r = ruta(v.ruta), sal = hora(v.salida, ahora), eta = hora(v.eta, ahora);
  if (!r.ok) return fallo('datos_invalidos', 'ruta');
  if (!sal.ok) return fallo('datos_invalidos', 'salida');
  if (!eta.ok) return fallo('datos_invalidos', 'eta');
  const datos = { matricula: matricula(v.matricula), tipo: texto(v.tipo, 24), ruta: r.v, salida: sal.v, eta: eta.v };

  const ip = req.headers.get('CF-Connecting-IP') || 'local';
  const lim = env.LIMITADOR.get(env.LIMITADOR.idFromName('lim-' + new Date(ahora).toISOString().slice(0, 10)));
  const ok = await lim.consumir(ip, +env.LIMITE_IP_HORA || 6, +env.LIMITE_IP_DIA || 20, +env.LIMITE_GLOBAL_DIA || 500);
  if (!ok) return fallo('limite_sesiones');

  const token = b64url(aleatorio(32));
  const th = await sha256hex(token);
  for (let i = 0; i < 3; i++) {
    const id = nuevoId();
    const res = await env.SESION.get(env.SESION.idFromName(id)).crear(id, th, datos);
    if (res.ok) return { s: 201, b: { id, token, expira: res.expira } };
  }
  return fallo('interno');
}

async function atender(req, env) {
  const url = new URL(req.url);
  const m = /^\/track(?:\/([^/]+)(\/pos)?)?\/?$/.exec(url.pathname);
  if (!m) return fallo('no_encontrado');
  const [, id, esPos] = m;

  if (!id) return req.method === 'POST' ? crearSesion(req, env) : fallo('metodo');
  if (!ID_RE.test(id)) return fallo('no_encontrado');
  const ses = () => env.SESION.get(env.SESION.idFromName(id));

  if (esPos) {
    if (req.method !== 'POST') return fallo('metodo');
    const th = await hashToken(req); if (!th) return fallo('no_encontrado');
    const { v, err } = await leerJson(req); if (err) return fallo(err);
    const lista = Array.isArray(v) ? v : v.pos;
    if (!Array.isArray(lista) || lista.length === 0) return fallo('datos_invalidos', 'pos');
    if (lista.length > LOTE_MAX) return fallo('muy_grande', { maximo: LOTE_MAX });
    return ses().posiciones(th, lista);
  }

  switch (req.method) {
    case 'GET': {
      const d = url.searchParams.get('desde');
      const desde = d !== null && /^\d{1,15}$/.test(d) ? +d : -1;
      return ses().leer(desde);
    }
    case 'PATCH': {
      const th = await hashToken(req); if (!th) return fallo('no_encontrado');
      const { v, err } = await leerJson(req); if (err) return fallo(err);
      return ses().actualizar(th, v);
    }
    case 'DELETE': {
      const th = await hashToken(req); if (!th) return fallo('no_encontrado');
      return ses().borrar(th);
    }
    default: return fallo('metodo');
  }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return json(req, origenPermitido(req.headers.get('Origin')) ? 204 : 403, null);
    try {
      const mi = /^\/ifis\/(notam|aerodrome)\/?$/.exec(new URL(req.url).pathname);
      if (mi) return await atenderIfis(req, env, mi[1]);
      const r = await atender(req, env);
      return json(req, r.s, r.b, r.h);
    } catch (e) {
      console.error('error', e && e.message);
      const r = fallo('interno');
      return json(req, r.s, r.b);
    }
  },
};
