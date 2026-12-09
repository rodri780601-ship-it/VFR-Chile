/* VFR Chile — planificador de vuelo VFR para pilotos civiles.
   Datos de aeródromos: IFIS / AIP Chile (DGAC). Meteorología: Dirección Meteorológica de Chile (METAR/TAF) y Open-Meteo.
   Herramienta de apoyo: no reemplaza el AIP vigente, los NOTAM, el briefing oficial ni los instrumentos de la aeronave. */
'use strict';

/* ------------------------------------------------------------------ app nativa (Capacitor, Android)
   En la web (GitHub Pages) window.Capacitor no existe: NATIVO es false y todo sigue igual.
   En Android, www/vendor/capacitor.js (copiado por tools/build-web.mjs) expone registerPlugin. */
const NATIVO = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.registerPlugin);
const CAP = n => window.Capacitor.registerPlugin(n);
const NP = NATIVO ? {
  Geo: CAP('Geolocation'), BgGeo: CAP('BackgroundGeolocation'), Awake: CAP('KeepAwake'), FS: CAP('Filesystem'), Share: CAP('Share'),
  Net: CAP('Network'), Bar: CAP('StatusBar'), Notif: CAP('LocalNotifications'),
  Http: (window.capacitorExports && window.capacitorExports.CapacitorHttp) || CAP('CapacitorHttp')
} : {};
/* Aeródromos actualizados desde la API del IFIS (Android: directo; web: a través del Worker /ifis/aerodrome).
   Si hay copia guardada reemplaza a data/aerodromos.js, que sigue siendo el respaldo. */
const AD_KEY = 'vfrchile.ad';
let AD_IFIS = false;
try {
  const c = JSON.parse(localStorage.getItem(AD_KEY));
  if (c && Array.isArray(c.list) && c.list.length > 100) { window.AERODROMOS = c.list; window.AD_FECHA = c.fecha; AD_IFIS = true; }
} catch (e) { }

/* ------------------------------------------------------------------ utilidades */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const AD = (window.AERODROMOS || []).filter(a => a.i);
const ADX = Object.fromEntries(AD.map(a => [a.i, a]));
const EA = window.ESPACIO_AEREO || null; /* zonas P/R/D y cartas del AIP (data/espacio-aereo.js) */
const R_NM = 3440.065, D2R = Math.PI / 180, R2D = 180 / Math.PI;
const TIPO = { C: 'Civil', M: 'Militar', X: 'Mixto', H: 'Helipuerto' };
const REGIONES = ['Arica y Parinacota', 'Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso', 'Metropolitana', "O'Higgins", 'Maule', 'Ñuble', 'Biobío', 'La Araucanía', 'Los Ríos', 'Los Lagos', 'Aysén', 'Magallanes', 'Heliplataformas (offshore)'];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = x => ((x % 360) + 360) % 360;
const hdg = x => { if (x == null || isNaN(x)) return '—'; const v = Math.round(norm(x)); return String(v === 0 ? 360 : v).padStart(3, '0'); };
const num = (x, d = 0) => (x == null || isNaN(x)) ? '—' : Number(x).toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const hmm = h => { if (h == null || !isFinite(h) || h < 0) return '—'; const m = Math.round(h * 60); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
const hhmm = d => d && !isNaN(d) ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '—'; /* siempre 24 h */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function distNM(a, b) {
  const p1 = a.la * D2R, p2 = b.la * D2R, dp = p2 - p1, dl = (b.lo - a.lo) * D2R;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearing(a, b) {
  const p1 = a.la * D2R, p2 = b.la * D2R, dl = (b.lo - a.lo) * D2R;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return norm(Math.atan2(y, x) * R2D);
}
/* distancia perpendicular de p a la ruta a→b (NM, + = a la derecha) y distancia recorrida a lo largo */
function crossTrack(a, b, p) {
  const d13 = distNM(a, p) / R_NM, t13 = bearing(a, p) * D2R, t12 = bearing(a, b) * D2R;
  const xt = Math.asin(Math.sin(d13) * Math.sin(t13 - t12));
  const at = Math.acos(clamp(Math.cos(d13) / Math.cos(xt), -1, 1));
  return { xtk: xt * R_NM, atk: at * R_NM * Math.sign(Math.cos(t13 - t12) || 1) };
}
function interp(a, b, f) { // punto intermedio aproximado (suficiente para tramos VFR)
  return { la: a.la + (b.la - a.la) * f, lo: a.lo + (b.lo - a.lo) * f };
}
/* triángulo de velocidades: viento "desde" wd a ws kt */
function windTriangle(tc, tas, wd, ws) {
  if (!ws) return { wca: 0, gs: tas };
  const ang = (wd - tc) * D2R;
  const s = clamp(ws * Math.sin(ang) / tas, -1, 1);
  const wca = Math.asin(s);
  const gs = tas * Math.cos(wca) - ws * Math.cos(ang);
  return { wca: wca * R2D, gs };
}

/* Orto / ocaso (algoritmo de suncalc, V. Agafonkin, BSD) */
const SUN = (() => {
  const dayMs = 864e5, J1970 = 2440588, J2000 = 2451545, e = D2R * 23.4397, J0 = 0.0009;
  const toDays = d => d.valueOf() / dayMs - 0.5 + J1970 - J2000;
  const fromJ = j => new Date((j + 0.5 - J1970) * dayMs);
  const M_ = d => D2R * (357.5291 + 0.98560028 * d);
  const L_ = M => M + D2R * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + D2R * 102.9372 + Math.PI;
  const dec = l => Math.asin(Math.sin(e) * Math.sin(l));
  const transit = (ds, M, L) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  return function times(date, lat, lng) {
    const lw = D2R * -lng, phi = D2R * lat, d = toDays(date);
    const n = Math.round(d - J0 - lw / (2 * Math.PI));
    const ds = J0 + lw / (2 * Math.PI) + n;
    const M = M_(ds), L = L_(M), dc = dec(L), Jnoon = transit(ds, M, L);
    const at = h => {
      const c = (Math.sin(h * D2R) - Math.sin(phi) * Math.sin(dc)) / (Math.cos(phi) * Math.cos(dc));
      if (c < -1 || c > 1) return [null, null];
      const w = Math.acos(c);
      const Jset = transit(J0 + (w + lw) / (2 * Math.PI) + n, M, L);
      return [fromJ(Jnoon - (Jset - Jnoon)), fromJ(Jset)];
    };
    const [rise, set] = at(-0.833), [dawn, dusk] = at(-6);
    return { rise, set, dawn, dusk, noon: fromJ(Jnoon) };
  };
})();
function localNoon(d) { const x = new Date(d); x.setHours(12, 0, 0, 0); return x; }

/* ------------------------------------------------------------------ estado */
const LS = 'vfrchile.v1';
const DEF = {
  ac: { reg: '', type: '', tas: 100, ff: 30, unit: 'L', fuel: 140, taxi: 4, res: 45, mvar: 0 },
  plan: { dep: null, wps: [], dest: null, alt: null, cruise: 4500, depTime: '', winds: [] },
  aircraft: [], saved: [], wxAd: 'SCEL', map: { layer: 'osm', H: true, f: { pub: true, pvt: true, mil: true, mix: true, hel: true }, z: { P: true, R: true, D: true, T: true }, view: null }, ok: false
};
let S = load();
function load() {
  try { const s = JSON.parse(localStorage.getItem(LS)); if (s) return deepMerge(structuredClone(DEF), s); } catch (e) { }
  return structuredClone(DEF);
}
function deepMerge(a, b) { for (const k in b) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') deepMerge(a[k], b[k]); else a[k] = b[k]; } return a; }
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { } }, 250); }

/* punto de ruta: {i:'SCEL'} o {n:'Nombre', la, lo} */
function resolve(p) {
  if (!p) return null;
  if (p.i) { const a = ADX[p.i]; return a && a.la != null ? { id: a.i, name: a.n, la: a.la, lo: a.lo, e: a.e, ad: a } : null; }
  return { id: p.n, name: p.n, la: p.la, lo: p.lo, custom: true };
}
function routePts() { const P = S.plan; return [P.dep, ...P.wps, P.dest].map(resolve); }
function routeValid() { const r = routePts(); return r.length >= 2 && r.every(Boolean); }

/* ------------------------------------------------------------------ UI básica */
let toastT;
function toast(msg, ms = 2400) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
function openModal(title, html) { $('#modal-title').textContent = title; $('#modal-body').innerHTML = html; $('#modal').classList.remove('hidden'); return $('#modal-body'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-body').innerHTML = ''; }
$('#modal-close').onclick = closeModal;
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });

function showView(id) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === id));
  $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === id));
  if (id === 'v-mapa' && MAP.map) setTimeout(() => MAP.map.invalidateSize(), 50);
  if (id === 'v-ad') renderAdList();
  if (id === 'v-vuelo') renderNav();
}
$$('.tabbar button').forEach(b => b.onclick = () => showView(b.dataset.view));

let enLinea = navigator.onLine;
function updateNet() { const p = $('#net-pill'); p.textContent = enLinea ? 'En línea' : 'Sin conexión'; p.classList.toggle('off', !enLinea); }
if (NATIVO) {
  const onNet = s => { const antes = enLinea; enLinea = !!s.connected; updateNet(); if (enLinea && !antes) { IFIS.alVolverConexion(); TRK.alVolverConexion(); } };
  NP.Net.getStatus().then(onNet).catch(() => { });
  NP.Net.addListener('networkStatusChange', onNet);
} else {
  const onNet = () => { const antes = enLinea; enLinea = navigator.onLine; updateNet(); if (enLinea && !antes) { IFIS.alVolverConexion(); TRK.alVolverConexion(); } };
  addEventListener('online', onNet); addEventListener('offline', onNet);
}
updateNet();

function adTags(a) {
  let t = '';
  if (a.x) t += '<span class="tag x">CERRADO</span>';
  if (a.t === 'M') t += '<span class="tag mil">MIL</span>'; else if (a.t === 'H') t += '<span class="tag hlp">HLP</span>';
  t += a.p ? '<span class="tag pub">PUB</span>' : '<span class="tag">PVT</span>';
  if (a.m) t += '<span class="tag">METAR</span>';
  return t;
}

/* Selector de aeródromo (modal con búsqueda) */
function pickAerodrome(title, cb, opts = {}) {
  const body = openModal(title, `<div class="search-row"><input id="pk-q" type="search" placeholder="Nombre, OACI o región" autocomplete="off"></div>
    ${opts.allowClear ? '<button id="pk-clear" class="btn small danger" type="button" style="margin-top:8px">Quitar selección</button>' : ''}
    <div id="pk-list" class="list" style="margin-top:10px"></div>`);
  const q = $('#pk-q', body), list = $('#pk-list', body);
  const draw = () => {
    const res = searchAd(q.value, { pos: NAV.pos }).slice(0, 80);
    list.innerHTML = res.map(a => adItem(a)).join('') || '<p class="muted">Sin resultados</p>';
  };
  list.onclick = e => { const it = e.target.closest('[data-icao]'); if (it) { closeModal(); cb({ i: it.dataset.icao }); } };
  if (opts.allowClear) $('#pk-clear', body).onclick = () => { closeModal(); cb(null); };
  q.oninput = draw; draw(); setTimeout(() => q.focus(), 80);
}
function adItem(a, extra = '') {
  const d = NAV.pos && a.la != null ? distNM(NAV.pos, a) : null;
  return `<button class="item" data-icao="${a.i}" type="button"><span class="ic">${a.i}</span>
    <span class="tx"><b>${esc(a.n)}</b><small>${esc(a.r || '')}${a.e != null ? ' · ' + num(a.e) + ' ft' : ''} ${adTags(a)}</small></span>
    <span class="rt">${extra || (d != null ? num(d) + ' NM<br>' + hdg(bearing(NAV.pos, a) - S.ac.mvar) + '°' : '')}</span></button>`;
}
function fold(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
AD.forEach(a => a._s = fold([a.i, a.ia, a.n, a.r, a.ad].join(' ')));
function searchAd(q, o = {}) {
  const terms = fold(q).split(/\s+/).filter(Boolean);
  let r = AD.filter(a => terms.every(t => a._s.includes(t)));
  if (o.type) r = r.filter(a => a.t === o.type);
  if (o.use !== undefined && o.use !== '') r = r.filter(a => String(a.p) === o.use);
  if (o.reg) r = r.filter(a => a.r === o.reg);
  const Q = fold(q).trim();
  if (o.near && o.pos) r.sort((a, b) => (a.la == null) - (b.la == null) || distNM(o.pos, a) - distNM(o.pos, b));
  else r.sort((a, b) => (b.i.toLowerCase() === Q) - (a.i.toLowerCase() === Q) || (a.x || 0) - (b.x || 0) || (a.t === 'H') - (b.t === 'H') || a.n.localeCompare(b.n, 'es'));
  return r;
}

/* Ficha de aeródromo */
/* Consulta de NOTAM vigentes del aeródromo en IFIS (DGAC) */
const notamUrl = icao => `https://aipchile.dgac.gob.cl/notam?aerodromo_sel=aerodromo&amp;designador=${encodeURIComponent(icao)}&amp;metodo=aerodromo&amp;boton=Consultar`;
function showAd(icao) {
  const a = ADX[icao]; if (!a) return;
  const sun = a.la != null ? SUN(localNoon(new Date()), a.la, a.lo) : null;
  const d = NAV.pos && a.la != null ? distNM(NAV.pos, a) : null;
  const body = openModal(`${a.i} · ${a.n}`, `
    <div>${adTags(a)}</div>
    <div class="kv">
      <span>Tipo</span><b>${TIPO[a.t] || a.t}${a.us ? ' · uso ' + esc(a.us) : ''}</b>
      <span>Región</span><b>${esc(a.r || '—')}</b>
      ${a.ad ? `<span>Administra</span><b>${esc(a.ad)}</b>` : ''}
      <span>Elevación</span><b>${a.e != null ? num(a.e) + ' ft' : '—'}${a.et ? ' <small class="muted">(' + esc(a.et) + ')</small>' : ''}</b>
      <span>Coordenadas</span><b>${a.la != null ? fmtCoord(a.la, 'S', 'N') + ' ' + fmtCoord(a.lo, 'W', 'E') : '—'}</b>
      <span>Horario</span><b>${esc(a.h || '—')}</b>
      ${a.q ? `<span>Frecuencia</span><b>${esc(a.q)}${a.qd ? ' · ' + esc(a.qd) : ''}</b>` : ''}
      ${a.qo ? `<span>Obs. frec.</span><b>${esc(a.qo)}</b>` : ''}
      ${a.so ? `<span>ATS</span><b>${esc(a.so)}</b>` : ''}
      <span>Iluminación</span><b>${a.l ? 'Sí' : 'No'}</b>
      <span>FIR</span><b>${esc(a.f || '—')}</b>
      ${sun && sun.rise ? `<span>Sol hoy</span><b>Orto ${hhmm(sun.rise)} · Ocaso ${hhmm(sun.set)} · Fin crep. ${hhmm(sun.dusk)}</b>` : ''}
      ${d != null ? `<span>Desde mi posición</span><b>${num(d, 1)} NM · ${hdg(bearing(NAV.pos, a) - S.ac.mvar)}° M</b>` : ''}
    </div>
    ${a.o ? `<div class="obs">${esc(a.o)}</div>` : ''}
    <div class="btn-grid" style="margin-top:12px">
      <button class="btn" data-a="dep" type="button">Origen</button>
      <button class="btn primary" data-a="dest" type="button">Destino</button>
      <button class="btn" data-a="wp" type="button">+ Punto de ruta</button>
      <button class="btn" data-a="alt" type="button">Alternativa</button>
      <button class="btn" data-a="map" type="button">Ver en mapa</button>
      ${a.m ? '<button class="btn" data-a="wx" type="button">METAR / TAF</button>' : '<button class="btn" data-a="fc" type="button">Pronóstico</button>'}
      <button class="btn warn" data-a="direct" type="button">Directo a</button>
      ${IFIS.usable() ? `<button class="btn" data-a="notam" type="button">${esc(notamLabel(a.i))}</button>` : `<a class="btn" href="${notamUrl(a.i)}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none;color:inherit">NOTAM (IFIS)</a>`}
      ${a.u ? `<a class="btn" href="${esc(a.u)}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none;color:inherit">Ficha AIP (PDF)</a>` : ''}
      ${EA && EA.cartas && EA.cartas.vac[a.i] ? `<a class="btn" href="${esc(EA.cartas.vac[a.i])}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none;color:inherit">Carta visual VAC (PDF)</a>` : ''}
      ${CARTAS.porOaci(a.i).length ? '<button class="btn" data-a="vac" type="button">Ver VAC en el mapa</button>' : ''}
    </div>
    <p class="note">${AD_IFIS ? 'Datos del IFIS (DGAC) al' : 'Datos AIP al'} ${esc(window.AD_FECHA || '')}. Revisa NOTAM y la publicación vigente antes de operar.${IFIS.usable() ? '' : ' Los NOTAM no se pudieron cargar en la app: el botón abre el IFIS.'}</p>`);
  body.onclick = e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const act = b.dataset.a; closeModal();
    if (act === 'notam') showNotam(a.i);
    else if (act === 'map') { showView('v-mapa'); MAP.focus(a); }
    else if (act === 'vac') CARTAS.ver(CARTAS.porOaci(a.i)[0]);
    else if (act === 'wx') { showView('v-meteo'); $('#wx-ids').value = a.i; loadMetar([a.i]); }
    else if (act === 'fc') { S.wxAd = a.i; save(); renderPickers(); showView('v-meteo'); loadForecast(); }
    else if (act === 'direct') { directTo({ i: a.i }); }
    else setRoutePoint(act, { i: a.i });
  };
}
function fmtCoord(v, neg, pos) { const h = v < 0 ? neg : pos; v = Math.abs(v); const d = Math.floor(v), m = (v - d) * 60; return `${d}°${m.toFixed(2).padStart(5, '0')}'${h}`; }

function setRoutePoint(role, p) {
  const P = S.plan;
  if (role === 'wp') { P.wps.push(p); toast('Punto agregado a la ruta'); }
  else { P[role] = p; toast({ dep: 'Origen', dest: 'Destino', alt: 'Alternativa' }[role] + ': ' + (p.i || p.n)); }
  planChanged();
}

/* ------------------------------------------------------------------ PLAN */
function pickerHtml(p, ph) {
  const r = resolve(p);
  if (!r) return `<span class="pk-main"><b>${ph}</b></span><span>›</span>`;
  const a = r.ad;
  return `<span class="pk-main"><b>${esc(r.id)}${a ? ' · ' + esc(a.n) : ''}</b><small>${a ? esc(a.r || '') + (a.e != null ? ' · ' + num(a.e) + ' ft' : '') : fmtCoord(r.la, 'S', 'N') + ' ' + fmtCoord(r.lo, 'W', 'E')}</small></span><span>›</span>`;
}
function renderPickers() {
  $$('.picker[data-role]').forEach(b => {
    const role = b.dataset.role;
    const p = role === 'wxad' ? { i: S.wxAd } : S.plan[role];
    b.innerHTML = pickerHtml(p, role === 'alt' ? 'Opcional' : 'Elegir aeródromo');
    b.classList.toggle('empty', !p);
  });
}
$$('.picker[data-role]').forEach(b => b.onclick = () => {
  const role = b.dataset.role;
  const title = { dep: 'Aeródromo de origen', dest: 'Aeródromo de destino', alt: 'Aeródromo alternativo', wxad: 'Pronóstico para…' }[role];
  pickAerodrome(title, p => {
    if (role === 'wxad') { if (p) { S.wxAd = p.i; save(); renderPickers(); loadForecast(); } return; }
    S.plan[role] = p; planChanged();
  }, { allowClear: role === 'alt' });
});

function renderWps() {
  $('#wp-list').innerHTML = S.plan.wps.map((p, i) => `<div class="field"><label>Punto ${i + 1}</label><div class="wp-row">
    <button class="picker" data-wp="${i}" type="button">${pickerHtml(p, 'Elegir')}</button>
    <button class="mini" data-up="${i}" type="button" aria-label="Subir">↑</button>
    <button class="mini" data-del="${i}" type="button" aria-label="Quitar">✕</button></div></div>`).join('');
}
$('#wp-list').onclick = e => {
  const t = e.target.closest('button'); if (!t) return;
  const W = S.plan.wps;
  if (t.dataset.wp) { const i = +t.dataset.wp; if (W[i].i) pickAerodrome('Cambiar punto ' + (i + 1), p => { if (p) { W[i] = p; planChanged(); } }); else toast('Punto creado en el mapa'); }
  else if (t.dataset.up) { const i = +t.dataset.up; if (i > 0) { [W[i - 1], W[i]] = [W[i], W[i - 1]]; planChanged(); } }
  else if (t.dataset.del) { W.splice(+t.dataset.del, 1); planChanged(); }
};
$('#add-wp').onclick = () => pickAerodrome('Agregar punto intermedio', p => { if (p) { S.plan.wps.push(p); planChanged(); } });

const acFields = { 'ac-reg': 'reg', 'ac-type': 'type', 'ac-tas': 'tas', 'ac-ff': 'ff', 'ac-unit': 'unit', 'ac-fuel': 'fuel', 'ac-taxi': 'taxi', 'ac-res': 'res', 'ac-var': 'mvar' };
function fillForm() {
  for (const [id, k] of Object.entries(acFields)) $('#' + id).value = S.ac[k] ?? '';
  $('#p-cruise').value = S.plan.cruise || '';
  if (!S.plan.depTime) S.plan.depTime = defaultDep();
  $('#p-dep-d').value = S.plan.depTime.slice(0, 10); $('#p-dep-t').value = S.plan.depTime.slice(11, 16); $('#p-dep-t').classList.remove('bad');
  renderDepUtc();
}
function defaultDep() { const d = new Date(Date.now() + 3600e3); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); return toLocalInput(d); }
function toLocalInput(d) { const z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; }
for (const [id, k] of Object.entries(acFields)) $('#' + id).addEventListener('input', e => {
  const v = e.target.value; S.ac[k] = (e.target.type === 'number') ? (v === '' ? 0 : parseFloat(v)) : v; save(); renderNavlog(); renderNav();
});
/* Aeronaves guardadas: crear, cargar y eliminar perfiles (matrícula, TAS, consumo, combustible…) */
const AC_FORM = [
  ['reg', 'Matrícula', 'text', 'CC-XXX'], ['type', 'Tipo', 'text', 'C172'], ['tas', 'TAS crucero (kt)', 'number'], ['ff', 'Consumo por hora', 'number'],
  ['unit', 'Unidad', 'select'], ['fuel', 'Combustible a bordo', 'number'], ['taxi', 'Rodaje / arranque', 'number'], ['res', 'Reserva (min)', 'number'],
  ['mvar', 'Variación magnética (° E +, W −)', 'number']
];
function acLabel(ac) { return [ac.reg, ac.type].filter(Boolean).join(' · ') || 'Aeronave sin nombre'; }
$('#ac-add').onclick = () => {
  const cur = S.ac;
  const body = openModal('Agregar aeronave', `<p class="note" style="margin-top:0">Se guarda en este dispositivo y queda cargada en el plan actual.</p>
    <div class="grid2">${AC_FORM.map(([k, lab, type, ph]) => `<div class="field"><label for="nac-${k}">${lab}</label>${type === 'select'
      ? `<select id="nac-${k}"><option value="L">Litros</option><option value="gal">Galones US</option></select>`
      : `<input id="nac-${k}" type="${type}" ${type === 'number' ? 'inputmode="decimal" step="any"' : 'autocapitalize="characters"'} ${ph ? `placeholder="${ph}"` : ''}>`}</div>`).join('')}</div>
    <div class="btn-grid" style="grid-template-columns:1fr 1fr;margin-top:6px"><button id="nac-save" class="btn primary" type="button">Guardar aeronave</button><button id="nac-cancel" class="btn" type="button">Cancelar</button></div>`);
  AC_FORM.forEach(([k]) => { $('#nac-' + k, body).value = cur[k] ?? ''; });
  $('#nac-cancel', body).onclick = closeModal;
  $('#nac-save', body).onclick = () => {
    const ac = {};
    AC_FORM.forEach(([k, , type]) => { const v = $('#nac-' + k, body).value; ac[k] = type === 'number' ? (v === '' ? 0 : parseFloat(v)) : v.trim(); });
    if (!ac.reg && !ac.type) return toast('Indica al menos matrícula o tipo');
    const i = S.aircraft.findIndex(a => a.reg.toLowerCase() === ac.reg.toLowerCase() && a.type.toLowerCase() === ac.type.toLowerCase());
    if (i >= 0) { if (!confirm(`Ya existe ${acLabel(ac)}. ¿Reemplazar sus datos?`)) return; S.aircraft[i] = ac; } else S.aircraft.push(ac);
    S.ac = { ...S.ac, ...ac }; save(); fillForm(); renderNavlog(); renderNav(); closeModal(); toast('Aeronave guardada: ' + acLabel(ac));
  };
};
$('#ac-load').onclick = () => {
  if (!S.aircraft.length) return toast('Aún no hay aeronaves guardadas: usa "Agregar aeronave"');
  const draw = () => S.aircraft.map((a, i) => `<div class="item" data-ac="${i}"><span class="tx"><b>${esc(acLabel(a))}</b><small>TAS ${num(a.tas)} kt · ${num(a.ff, 1)} ${a.unit}/h · ${num(a.fuel)} ${a.unit} a bordo · reserva ${num(a.res)} min</small></span><button class="mini" data-del="${i}" type="button" aria-label="Eliminar">✕</button></div>`).join('');
  const body = openModal('Cargar aeronave', `<div id="ac-list" class="list">${draw()}</div>`);
  body.onclick = e => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation(); const a = S.aircraft[+del.dataset.del];
      if (!confirm(`¿Eliminar ${acLabel(a)} de las aeronaves guardadas?`)) return;
      S.aircraft.splice(+del.dataset.del, 1); save();
      if (!S.aircraft.length) return closeModal();
      $('#ac-list', body).innerHTML = draw(); return;
    }
    const it = e.target.closest('[data-ac]'); if (!it) return;
    const a = S.aircraft[+it.dataset.ac]; S.ac = { ...S.ac, ...a }; save(); fillForm(); renderNavlog(); renderNav(); closeModal(); toast('Aeronave cargada: ' + acLabel(a));
  };
};
$('#p-cruise').oninput = e => { S.plan.cruise = parseFloat(e.target.value) || 0; save(); renderNavlog(); };
/* Hora de salida en formato 24 h (campo de texto HH:MM: no depende del idioma del teléfono, que podría mostrar AM/PM) */
function depChanged() {
  const ti = $('#p-dep-t'), date = $('#p-dep-d').value;
  let t = ti.value.replace(/[^\d:]/g, '');
  if (/^\d{4}$/.test(t)) t = t.replace(/^(\d\d)(\d\d)$/, '$1:$2');
  else if (/^\d:\d\d$/.test(t)) t = '0' + t;
  const ok = /^([01]\d|2[0-3]):[0-5]\d$/.test(t) && /^\d{4}-\d\d-\d\d$/.test(date);
  ti.classList.toggle('bad', !ok && ti.value.length >= 4);
  if (!ok) return;
  if (ti.value !== t && document.activeElement !== ti) ti.value = t;
  S.plan.depTime = `${date}T${t}`; save(); renderDepUtc(); renderNavlog();
}
$('#p-dep-d').onchange = depChanged;
$('#p-dep-t').oninput = depChanged;
$('#p-dep-t').onblur = () => { depChanged(); if (!$('#p-dep-t').classList.contains('bad')) $('#p-dep-t').value = S.plan.depTime.slice(11, 16); };
/* Salida en hora local y UTC (Z), con el huso del teléfono (incluye horario de verano/invierno) */
function renderDepUtc() {
  const el = $('#p-dep-utc'), d = S.plan.depTime ? new Date(S.plan.depTime) : null;
  if (!el) return;
  if (!d || isNaN(d)) { el.textContent = ''; return; }
  const z = n => String(n).padStart(2, '0'), off = -d.getTimezoneOffset();
  const huso = 'UTC' + (off >= 0 ? '+' : '−') + Math.floor(Math.abs(off) / 60) + (Math.abs(off) % 60 ? ':' + z(Math.abs(off) % 60) : '');
  const utcDay = d.getUTCDate() !== d.getDate() ? ` (${z(d.getUTCDate())}/${z(d.getUTCMonth() + 1)})` : '';
  el.textContent = `Local ${z(d.getHours())}:${z(d.getMinutes())} (${huso}) · UTC ${z(d.getUTCHours())}${z(d.getUTCMinutes())}Z${utcDay}`;
}

function planChanged() {
  const n = Math.max(0, routePts().length - 1);
  S.plan.winds = Array.from({ length: n }, (_, i) => S.plan.winds[i] || null);
  save(); renderPickers(); renderWps(); renderNavlog(); MAP.drawRoute(); if (NAV.on) NAV.loadRoute(); renderNav();
}

function parseWind(s) {
  const m = String(s || '').trim().match(/^(\d{1,3})\s*[\/ ]\s*(\d{1,3})$/);
  if (!m) return null; return { d: norm(+m[1]), s: +m[2] };
}
function computePlan() {
  if (!routeValid()) return null;
  const pts = routePts(), ac = S.ac, P = S.plan;
  const tas = +ac.tas || 0, ff = +ac.ff || 0;
  const t0 = P.depTime ? new Date(P.depTime) : new Date();
  let cum = 0, cumD = 0, legs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], d = distNM(a, b), tc = bearing(a, b);
    const w = P.winds[i];
    const wt = tas > 0 ? windTriangle(tc, tas, w ? w.d : 0, w ? w.s : 0) : { wca: 0, gs: 0 };
    const gs = wt.gs, ete = gs > 0 ? d / gs : NaN;
    cum += ete; cumD += d;
    legs.push({ a, b, d, tc, w, wca: wt.wca, th: tc + wt.wca, mh: tc + wt.wca - (+ac.mvar || 0), gs, ete, fuel: ete * ff, cumD, eta: new Date(t0.getTime() + cum * 3600e3) });
  }
  const trip = legs.reduce((s, l) => s + l.fuel, 0);
  let altLeg = null;
  const alt = resolve(P.alt);
  if (alt) { const last = pts[pts.length - 1]; const d = distNM(last, alt); const tc = bearing(last, alt); const wt = tas > 0 ? windTriangle(tc, tas, 0, 0) : { gs: 0 }; altLeg = { d, tc, mh: tc - (+ac.mvar || 0), ete: wt.gs > 0 ? d / wt.gs : NaN }; altLeg.fuel = altLeg.ete * ff; }
  const reserve = ff * (+ac.res || 0) / 60, taxi = +ac.taxi || 0;
  const required = trip + taxi + reserve + (altLeg ? altLeg.fuel : 0);
  return { pts, legs, dist: cumD, ete: cum, trip, taxi, reserve, altLeg, required, fuel: +ac.fuel || 0, t0, eta: new Date(t0.getTime() + cum * 3600e3) };
}

/* Niveles de crucero VFR — AIP Chile ENR 1.7-3 (tabla de niveles por derrota magnética) y ENR 1.2 punto 7:
   sobre 900 m (3.000 ft) del terreno o agua, el vuelo VFR horizontal va al nivel que corresponde a su curso magnético.
   Derrota 030°–209°: impares + 500 ft (3.500, 5.500 … 19.500).  Derrota 210°–029°: pares + 500 ft (4.500, 6.500 … 18.500). */
function vfrLevelsFor(mc) {
  const odd = mc >= 30 && mc < 210, out = [];
  for (let f = odd ? 3500 : 4500; f <= 19500; f += 2000) out.push(f);
  return { odd, list: out, rango: odd ? '030°–209°' : '210°–029°', tipo: odd ? 'impares + 500 ft (3.500, 5.500, 7.500…)' : 'pares + 500 ft (4.500, 6.500, 8.500…)' };
}
function vfrLevel(l, i, cr, terr) {
  const mc = norm(l.tc - (+S.ac.mvar || 0)), L = vfrLevelsFor(mc);
  const tl = terr && terr.legs[i], ground = tl ? tl.max : Math.max(l.a.e || 0, l.b.e || 0);
  const min = tl ? tl.msa : 0;
  const cands = L.list.filter(f => f >= min);
  let sug = null;
  if (cands.length) sug = cr ? cands.reduce((b, f) => Math.abs(f - cr) < Math.abs(b - cr) || (Math.abs(f - cr) === Math.abs(b - cr) && f > b) ? f : b) : cands[0];
  const valid = L.list.includes(cr), aplica = cr > ground + 3000;
  return { mc, ...L, sug, valid, aplica, ground, min, terrOk: !!tl };
}
function renderNavlog() {
  const c = computePlan(), u = S.ac.unit;
  const sum = $('#route-sum');
  if (!c) { $('#navlog').innerHTML = '<p class="muted">Elige origen y destino para calcular el navlog.</p>'; $('#totals').innerHTML = ''; $('#warnings').innerHTML = ''; sum.textContent = ''; renderTerr(null); return; }
  sum.textContent = `${num(c.dist)} NM · ${hmm(c.ete)}`;
  const crz = +S.plan.cruise || 0, terr = TERR.get(c.pts), lv = c.legs.map((l, i) => vfrLevel(l, i, crz, terr));
  $('#navlog').innerHTML = `<div class="tbl-wrap"><table class="navlog"><thead><tr>
    <th>Tramo</th><th>TC</th><th>Dist</th><th>Viento °/kt</th><th>WCA</th><th>MH</th><th>GS</th><th>ETE</th><th>ETA</th><th>Comb.</th><th>Nivel VFR</th></tr></thead><tbody>
    ${c.legs.map((l, i) => `<tr><td><b>${esc(l.a.id)}</b> → <b>${esc(l.b.id)}</b></td><td>${hdg(l.tc)}</td><td>${num(l.d, 1)}</td>
      <td><input class="wind" data-leg="${i}" inputmode="numeric" placeholder="DDD/VV" value="${l.w ? String(Math.round(l.w.d)).padStart(3, '0') + '/' + Math.round(l.w.s) : ''}"></td>
      <td>${l.wca ? (l.wca > 0 ? '+' : '') + num(l.wca) + '°' : '0°'}</td><td class="hdg">${hdg(l.mh)}</td><td>${num(l.gs)}</td><td>${hmm(l.ete)}</td><td>${hhmm(l.eta)}</td><td>${num(l.fuel, 1)}</td><td class="lvl ${lv[i].valid ? 'ok' : lv[i].aplica ? 'bad' : ''}" title="Curso ${hdg(lv[i].mc)}° M · niveles ${lv[i].tipo}">${lv[i].sug ? num(lv[i].sug) : '—'}${lv[i].valid ? ' ✓' : lv[i].aplica ? ' ⚠' : ''}</td></tr>`).join('')}
    ${c.altLeg ? `<tr><td class="muted">Alt. → <b>${esc(resolve(S.plan.alt).id)}</b></td><td>${hdg(c.altLeg.tc)}</td><td>${num(c.altLeg.d, 1)}</td><td class="muted">s/viento</td><td></td><td class="hdg">${hdg(c.altLeg.mh)}</td><td>${num(S.ac.tas)}</td><td>${hmm(c.altLeg.ete)}</td><td></td><td>${num(c.altLeg.fuel, 1)}</td><td></td></tr>` : ''}
    </tbody></table></div>
    <p class="note">TC rumbo verdadero · WCA corrección por viento · MH rumbo magnético a volar · GS velocidad sobre tierra (kt) · viento en formato "desde/velocidad", ej. 230/15.<br>Nivel VFR: nivel sugerido según el curso magnético del tramo (AIP ENR 1.7-3: 030°–209° impares + 500 ft, 210°–029° pares + 500 ft), obligatorio sobre 3.000 ft del terreno (ENR 1.2). ✓ tu crucero corresponde · ⚠ no corresponde.${terr ? '' : ' Calcula la altitud mínima para que la sugerencia considere el relieve.'}</p>${(() => { const u = [...new Set(lv.map(x => x.sug))]; return u.length === 1 && u[0] && u[0] !== crz ? `<div class="alert warn" style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span>Nivel VFR sugerido para toda la ruta: <b>${num(u[0])} ft</b></span><button id="lvl-apply" class="btn small" type="button">Usar</button></div>` : ''; })()}`;
  const la = $('#lvl-apply'); if (la) la.onclick = () => { const u = lv[0].sug; S.plan.cruise = u; $('#p-cruise').value = u; save(); renderNavlog(); toast('Crucero: ' + num(u) + ' ft'); };
  $$('#navlog input.wind').forEach(inp => inp.onchange = () => {
    const i = +inp.dataset.leg, w = inp.value.trim() ? parseWind(inp.value) : null;
    if (inp.value.trim() && !w) { toast('Formato de viento: 230/15'); return; }
    S.plan.winds[i] = w; save(); renderNavlog();
  });
  const marg = c.fuel - c.required, endur = S.ac.ff > 0 ? (c.fuel - c.taxi) / S.ac.ff : NaN;
  $('#totals').innerHTML = `<div class="totals">
    <div class="stat"><span>Distancia</span><b>${num(c.dist)} NM</b></div>
    <div class="stat"><span>Tiempo en ruta</span><b>${hmm(c.ete)}</b></div>
    <div class="stat"><span>ETA destino</span><b>${hhmm(c.eta)}</b></div>
    <div class="stat"><span>Comb. ruta</span><b>${num(c.trip, 1)} ${u}</b></div>
    <div class="stat"><span>Requerido*</span><b>${num(c.required, 1)} ${u}</b></div>
    <div class="stat"><span>Autonomía</span><b>${hmm(endur)}</b></div></div>
    <p class="note">*Requerido = ruta + rodaje (${num(c.taxi, 1)}) + ${c.altLeg ? 'alternativa (' + num(c.altLeg.fuel, 1) + ') + ' : ''}reserva ${S.ac.res} min (${num(c.reserve, 1)} ${u}).</p>`;
  const W = [];
  if (c.legs.some(l => !(l.gs > 0))) W.push(['bad', 'La velocidad sobre tierra es nula o negativa en algún tramo: revisa TAS y viento.']);
  if (marg < 0) W.push(['bad', `Combustible insuficiente: faltan ${num(-marg, 1)} ${u}.`]);
  else W.push(['ok', `Margen de combustible sobre lo requerido: ${num(marg, 1)} ${u}.`]);
  const dest = c.pts[c.pts.length - 1];
  const sun = SUN(localNoon(c.eta), dest.la, dest.lo);
  const sun0 = SUN(localNoon(c.t0), c.pts[0].la, c.pts[0].lo);
  if (sun0.rise && (c.t0 < sun0.rise || c.t0 > sun0.set)) W.push(['bad', `La salida (${hhmm(c.t0)}) es de noche en ${c.pts[0].id}: orto ${hhmm(sun0.rise)}, ocaso ${hhmm(sun0.set)}.`]);
  if (sun.set) {
    const left = (sun.set - c.eta) / 60000;
    if (c.eta < sun.rise) W.push(['bad', `ETA ${hhmm(c.eta)} es anterior al orto en ${dest.id} (${hhmm(sun.rise)}).`]);
    else if (left < 0) W.push(['bad', `ETA ${hhmm(c.eta)} es posterior al ocaso en ${dest.id} (${hhmm(sun.set)}). Verifica si el aeródromo y tu habilitación permiten operación nocturna.`]);
    else if (left < 30) W.push(['warn', `Llegas ${Math.round(left)} min antes del ocaso en ${dest.id} (${hhmm(sun.set)}).`]);
    else W.push(['ok', `Ocaso en ${dest.id}: ${hhmm(sun.set)} (fin crepúsculo civil ${hhmm(sun.dusk)}).`]);
  }
  c.pts.forEach(p => { if (p.ad && p.ad.x) W.push(['bad', `${p.id} figura como CERRADO en el AIP.`]); if (p.ad && !p.ad.p) W.push(['warn', `${p.id} es de uso privado: requiere autorización del administrador${p.ad.ad ? ' (' + p.ad.ad + ')' : ''}.`]); });
  const cr = +S.plan.cruise || 0, maxE = Math.max(...c.pts.map(p => p.e || 0));
  if (cr && cr < maxE + 1000) W.push(['warn', `La altitud de crucero (${num(cr)} ft) es baja respecto de la elevación de los aeródromos de la ruta (${num(maxE)} ft). Revisa el terreno en la carta.`]);
  lv.forEach((x, i) => {
    const l = c.legs[i], tramo = `${l.a.id} → ${l.b.id} (curso ${hdg(x.mc)}° M)`;
    if (cr && x.aplica && !x.valid) W.push(['warn', `Tramo ${tramo}: según el AIP (ENR 1.7-3) la derrota ${x.rango} usa niveles VFR ${x.tipo}. Tu crucero de ${num(cr)} ft no corresponde${x.sug ? `; sugerido ${num(x.sug)} ft` : ''}${x.terrOk && x.sug && x.sug > cr ? ' (considera la altitud mínima del tramo)' : ''}.`]);
    else if (cr && !x.aplica && !x.valid) W.push(['ok', `Tramo ${tramo}: a ${num(cr)} ft vas a menos de 3.000 ft sobre el terreno, donde la regla de niveles no es obligatoria (ENR 1.2). Si subes, usa ${x.tipo.split(' (')[0]}.`]);
  });
  if (lv.length > 1 && lv.some(x => x.odd) && lv.some(x => !x.odd)) W.push(['warn', `La ruta cambia de semicírculo (${lv.map((x, i) => c.legs[i].b.id + ': ' + (x.odd ? 'impar' : 'par')).join(', ')}): ajusta el nivel de crucero en cada tramo.`]);
  if (cr > 19500) W.push(['bad', `Sobre FL195 el espacio aéreo es clase A: no se permite vuelo VFR.`]);
  zoneWarnings(c.pts, cr).forEach(w => W.push(w));
  $('#warnings').innerHTML = W.map(([k, t]) => `<div class="alert ${k}">${esc(t)}</div>`).join('');
  /* solo si la ruta realmente cruza una zona en conflicto con el crucero */
  const cruza = zonesOnRoute(c.pts).filter(z => !cr || zVert(z, cr) !== false), cruzaIds = new Set(cruza.map(z => z.id));
  const av = cruza.length ? avoidRoute(c.pts, cr) : null;
  if (av) {
    const extra = av.total - av.base;
    const div = document.createElement('div'); div.className = 'alert ' + (av.total > av.base ? 'warn' : 'bad'); div.id = 'avoid-box';
    div.innerHTML = (av.total > av.base ? `<b>Ruta alternativa más corta que evita las zonas P/R/D en conflicto con tu crucero:</b> ${num(av.total, 1)} NM (+${num(extra, 1)} NM, ${av.legs.reduce((s, l) => s + (l ? l.length : 0), 0)} puntos de desvío, margen ${AVOID.margin} NM).` : '<b>No se encontró un desvío.</b>')
      + (av.sinSalida ? ' Algún tramo no tiene salida sin cruzar zonas: cambia el crucero o los puntos de ruta.' : '')
      + (av.noEvitables.some(id => cruzaIds.has(id)) ? ` No se pueden evitar porque contienen un punto de la ruta: ${av.noEvitables.filter(id => cruzaIds.has(id)).map(esc).join(', ')}.` : '')
      + (av.total > av.base ? '<div class="btn-grid" style="grid-template-columns:1fr 1fr;margin-top:8px"><button id="av-map" class="btn small" type="button">Ver en el mapa</button><button id="av-apply" class="btn small primary" type="button">Usar esta ruta</button></div>' : '')
      + '<div class="note" style="margin-top:6px">Solo considera las zonas dibujadas del ENR 5.1; las que no tienen geometría no se evitan. Revisa la ruta resultante en la carta.</div>';
    $('#warnings').prepend(div);
    const bm = $('#av-map'), ba = $('#av-apply');
    if (bm) bm.onclick = () => { showView('v-mapa'); setTimeout(() => { if (MAP.map) { MAP.map.invalidateSize(); MAP.showSuggest(av.full); } }, 80); };
    if (ba) ba.onclick = () => applyAvoid(av);
  }
  renderTerr(c);
}

/* viento pronosticado en altura (Open-Meteo) para el punto medio de cada tramo */
const LEVELS = [[1000, 360], [975, 1000], [950, 1800], [925, 2500], [900, 3300], [850, 4800], [800, 6400], [700, 9900], [600, 13800], [500, 18300]];
function levelFor(ft) { return LEVELS.reduce((b, l) => Math.abs(l[1] - ft) < Math.abs(b[1] - ft) ? l : b)[0]; }
$('#wind-fc').onclick = async () => {
  const c = computePlan(); if (!c) return toast('Primero define la ruta');
  const lv = levelFor(+S.plan.cruise || 4500), btn = $('#wind-fc');
  btn.disabled = true; btn.textContent = 'Consultando…';
  try {
    const res = await Promise.all(c.legs.map(async l => {
      const m = interp(l.a, l.b, .5);
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${m.la.toFixed(3)}&longitude=${m.lo.toFixed(3)}&hourly=wind_speed_${lv}hPa,wind_direction_${lv}hPa&wind_speed_unit=kn&timeformat=unixtime&timezone=GMT&forecast_days=3`;
      const j = await fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
      const tMid = (l.eta.getTime() - l.ete * 1800e3) / 1000;
      const T = j.hourly.time; let k = 0;
      T.forEach((t, i) => { if (Math.abs(t - tMid) < Math.abs(T[k] - tMid)) k = i; });
      return { d: Math.round(j.hourly[`wind_direction_${lv}hPa`][k]), s: Math.round(j.hourly[`wind_speed_${lv}hPa`][k]) };
    }));
    S.plan.winds = res; save(); renderNavlog();
    toast(`Viento a ${lv} hPa (≈${num(LEVELS.find(l => l[0] === lv)[1])} ft) cargado`);
  } catch (e) { toast('No se pudo obtener el viento pronosticado'); }
  btn.disabled = false; btn.textContent = 'Viento pronosticado';
};

/* terreno y altitud mínima de seguridad (relieve DEM de Open-Meteo, el mismo SRTM que muestra el mapa topográfico) */
const TERR = {
  half: 5, // semiancho del corredor (NM)
  key(pts) { return pts.map(p => p.la.toFixed(3) + ',' + p.lo.toFixed(3)).join('|'); },
  clearance(h) { return h > 5000 ? 2000 : 1000; }, // margen sobre el punto más alto: 1000 ft, 2000 ft en terreno montañoso
  msa(h) { return Math.ceil((h + this.clearance(h)) / 500) * 500; },
  get(pts) { const t = S.terr; return t && pts && pts.length > 1 && t.key === this.key(pts) ? t : null; },
  async compute(c) {
    const sp = Math.max(4, c.dist / 150), pts = [];
    c.legs.forEach((l, i) => {
      const n = Math.max(1, Math.ceil(l.d / sp)), br = (l.tc + 90) * Math.PI / 180;
      for (let k = 0; k <= n; k++) {
        const m = interp(l.a, l.b, k / n), cl = Math.max(.2, Math.cos(m.la * Math.PI / 180));
        for (const off of [0, -this.half, this.half]) pts.push({ leg: i, la: m.la + off * Math.cos(br) / 60, lo: m.lo + off * Math.sin(br) / 60 / cl });
      }
    });
    const el = [];
    for (let i = 0; i < pts.length; i += 100) {
      const ch = pts.slice(i, i + 100);
      el.push(fetchJSON(`https://api.open-meteo.com/v1/elevation?latitude=${ch.map(p => p.la.toFixed(4)).join(',')}&longitude=${ch.map(p => p.lo.toFixed(4)).join(',')}`).then(j => j.elevation));
    }
    const E = (await Promise.all(el)).flat();
    const legs = c.legs.map(() => ({ max: -Infinity, la: 0, lo: 0 }));
    pts.forEach((p, i) => { const h = E[i] * 3.28084; if (isFinite(h) && h > legs[p.leg].max) legs[p.leg] = { max: h, la: p.la, lo: p.lo }; });
    if (legs.some(l => !isFinite(l.max))) throw new Error('sin datos');
    legs.forEach(l => { l.max = Math.round(l.max); l.msa = this.msa(l.max); });
    const top = legs.reduce((b, l) => l.max > b.max ? l : b);
    return S.terr = { key: this.key(c.pts), legs, max: top.max, msa: this.msa(top.max), la: top.la, lo: top.lo };
  },
  async run(btn) {
    const c = computePlan(); if (!c) return toast('Primero define la ruta');
    if (btn) { btn.disabled = true; btn.textContent = 'Consultando relieve…'; }
    try { await this.compute(c); save(); renderNavlog(); renderNav(); }
    catch (e) { toast('No se pudo obtener el relieve (requiere conexión)'); if (btn) { btn.disabled = false; btn.textContent = 'Calcular altura mínima'; } }
  }
};
function renderTerr(c) {
  const el = $('#terr'); if (!el) return;
  if (!c) { el.innerHTML = ''; return; }
  const t = TERR.get(c.pts), cr = +S.plan.cruise || 0;
  if (!t) { el.innerHTML = `<div class="card-head"><h3>Altitud mínima de seguridad</h3><button id="terr-go" class="btn small primary" type="button">Calcular altura mínima</button></div><p class="note">Analiza el relieve de la ruta (corredor ±${TERR.half} NM) y recomienda una altitud mínima.</p>`; $('#terr-go').onclick = e => TERR.run(e.target); return; }
  const cl = TERR.clearance(t.max);
  el.innerHTML = `<div class="card-head"><h3>Altitud mínima de seguridad</h3><button id="terr-go" class="btn small" type="button">Recalcular</button></div>
    <div class="alert ${cr && cr < t.msa ? 'bad' : 'ok'}">Altitud mínima recomendada: <b>${num(t.msa)} ft</b> (terreno más alto ${num(t.max)} ft + ${num(cl)} ft de margen). ${cr ? (cr < t.msa ? `Tu crucero de ${num(cr)} ft es INSUFICIENTE.` : `Tu crucero de ${num(cr)} ft cumple.`) : ''}</div>
    ${cr && cr < t.msa ? `<button id="terr-apply" class="btn small" type="button" style="margin-top:8px">Usar ${num(t.msa)} ft como crucero</button>` : ''}
    <div class="tbl-wrap"><table class="navlog"><thead><tr><th>Tramo</th><th>Terreno máx (ft)</th><th>Mínima (ft)</th></tr></thead><tbody>
    ${c.legs.map((l, i) => `<tr><td><b>${esc(l.a.id)}</b> → <b>${esc(l.b.id)}</b></td><td>${num(t.legs[i].max)}</td><td><b>${num(t.legs[i].msa)}</b></td></tr>`).join('')}</tbody></table></div>
    <p class="note">Altitud sobre el nivel del mar (MSL). Margen: 1000 ft sobre el punto más alto del corredor, 2000 ft si supera 5000 ft; redondeo a 500 ft. El relieve (modelo digital de ~90 m) no incluye torres, antenas ni cables, y puede subestimar picos agudos. Contrasta siempre con las cartas oficiales y considera nubes, viento y turbulencia de montaña.</p>`;
  $('#terr-go').onclick = e => TERR.run(e.target);
  const ap = $('#terr-apply'); if (ap) ap.onclick = () => { S.plan.cruise = t.msa; $('#p-cruise').value = t.msa; save(); renderNavlog(); };
}

/* acciones */
$('#act-fly').onclick = () => { if (!routeValid()) return toast('Define origen y destino'); NAV.loadRoute(); showView('v-vuelo'); if (!NAV.on) NAV.start(); if (!TERR.get(NAV.route)) TERR.run(); };
$('#act-map').onclick = () => { showView('v-mapa'); MAP.fitRoute(); };
$('#act-wx').onclick = () => { const ids = routeAdIds(); if (!ids.length) return toast('Sin aeródromos en la ruta'); showView('v-meteo'); $('#wx-ids').value = ids.join(' '); loadMetar(ids); };
$('#act-reverse').onclick = () => { const P = S.plan; [P.dep, P.dest] = [P.dest, P.dep]; P.wps.reverse(); P.winds = []; planChanged(); toast('Ruta invertida'); };
$('#act-new').onclick = () => { if (!confirm('¿Borrar la ruta actual?')) return; S.plan = structuredClone(DEF.plan); S.plan.depTime = defaultDep(); fillForm(); planChanged(); };
$('#act-save').onclick = () => {
  const c = computePlan(); if (!c) return toast('Define origen y destino');
  const name = prompt('Nombre del plan', `${c.pts[0].id}-${c.pts[c.pts.length - 1].id}`); if (!name) return;
  S.saved = S.saved.filter(s => s.name !== name); S.saved.unshift({ name, plan: structuredClone(S.plan), at: Date.now() }); save(); renderSaved(); toast('Plan guardado');
};
function renderSaved() {
  $('#saved-list').innerHTML = S.saved.length ? S.saved.map((s, i) => `<div class="item" data-i="${i}"><span class="tx"><b>${esc(s.name)}</b><small>${new Date(s.at).toLocaleDateString('es-CL')} · ${[s.plan.dep, ...s.plan.wps, s.plan.dest].filter(Boolean).map(p => p.i || p.n).join(' → ')}</small></span><button class="mini" data-del="${i}" type="button" aria-label="Eliminar">✕</button></div>`).join('') : '<p class="muted">Aún no hay planes guardados.</p>';
}
$('#saved-list').onclick = e => {
  const del = e.target.closest('[data-del]');
  if (del) { e.stopPropagation(); if (confirm('¿Eliminar este plan guardado?')) { S.saved.splice(+del.dataset.del, 1); save(); renderSaved(); } return; }
  const it = e.target.closest('[data-i]'); if (!it) return;
  S.plan = deepMerge(structuredClone(DEF.plan), structuredClone(S.saved[+it.dataset.i].plan)); S.plan.depTime = defaultDep(); fillForm(); planChanged(); toast('Plan cargado (hora de salida actualizada)');
};
/* planes de ejemplo: se cargan con un toque y se recorren con "Simular" (10×) */
const EJEMPLOS = [
  { name: 'Santiago → Viña del Mar', desc: 'Cruce de la Cordillera de la Costa · terreno alto, ideal para ver la altitud mínima', cruise: 8500, dep: 'SCTB', dest: 'SCVM', alt: 'SCSN', winds: ['270/10'] },
  { name: 'Santiago → Rancagua', desc: 'Vuelo corto por el Valle Central (~50 NM) · prueba rápida', cruise: 5500, dep: 'SCTB', dest: 'SCRG', alt: null, winds: [] },
  { name: 'Santiago → Chillán vía Rancagua', desc: 'Ruta larga con un punto intermedio y alternativa en Concepción', cruise: 7500, dep: 'SCTB', wps: ['SCRG'], dest: 'SCCH', alt: 'SCIE', winds: ['180/8', '200/12'] }
];
function renderExamples() {
  $('#examples').innerHTML = EJEMPLOS.map((x, i) => `<div class="item" data-ex="${i}"><span class="tx"><b>${esc(x.name)}</b><small>${esc(x.desc)}</small></span><button class="mini" data-sim="${i}" type="button" aria-label="Cargar y simular" title="Cargar y simular">▶</button></div>`).join('');
}
$('#examples').onclick = e => {
  const it = e.target.closest('[data-ex]'); if (!it) return;
  const x = EJEMPLOS[+it.dataset.ex], sim = !!e.target.closest('[data-sim]'), ref = i => i ? { i } : null;
  if (NAV.on) NAV.stop();
  S.plan = deepMerge(structuredClone(DEF.plan), { dep: ref(x.dep), wps: (x.wps || []).map(ref), dest: ref(x.dest), alt: ref(x.alt), cruise: x.cruise, winds: x.winds.map(parseWind) });
  S.plan.depTime = defaultDep(); fillForm(); planChanged(); toast('Ejemplo cargado: ' + x.name);
  if (sim) { NAV.simulate(); if (!TERR.get(NAV.route)) TERR.run(); }
};
function routeAdIds() { return [...new Set([S.plan.dep, ...S.plan.wps, S.plan.dest, S.plan.alt].filter(p => p && p.i).map(p => p.i))]; }

function briefingText() {
  const c = computePlan(); if (!c) return '';
  const u = S.ac.unit, L = [];
  L.push(`PLAN VFR ${S.ac.reg || ''} ${S.ac.type || ''}`.trim());
  L.push(`Salida ${c.t0.toLocaleDateString('es-CL')} ${hhmm(c.t0)} local (${String(c.t0.getUTCHours()).padStart(2, '0')}${String(c.t0.getUTCMinutes()).padStart(2, '0')}Z) · Crucero ${num(S.plan.cruise)} ft · TAS ${S.ac.tas} kt`);
  L.push(`Ruta: ${c.pts.map(p => p.id).join(' - ')}${S.plan.alt ? ' (ALT ' + S.plan.alt.i + ')' : ''}`);
  L.push('');
  c.legs.forEach(l => L.push(`${l.a.id}>${l.b.id}  TC${hdg(l.tc)} MH${hdg(l.mh)}  ${num(l.d, 1)}NM  GS${num(l.gs)}  ETE ${hmm(l.ete)}  ETA ${hhmm(l.eta)}${l.w ? '  W' + hdg(l.w.d) + '/' + l.w.s : ''}`));
  L.push('');
  L.push(`Total ${num(c.dist)} NM · ${hmm(c.ete)} · ETA ${hhmm(c.eta)}`);
  L.push(`Combustible: ruta ${num(c.trip, 1)} · requerido ${num(c.required, 1)} · a bordo ${num(c.fuel, 1)} ${u}`);
  c.pts.forEach(p => { if (p.ad && p.ad.q) L.push(`${p.id} ${p.ad.q} ${p.ad.qd || ''}`.trim()); });
  L.push('', 'Generado con VFR Chile. Verificar AIP, NOTAM y meteorología oficial.');
  return L.join('\n');
}
$('#act-share').onclick = async () => {
  const t = briefingText(); if (!t) return toast('Define origen y destino');
  if (NATIVO) {
    try { await NP.Share.share({ title: 'Plan de vuelo VFR', text: t, dialogTitle: 'Compartir briefing' }); return; }
    catch (e) { if (/cancel/i.test((e && e.message) || '')) return; }
  } else if (navigator.share) { try { await navigator.share({ title: 'Plan de vuelo VFR', text: t }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(t); toast('Briefing copiado al portapapeles'); } catch (e) { openModal('Briefing', `<pre class="raw">${esc(t)}</pre>`); }
};
function download(name, text, type) {
  const blob = new Blob([text], { type }); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
/* Exportar un archivo de texto: en la web se descarga; en Android se guarda en caché y se abre el menú Compartir */
async function saveFile(name, text, type) {
  if (!NATIVO) return download(name, text, type);
  try {
    const r = await NP.FS.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
    await NP.Share.share({ title: name, files: [r.uri], dialogTitle: 'Compartir ' + name });
  } catch (e) { if (!/cancel/i.test((e && e.message) || '')) toast('No se pudo exportar el archivo'); }
}
function gpxRoute() {
  const pts = routePts(); const nm = pts.map(p => p.id).join('-');
  const wpt = pts.map(p => `  <rtept lat="${p.la}" lon="${p.lo}"><name>${esc(p.id)}</name>${p.e != null ? `<ele>${(p.e / 3.28084).toFixed(0)}</ele>` : ''}<desc>${esc(p.name)}</desc></rtept>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="VFR Chile" xmlns="http://www.topografix.com/GPX/1/1">\n <rte><name>${esc(nm)}</name>\n${wpt}\n </rte>\n</gpx>\n`;
}
$('#act-gpx').onclick = () => { if (!routeValid()) return toast('Define origen y destino'); saveFile(routePts().map(p => p.id).join('-') + '.gpx', gpxRoute(), 'application/gpx+xml'); };

/* ------------------------------------------------------------------ METEOROLOGÍA */
function visKm(v) {
  if (v == null || v === '') return null;
  const s = String(v); const plus = s.includes('+'); const n = parseFloat(s);
  if (isNaN(n)) return null; return { km: n * 1.609, plus };
}
function ceilingFt(clouds) {
  let c = null; (clouds || []).forEach(k => { if (/BKN|OVC|OVX|VV/.test(k.cover) && k.base != null) c = c == null ? k.base : Math.min(c, k.base); }); return c;
}
function flightCat(m) {
  const v = visKm(m.visib), sm = v ? v.km / 1.609 : 10, ce = ceilingFt(m.clouds) ?? 99999;
  if (ce < 500 || sm < 1) return 'LIFR'; if (ce < 1000 || sm < 3) return 'IFR'; if (ce <= 3000 || sm <= 5) return 'MVFR'; return 'VFR';
}
async function fetchJSON(u) { const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); const t = await r.text(); return t ? JSON.parse(t) : []; }
/* METAR / TAF: Dirección Meteorológica de Chile (meteochile.gob.cl/PortalDMC-web/metaer).
   El portal publica todos los mensajes en un .js con `var metar = []; var taf = [];` y sin CORS,
   así que se carga como <script> (no requiere CORS) y se decodifica aquí con los mismos campos que usa la app. */
const DMC_WX = 'https://archivos.meteochile.gob.cl/portaldmc/metaer/js/AftndataMetaerTodo.js';
let dmcWx = null;
function loadDmcWx() {
  if (dmcWx && Date.now() - dmcWx.at < 60000) return dmcWx.p;
  const p = new Promise((res, rej) => {
    const s = document.createElement('script'), done = ok => { clearTimeout(to); s.remove(); ok(); };
    const to = setTimeout(() => done(() => rej(new Error('Tiempo de espera agotado'))), 15000);
    s.src = `${DMC_WX}?t=${Date.now()}`;
    s.onload = () => done(() => {
      const M = window.metar, T = window.taf; try { delete window.metar; delete window.taf; } catch (e) { }
      if (!M) return rej(new Error('Formato inesperado'));
      const metars = {}, tafs = {};
      Object.keys(M).forEach(k => { const m = parseMetar(M[k]); if (m) metars[m.icaoId] = m; });
      Object.keys(T || {}).forEach(k => { const r = String(T[k]).trim(); if (!/\bNIL=?$/.test(r)) tafs[k] = { icaoId: k, rawTAF: r }; });
      res({ metars, tafs });
    });
    s.onerror = () => done(() => rej(new Error('Sin conexión con meteochile.gob.cl')));
    document.head.appendChild(s);
  });
  dmcWx = { at: Date.now(), p }; p.catch(() => { dmcWx = null; });
  return p;
}
/* Decodifica un METAR/SPECI en el formato que usa la app (viento kt, visibilidad en SM, nubes en ft, QNH hPa) */
function parseMetar(raw) {
  const r = String(raw || '').replace(/=\s*$/, '').trim();
  if (!r || /\bNIL$/.test(r)) return null;
  const tk = r.split(/\s+/); let i = 0;
  if (/^(METAR|SPECI)$/.test(tk[i])) i++;
  if (tk[i] === 'COR') i++;
  const m = { icaoId: tk[i++], rawOb: r, clouds: [] }, wx = [];
  if (!/^[A-Z0-9]{4}$/.test(m.icaoId || '')) return null;
  const t = /^(\d{2})(\d{2})(\d{2})Z$/.exec(tk[i]);
  if (t) {
    i++; const n = new Date(); let d = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), +t[1], +t[2], +t[3]);
    if (d > Date.now() + 864e5) d = Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 1, +t[1], +t[2], +t[3]);
    m.obsTime = d / 1000;
  }
  for (; i < tk.length; i++) {
    const s = tk[i]; let x;
    if (/^(RMK|NOSIG|TEMPO|BECMG)$/.test(s)) break;
    if (s === 'AUTO' || s === 'COR') continue;
    if ((x = /^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/.exec(s))) {
      const f = x[4] === 'MPS' ? 1.944 : 1;
      m.wdir = x[1] === 'VRB' ? 'VRB' : +x[1]; m.wspd = Math.round(+x[2] * f); if (x[3]) m.wgst = Math.round(+x[3] * f);
    } else if (/^\d{3}V\d{3}$/.test(s)) continue;
    else if (s === 'CAVOK') { m.visib = '6+'; }
    else if (m.visib == null && (x = /^(\d{4})(NDV)?$/.exec(s))) { m.visib = +x[1] >= 9999 ? '6+' : +x[1] / 1609; }
    else if (m.visib == null && (x = /^(P)?(\d+)(?:\/(\d+))?SM$/.exec(s))) { m.visib = x[1] ? '6+' : (x[3] ? +x[2] / +x[3] : +x[2]); }
    else if ((x = /^(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU)?$/.exec(s))) m.clouds.push({ cover: x[1], base: +x[2] * 100 });
    else if ((x = /^VV(\d{3})$/.exec(s))) m.clouds.push({ cover: 'VV', base: +x[1] * 100 });
    else if ((x = /^(M?\d{2})\/(M?\d{2})?$/.exec(s))) { const c = v => v == null ? null : (v[0] === 'M' ? -v.slice(1) : +v); m.temp = c(x[1]); m.dewp = c(x[2]); }
    else if ((x = /^Q(\d{4})$/.exec(s))) m.altim = +x[1];
    else if ((x = /^A(\d{4})$/.exec(s))) m.altim = +x[1] / 100 * 33.8639;
    else if (/^(\+|-|VC|RE)?(MI|PR|BC|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)*$/.test(s) && /[A-Z]{2}/.test(s) && !/^RE/.test(s)) wx.push(s);
  }
  if (wx.length) m.wxString = wx.join(' ');
  const a = ADX[m.icaoId]; if (a && a.la != null) { m.lat = a.la; m.lon = a.lo; m.name = a.n; }
  return m;
}
async function getMetars(ids) {
  const { metars } = await loadDmcWx(), by = {};
  ids.forEach(id => { if (metars[id]) by[id] = metars[id]; }); return by;
}
async function loadMetar(ids) {
  ids = [...new Set(ids.map(s => s.toUpperCase()).filter(s => /^[A-Z0-9]{4}$/.test(s)))];
  const out = $('#wx-results'); if (!ids.length) { out.innerHTML = '<p class="muted">Ingresa códigos OACI (ej. SCEL SCTB).</p>'; return; }
  out.innerHTML = '<p class="muted">Consultando…</p>';
  let metars = {}, tafs = {}, err = null;
  try {
    const d = await loadDmcWx();
    ids.forEach(id => { if (d.metars[id]) metars[id] = d.metars[id]; if (d.tafs[id]) tafs[id] = d.tafs[id]; });
    try { localStorage.setItem('vfrchile.wx', JSON.stringify({ at: Date.now(), metars, tafs })); } catch (e) { }
  } catch (e) {
    err = e; try { const c = JSON.parse(localStorage.getItem('vfrchile.wx')); if (c) { metars = c.metars; tafs = c.tafs; } } catch (e2) { }
  }
  $('#wx-time').textContent = 'Actualizado ' + hhmm(new Date());
  out.innerHTML = (err ? `<div class="alert warn">No se pudo consultar en línea${Object.keys(metars).length ? '; se muestran los últimos datos guardados' : ''}.</div>` : '') +
    ids.map(id => wxCard(id, metars[id], tafs[id])).join('');
}
function wxCard(id, m, t) {
  const a = ADX[id];
  if (!m && !t) return `<div class="wx"><div class="wx-head"><b>${id}</b><span class="muted">${esc(a ? a.n : '')}</span></div><p class="muted">Sin METAR/TAF disponible${a && !a.m ? ' (este aeródromo no tiene estación METAR)' : ''}.</p>${a && a.la != null ? `<button class="btn small" data-fc="${id}" type="button">Ver pronóstico de modelo</button>` : ''}</div>`;
  let html = `<div class="wx"><div class="wx-head"><b>${id} <small class="muted">${esc(a ? a.n : (m && m.name) || '')}</small></b>`;
  if (m) {
    const cat = flightCat(m), age = m.obsTime ? Math.round((Date.now() / 1000 - m.obsTime) / 60) : null;
    const v = visKm(m.visib), ce = ceilingFt(m.clouds);
    const wind = m.wspd === 0 ? 'Calma' : `${m.wdir === 'VRB' ? 'Variable' : hdg(m.wdir) + '°'} ${m.wspd ?? '—'} kt${m.wgst ? ' ráf. ' + m.wgst : ''}`;
    html += `<span><span class="tag ${cat}">${cat}</span>${age != null ? ` <small class="muted">hace ${age} min</small>` : ''}</span></div>
      <div class="wx-grid"><div><span>Viento</span><br><b>${wind}</b></div>
      <div><span>Visibilidad</span><br><b>${v ? (v.plus || v.km >= 9.9 ? '≥ 10 km' : num(v.km, 1) + ' km') : '—'}</b></div>
      <div><span>Techo</span><br><b>${ce != null ? num(ce) + ' ft' : 'Sin techo'}</b></div>
      <div><span>Nubes</span><br><b>${(m.clouds || []).map(c => c.cover + (c.base != null ? String(Math.round(c.base / 100)).padStart(3, '0') : '')).join(' ') || 'NSC'}</b></div>
      <div><span>Temp / Rocío</span><br><b>${m.temp ?? '—'}° / ${m.dewp ?? '—'}°</b></div>
      <div><span>QNH</span><br><b>${m.altim ? Math.round(m.altim) + ' hPa' : '—'}</b></div>
      ${m.wxString ? `<div><span>Fenómenos</span><br><b>${esc(m.wxString)}</b></div>` : ''}</div>
      <pre class="raw">${esc(m.rawOb || '')}</pre>`;
  } else html += '</div>';
  if (t) html += `<pre class="raw">${esc(t.rawTAF || '')}</pre>`;
  return html + '</div>';
}
$('#wx-form').onsubmit = e => { e.preventDefault(); loadMetar($('#wx-ids').value.split(/[\s,;]+/)); };
$('#wx-results').onclick = e => { const b = e.target.closest('[data-fc]'); if (b) { S.wxAd = b.dataset.fc; save(); renderPickers(); loadForecast(); $('#fc-results').scrollIntoView({ behavior: 'smooth' }); } };
function renderWxChips() {
  const ids = routeAdIds();
  const near = NAV.pos ? AD.filter(a => a.m && a.la != null).sort((a, b) => distNM(NAV.pos, a) - distNM(NAV.pos, b)).slice(0, 3).map(a => a.i) : [];
  const chips = [...(ids.length ? [['Ruta', ids]] : []), ...(near.length ? [['Cercanos', near]] : []), ['Santiago', ['SCEL', 'SCTB', 'SCSN']], ['Sur', ['SCTE', 'SCQP', 'SCVD']], ['Norte', ['SCFA', 'SCDA', 'SCAR']], ['Austral', ['SCCI', 'SCBA', 'SCNT']]];
  $('#wx-chips').innerHTML = chips.map(([n, l]) => `<button class="chip" data-ids="${l.join(' ')}" type="button">${n}: ${l.join(' ')}</button>`).join('');
}
$('#wx-chips').onclick = e => { const b = e.target.closest('[data-ids]'); if (b) { $('#wx-ids').value = b.dataset.ids; loadMetar(b.dataset.ids.split(' ')); } };

const WMO = { 0: 'Despejado', 1: 'Mayorm. despejado', 2: 'Parcial', 3: 'Cubierto', 45: 'Niebla', 48: 'Niebla escarcha', 51: 'Llovizna débil', 53: 'Llovizna', 55: 'Llovizna fuerte', 61: 'Lluvia débil', 63: 'Lluvia', 65: 'Lluvia fuerte', 66: 'Lluvia engelante', 67: 'Lluvia engelante', 71: 'Nieve débil', 73: 'Nieve', 75: 'Nieve fuerte', 77: 'Granizo fino', 80: 'Chubascos', 81: 'Chubascos', 82: 'Chubascos fuertes', 85: 'Chub. nieve', 86: 'Chub. nieve', 95: 'Tormenta', 96: 'Tormenta granizo', 99: 'Tormenta granizo' };
async function loadForecast() {
  const a = ADX[S.wxAd]; const out = $('#fc-results'), sunEl = $('#fc-sun');
  if (!a || a.la == null) { out.innerHTML = ''; sunEl.innerHTML = ''; return; }
  const s = SUN(localNoon(new Date()), a.la, a.lo);
  sunEl.innerHTML = `<div class="sun"><div class="stat"><span>Orto</span><b>${hhmm(s.rise)}</b></div><div class="stat"><span>Ocaso</span><b>${hhmm(s.set)}</b></div><div class="stat"><span>Fin crep. civil</span><b>${hhmm(s.dusk)}</b></div></div>`;
  out.innerHTML = '<p class="muted">Consultando pronóstico…</p>';
  const lv = levelFor(+S.plan.cruise || 4500);
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${a.la}&longitude=${a.lo}&hourly=temperature_2m,dew_point_2m,pressure_msl,cloud_cover,cloud_cover_low,visibility,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,wind_speed_${lv}hPa,wind_direction_${lv}hPa&wind_speed_unit=kn&timezone=auto&forecast_hours=15`;
    const j = await fetchJSON(url), H = j.hourly;
    const rows = H.time.map((t, i) => `<tr><td>${t.slice(11, 16)}</td><td>${hdg(H.wind_direction_10m[i])}/${Math.round(H.wind_speed_10m[i])}${H.wind_gusts_10m[i] > H.wind_speed_10m[i] + 8 ? 'G' + Math.round(H.wind_gusts_10m[i]) : ''}</td>
      <td>${hdg(H[`wind_direction_${lv}hPa`][i])}/${Math.round(H[`wind_speed_${lv}hPa`][i])}</td><td>${H.cloud_cover_low[i]}% / ${H.cloud_cover[i]}%</td>
      <td>${H.visibility[i] != null ? (H.visibility[i] >= 10000 ? '≥10' : num(H.visibility[i] / 1000, 1)) : '—'}</td><td>${num(H.precipitation[i], 1)}</td>
      <td>${Math.round(H.temperature_2m[i])}/${Math.round(H.dew_point_2m[i])}</td><td>${Math.round(H.pressure_msl[i])}</td><td style="text-align:left">${WMO[H.weather_code[i]] || ''}</td></tr>`).join('');
    out.innerHTML = `<div class="tbl-wrap"><table class="fc"><thead><tr><th>Hora</th><th>Viento sup.</th><th>Viento ${lv} hPa</th><th>Nub. baja/total</th><th>Vis km</th><th>Pp mm</th><th>T/Td °C</th><th>QNH</th><th>Tiempo</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="note">Hora local del aeródromo. Viento en kt. ${lv} hPa ≈ ${num(LEVELS.find(l => l[0] === lv)[1])} ft (según tu altitud de crucero).</p>`;
  } catch (e) { out.innerHTML = '<div class="alert warn">No se pudo obtener el pronóstico. Revisa tu conexión.</div>'; }
}

/* ------------------------------------------------------------------ ESPACIO AÉREO (AIP ENR 5.1) */
/* data/espacio-aereo.js lo genera tools/update_airspace.py (GitHub Actions) cada vez que la DGAC publica cambios */
const ZNOM = { P: 'Prohibida', R: 'Restringida', D: 'Peligrosa' };
const ZCOL = { P: '#ef4444', R: '#f97316', D: '#eab308' };
const ZN = ((EA && EA.zonas) || []).map(z => {
  if (z.g) { const r = z.g[0]; z.bb = [Math.min(...r.map(p => p[0])), Math.min(...r.map(p => p[1])), Math.max(...r.map(p => p[0])), Math.max(...r.map(p => p[1]))]; }
  return z;
});
/* Áreas terminales (TMA, AIP ENR 2.1): espacio controlado; cada una puede tener varias partes (anillos) */
const TM = ((EA && EA.tma && EA.tma.zonas) || []).filter(z => z.g).map(z => {
  const all = z.g.flat();
  z.bb = [Math.min(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[0])), Math.max(...all.map(p => p[1]))];
  return z;
});
function tmaAt(p) { return TM.filter(z => p.la >= z.bb[0] && p.la <= z.bb[2] && p.lo >= z.bb[1] && p.lo <= z.bb[3] && z.g.some(r => inPoly(p.la, p.lo, r))); }
function tmaLimits(z) { return z.lim ? `${z.lim[0]} (sup.) · ${z.lim[1]} (inf.)` : 'ver AIP'; }
function tmaOnRoute(pts) {
  const hit = new Map();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], n = Math.min(2000, Math.max(1, Math.ceil(distNM(a, b) / 1)));
    for (let k = 0; k <= n; k++) tmaAt(interp(a, b, k / n)).forEach(z => hit.has(z.id) || hit.set(z.id, z));
  }
  return [...hit.values()];
}
function inPoly(la, lo, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if ((xi > lo) !== (xj > lo) && la < (yj - yi) * (lo - xi) / (xj - xi) + yi) c = !c;
  }
  return c;
}
function zonesAt(p) { return ZN.filter(z => z.g && p.la >= z.bb[0] && p.la <= z.bb[2] && p.lo >= z.bb[1] && p.lo <= z.bb[3] && inPoly(p.la, p.lo, z.g[0])); }
function zLimits(z) {
  if (!z.lim || !z.lim.length) return 'ver AIP';
  return z.multi ? 'varios sectores: ' + z.lim.join(' / ') : `${z.lim[0]} (sup.) · ${z.lim[1] || 'GND'} (inf.)`;
}
/* ¿está la altitud (ft MSL) dentro de los límites verticales de la zona? null = no se puede saber (AGL o sin datos) */
function zVert(z, ft) {
  if (!z.lim || z.lo == null || z.hi == null) return null;
  if (z.agl) return null;
  return ft >= z.lo && ft <= z.hi;
}
function zonesOnRoute(pts) {
  const hit = new Map();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], n = Math.min(4000, Math.max(1, Math.ceil(distNM(a, b) / 0.1)));
    for (let k = 0; k <= n; k++) zonesAt(interp(a, b, k / n)).forEach(z => hit.has(z.id) || hit.set(z.id, z));
  }
  return [...hit.values()];
}
function zoneWarnings(pts, cr) {
  const W = [];
  zonesOnRoute(pts).forEach(z => {
    const inside = cr ? zVert(z, cr) : null, tipo = `${z.id} (${ZNOM[z.k]}${z.n ? ' · ' + z.n : ''})`;
    const lim = zLimits(z);
    if (inside === false) W.push(['ok', `La ruta pasa por ${tipo}, pero tu crucero (${num(cr)} ft) queda fuera de sus límites verticales: ${lim}. Confirma horario y NOTAM.`]);
    else W.push([z.k === 'P' ? 'bad' : 'warn', `La ruta cruza ${tipo}. Límites: ${lim}.${inside ? ` Tu crucero (${num(cr)} ft) está DENTRO de la zona.` : ' Los límites dependen del terreno (AGL) o no se pudieron determinar: revisa el AIP.'} ${z.k === 'P' ? 'Vuelo prohibido sin autorización.' : 'Requiere autorización/coordinación según el AIP.'}`]);
  });
  /* zonas que no se pudieron interpretar (arcos, radiales, coordenadas con errores) en las FIR de la ruta */
  const FIR = { ANTOFAGASTA: 'SCFZ', SANTIAGO: 'SCEZ', 'PUERTO MONTT': 'SCTZ', 'PUNTA ARENAS': 'SCCZ' };
  const firs = new Set(pts.map(p => p.ad && p.ad.f).filter(Boolean));
  const sin = ZN.filter(z => !z.g && (!FIR[z.fir] || firs.has(FIR[z.fir]))).map(z => z.id);
  if (sin.length) W.push(['warn', `No se pudo dibujar ni verificar contra la ruta: ${sin.join(', ')} (geometría no interpretable automáticamente). Revisa el ENR 5.1 del AIP.`]);
  const tm = tmaOnRoute(pts);
  if (tm.length) W.push(['ok', `La ruta pasa por ${tm.map(z => `${z.id} (${tmaLimits(z)}${z.fr ? ' · ' + z.fr.slice(0, 2).join(', ') : ''})`).join('; ')}. Espacio aéreo controlado: revisa clase, frecuencias e instrucciones VFR en el AIP (ENR 2.1).`]);
  return W;
}

/* ------------------------------------------------------------------ RUTA ALTERNATIVA QUE EVITA ZONAS P/R/D */
/* Camino más corto que rodea las zonas en conflicto con el crucero (las que no se pueden sobrevolar o cuyos
   límites dependen del terreno). Cada zona se convierte en un polígono convexo con 1 NM de margen y se busca
   el camino mínimo con un grafo de visibilidad (Dijkstra). Los puntos del plan se mantienen; solo se agregan
   puntos de desvío entre ellos. */
const AVOID = { margin: 1, cache: null };
function hull(P) {
  const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function segCross(a, b, c, d) {   // cruce propio de los segmentos ab y cd (tocar en un extremo no cuenta)
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]), e = 1e-9;
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e));
}
function inConvex(p, poly) {   // estrictamente dentro de un polígono convexo (antihorario)
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 1e-7) return false;
  }
  return true;
}
function avoidRoute(pts, cr) {
  const key = JSON.stringify([pts.map(p => [+p.la.toFixed(4), +p.lo.toFixed(4)]), cr, EA && EA.hash]);
  if (AVOID.cache && AVOID.cache.key === key) return AVOID.cache.val;
  const conflict = ZN.filter(z => z.g && (!cr || zVert(z, cr) !== false));
  const lat0 = pts.reduce((s, p) => s + p.la, 0) / pts.length, k = Math.cos(lat0 * D2R);
  const P = (la, lo) => [lo * 60 * k, la * 60], U = q => ({ la: q[1] / 60, lo: q[0] / (60 * k) });
  const m = AVOID.margin, R8 = m / Math.cos(Math.PI / 8);
  const obs = conflict.map(z => {
    let poly;
    if (z.c) {   // círculo: 12 lados circunscritos
      const c = P(z.c[0], z.c[1]), r = (z.c[2] + m) / Math.cos(Math.PI / 12);
      poly = Array.from({ length: 12 }, (_, i) => [c[0] + r * Math.cos(i * Math.PI / 6), c[1] + r * Math.sin(i * Math.PI / 6)]);
    } else {
      const h = hull(z.g[0].map(q => P(q[0], q[1])));
      poly = hull(h.flatMap(v => Array.from({ length: 8 }, (_, i) => [v[0] + R8 * Math.cos(i * Math.PI / 4), v[1] + R8 * Math.sin(i * Math.PI / 4)])));
    }
    const xs = poly.map(q => q[0]), ys = poly.map(q => q[1]);
    return { z, poly, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const hits = (a, b, list) => list.filter(o => {
    if (Math.max(a[0], b[0]) < o.bb[0] || Math.min(a[0], b[0]) > o.bb[2] || Math.max(a[1], b[1]) < o.bb[1] || Math.min(a[1], b[1]) > o.bb[3]) return false;
    for (let i = 0; i < o.poly.length; i++) if (segCross(a, b, o.poly[i], o.poly[(i + 1) % o.poly.length])) return true;
    return inConvex([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], o.poly);
  });
  const legs = [], noEvitables = new Set();
  let changed = false;
  for (let i = 0; i < pts.length - 1; i++) {
    const A = P(pts[i].la, pts[i].lo), B = P(pts[i + 1].la, pts[i + 1].lo);
    // una zona que contiene el origen o el destino del tramo no se puede evitar
    const usable = obs.filter(o => { const inside = inConvex(A, o.poly) || inConvex(B, o.poly); if (inside) noEvitables.add(o.z.id); return !inside; });
    if (!hits(A, B, usable).length) { legs.push([]); continue; }
    let set = hits(A, B, usable), path = null;
    for (let it = 0; it < 6; it++) {
      // nodos: extremos del tramo + vértices de los obstáculos que no quedan dentro de otro
      const nodes = [A, B];
      set.forEach(o => o.poly.forEach(v => { if (!set.some(o2 => o2 !== o && inConvex(v, o2.poly))) nodes.push(v); }));
      const n = nodes.length, dist = new Array(n).fill(Infinity), prev = new Array(n).fill(-1), done = new Array(n).fill(false);
      dist[0] = 0;
      for (;;) {
        let u = -1;
        for (let j = 0; j < n; j++) if (!done[j] && (u < 0 || dist[j] < dist[u])) u = j;
        if (u < 0 || dist[u] === Infinity || u === 1) break;
        done[u] = true;
        for (let v = 0; v < n; v++) {
          if (done[v] || v === u) continue;
          const d = dist[u] + Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
          if (d >= dist[v] || hits(nodes[u], nodes[v], set).length) continue;
          dist[v] = d; prev[v] = u;
        }
      }
      if (dist[1] === Infinity) { path = null; break; }
      const seq = []; for (let v = 1; v !== -1; v = prev[v]) seq.unshift(nodes[v]);
      // ¿el desvío entra en zonas que no estaban consideradas? se agregan y se recalcula
      const extra = new Set();
      for (let j = 0; j < seq.length - 1; j++) hits(seq[j], seq[j + 1], usable).forEach(o => { if (!set.includes(o)) extra.add(o); });
      path = seq;
      if (!extra.size) break;
      set = set.concat([...extra]);
    }
    if (!path) { legs.push(null); continue; }
    legs.push(path.slice(1, -1).map(U));
    changed = true;
  }
  const len = arr => arr.reduce((s, p, i) => i ? s + distNM(arr[i - 1], p) : 0, 0);
  const full = [];
  pts.forEach((p, i) => { full.push(p); if (i < legs.length && legs[i]) full.push(...legs[i]); });
  const val = changed ? { legs, full, base: len(pts), total: len(full), noEvitables: [...noEvitables], sinSalida: legs.some(l => l === null) } : (legs.some(l => l === null) ? { legs, full: pts, base: len(pts), total: len(pts), noEvitables: [...noEvitables], sinSalida: true } : null);
  AVOID.cache = { key, val };
  return val;
}
function applyAvoid(av) {
  const P = S.plan, orig = [P.dep, ...P.wps, P.dest];
  let k = 0;
  const wps = [];
  orig.forEach((p, i) => {
    if (i > 0 && i < orig.length - 1) wps.push(p);
    if (i < av.legs.length && av.legs[i]) av.legs[i].forEach(q => wps.push({ n: 'DESV' + (++k), la: +q.la.toFixed(5), lo: +q.lo.toFixed(5) }));
  });
  P.wps = wps; P.winds = []; MAP.clearSuggest(); planChanged();
  toast(`Ruta con ${k} punto${k === 1 ? '' : 's'} de desvío`);
}

/* ------------------------------------------------------------------ teselas sin conexión (solo Android)
   En la web el service worker guarda las teselas vistas. En la app nativa no hay service worker:
   cada tesela vista se guarda en el caché de la app (Filesystem) y se reutiliza sin conexión.
   Máximo TILE_MAX teselas; se borran las más antiguas (igual que sw.js). */
const TILE_MAX = 3000, TILE_IDX = 'vfrchile.tiles';
const TILES = {
  idx: null, dirty: false,
  list() { if (!this.idx) { try { this.idx = JSON.parse(localStorage.getItem(TILE_IDX)) || []; } catch (e) { this.idx = []; } } return this.idx; },
  saveIdx() { if (this.dirty) return; this.dirty = true; setTimeout(() => { this.dirty = false; try { localStorage.setItem(TILE_IDX, JSON.stringify(this.idx)); } catch (e) { } }, 2000); },
  async put(path, b64) {
    try {
      await NP.FS.writeFile({ path, data: b64, directory: 'CACHE', recursive: true });
      const lst = this.list(); lst.push(path);
      while (lst.length > TILE_MAX) NP.FS.deleteFile({ path: lst.shift(), directory: 'CACHE' }).catch(() => { });
      this.saveIdx();
    } catch (e) { }
  },
  clear() { this.idx = []; try { localStorage.removeItem(TILE_IDX); } catch (e) { } return NP.FS.rmdir({ path: 'tiles', directory: 'CACHE', recursive: true }).catch(() => { }); }
};
function tileLayerCache(url, opts) {
  const Layer = L.TileLayer.extend({
    createTile(coords, done) {
      const img = document.createElement('img'); img.alt = ''; img.setAttribute('role', 'presentation');
      const path = `tiles/${this.options.cacheKey}/${this._getZoomForUrl()}/${coords.x}/${coords.y}.png`, src = this.getTileUrl(coords);
      L.DomEvent.on(img, 'load', L.Util.bind(this._tileOnLoad, this, done, img));
      L.DomEvent.on(img, 'error', L.Util.bind(this._tileOnError, this, done, img));
      NP.FS.readFile({ path, directory: 'CACHE' })
        .then(r => { img.src = 'data:image/png;base64,' + r.data; })
        .catch(() => {
          img.crossOrigin = '';   // OSM y OpenTopoMap permiten CORS: la imagen se puede copiar a un canvas para guardarla
          img.addEventListener('load', () => {
            try {
              const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
              c.getContext('2d').drawImage(img, 0, 0);
              TILES.put(path, c.toDataURL('image/png').split(',')[1]);
            } catch (e) { }
          }, { once: true });
          img.src = src;
        });
      return img;
    }
  });
  return new Layer(url, opts);
}

/* ------------------------------------------------------------------ CARTAS VAC y ENR 7 superpuestas
   tools/update_cartas.py (GitHub Actions) publica en la rama `cartas` del repositorio cartas.json y las imágenes
   WebP ya reproyectadas a Web Mercator. Se descargan bajo demanda (no van en www/ ni en main).
   Sin conexión: web → sw.js (imágenes caché primero, cartas.json red primero); Android → Filesystem (CACHE/cartas)
   y cartas.json en localStorage. Si cartas.json no está disponible, la app sigue con los enlaces a los PDF. */
const CARTAS_URL = 'https://raw.githubusercontent.com/rodri780601-ship-it/VFR-Chile/cartas/';
const CARTAS_KEY = 'vfrchile.cartas', CARTAS_ZOOM = 9;
const CARTAS = {
  data: null, err: null, capas: {}, aviso: null,
  lista() { return (this.data && this.data.cartas) || []; },
  porOaci(icao) { return this.lista().filter(c => c.oaci === icao); },
  porPdf(url) { return this.lista().filter(c => c.url_pdf === url); },
  fecha() { return this.data && this.data.generado ? fmtAt(Date.parse(this.data.generado)) : ''; },
  async cargar() {
    try { const c = JSON.parse(localStorage.getItem(CARTAS_KEY)); if (c && Array.isArray(c.cartas)) this.data = c; } catch (e) { }
    try {
      const r = await fetch(CARTAS_URL + 'cartas.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (!d || !Array.isArray(d.cartas)) throw new Error('cartas.json inesperado');
      this.data = d; this.err = null;
      try { localStorage.setItem(CARTAS_KEY, JSON.stringify(d)); } catch (e) { }
    } catch (e) { this.err = e; }
    this.actualizar();
  },
  /* Android: la imagen se guarda una vez en el caché de la app y se reutiliza sin conexión */
  async src(c) {
    // huella de la versión de la carta: si la DGAC la cambia, cambia la URL y no se usa la imagen guardada antigua
    const clave = String(c.fecha || '') + String(c.amdt || '') + JSON.stringify(c.bounds);
    let h = 0; for (const ch of clave) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const v = (h >>> 0).toString(36), url = CARTAS_URL + c.imagen + '?v=' + v;
    if (!NATIVO) return url;
    const path = `cartas/${c.id.replace(/[^A-Za-z0-9.-]/g, '_')}_${v}.webp`;
    try { const r = await NP.FS.readFile({ path, directory: 'CACHE' }); return 'data:image/webp;base64,' + r.data; } catch (e) { }
    try {
      const b = await (await fetch(url)).blob();
      const b64 = await new Promise((ok, mal) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = mal; fr.readAsDataURL(b); });
      NP.FS.writeFile({ path, data: b64, directory: 'CACHE', recursive: true }).catch(() => { });
      return 'data:image/webp;base64,' + b64;
    } catch (e) { return null; }
  },
  /* muestra solo las cartas que cruzan la vista, desde zoom CARTAS_ZOOM */
  async actualizar() {
    const m = MAP.map; if (!m) return;
    const on = !!S.map.cartas;
    this.mostrarAviso(on);
    const vista = m.getBounds(), visibles = on && m.getZoom() >= CARTAS_ZOOM ? this.lista().filter(c => c.bounds && vista.intersects(L.latLngBounds(c.bounds))) : [];
    for (const id of Object.keys(this.capas)) if (!visibles.some(c => c.id === id)) { m.removeLayer(this.capas[id]); delete this.capas[id]; }
    for (const c of visibles) {
      if (this.capas[c.id]) continue;
      this.capas[c.id] = 'cargando';
      const s = await this.src(c);
      if (!s || this.capas[c.id] !== 'cargando' || !S.map.cartas) { if (this.capas[c.id] === 'cargando') delete this.capas[c.id]; continue; }
      this.capas[c.id] = L.imageOverlay(s, c.bounds, { pane: 'cartas', opacity: (S.map.cartasOp ?? 75) / 100, interactive: false, className: 'carta-img' }).addTo(m);
    }
    this.ordenar();
    this.mostrarAviso(on);
  },
  /* las cartas más pequeñas (VAC, más detalle) encima de las grandes (ENR 7); la elegida con «Ver en el mapa», arriba de todo */
  area: c => Math.abs((c.bounds[1][0] - c.bounds[0][0]) * (c.bounds[1][1] - c.bounds[0][1])),
  visiblesOrden() {
    return this.lista().filter(c => this.capas[c.id] && this.capas[c.id] !== 'cargando')
      .sort((a, b) => (a.id === this.foco) - (b.id === this.foco) || this.area(b) - this.area(a));
  },
  ordenar() { this.visiblesOrden().forEach(c => this.capas[c.id].bringToFront()); },
  opacidad(v) { S.map.cartasOp = v; save(); Object.values(this.capas).forEach(l => l.setOpacity && l.setOpacity(v / 100)); },
  mostrarAviso(on) {
    const el = $('#cartas-aviso'); if (!el) return;
    el.classList.toggle('hidden', !on);
    if (!on) return;
    const vis = this.lista().filter(c => this.capas[c.id] && this.capas[c.id] !== 'cargando');
    const err = vis.length ? Math.max(...vis.map(c => c.error_m || 0)) : null;
    const z = MAP.map && MAP.map.getZoom() < CARTAS_ZOOM;
    el.textContent = `Cartas del AIP Chile (DGAC) superpuestas de forma aproximada${err != null ? ` (±${Math.max(1, Math.round(err))} m de error estimado en las visibles)` : ' (±error indicado en cada carta)'}. Verifica siempre la carta vigente.`
      + (z ? ' Acerca el mapa para verlas.' : '') + (!this.data ? ' No se pudo descargar la lista de cartas.' : '');
  },
  /* al tocar el mapa sobre una carta visible: su ficha */
  alTocar(e) {
    if (!S.map.cartas) return false;
    // la carta de más arriba que contiene el punto tocado
    const c = this.visiblesOrden().reverse().find(c => L.latLngBounds(c.bounds).contains(e.latlng));
    if (!c) return false;
    L.popup({ maxWidth: 300 }).setLatLng(e.latlng).setContent(`<div class="pop"><h4>${esc(c.nombre || c.id)}</h4>
      <div class="muted">${c.fecha ? esc(c.fecha) : ''}${c.amdt ? ' · AMDT ' + esc(c.amdt) : ''}<br>Error estimado de la superposición: ±${Math.max(1, Math.round(c.error_m || 0))} m
      <br><i>Aproximada: verifica siempre la carta vigente.</i></div>
      <div class="pbtns"><a href="${esc(c.url_pdf)}${c.pagina > 1 ? '#page=' + c.pagina : ''}" target="_blank" rel="noopener">Carta oficial (PDF)</a></div></div>`).openOn(MAP.map);
    return true;
  },
  /* activa la capa y encuadra la carta */
  ver(c) {
    S.map.cartas = true; save(); this.foco = c.id;
    if (MAP.map) MAP.map.closePopup();
    showView('v-mapa');
    setTimeout(() => { MAP.map.invalidateSize(); MAP.map.fitBounds(c.bounds, { padding: [10, 10] }); this.actualizar(); }, 80);
  }
};

/* ------------------------------------------------------------------ MAPA */
const MAP = {
  map: null, zoneLayer: null, adLayer: null, routeLayer: null, metarLayer: null, own: null, trail: null, base: {},
  init() {
    if (!window.L) { $('#map').innerHTML = '<p class="muted" style="padding:20px">No se pudo cargar el mapa (sin conexión la primera vez). Las demás funciones siguen disponibles.</p>'; return; }
    const v = S.map.view || { c: [-33.45, -70.66], z: 7 };
    const m = this.map = L.map('map', { preferCanvas: true, zoomControl: false, attributionControl: true }).setView(v.c, v.z);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    const TL = NATIVO ? tileLayerCache : (u, o) => L.tileLayer(u, o);  // en la web el caché de teselas lo hace el service worker
    this.base = {
      osm: TL('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, attribution: '© OpenStreetMap', cacheKey: 'osm' }),
      topo: TL('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, crossOrigin: true, attribution: '© OpenStreetMap, SRTM · © OpenTopoMap (CC-BY-SA)', cacheKey: 'topo' })
    };
    if (!this.base[S.map.layer]) S.map.layer = 'osm';   // p. ej. quien tenía guardada la capa satelital ya retirada
    this.base[S.map.layer].addTo(m);
    m.createPane('cartas').style.zIndex = 350;   // sobre las teselas y bajo zonas, ruta y posición propia
    this.zoneLayer = L.layerGroup().addTo(m);
    this.sugLayer = L.layerGroup().addTo(m);
    this.adLayer = L.layerGroup().addTo(m); this.routeLayer = L.layerGroup().addTo(m); this.metarLayer = L.layerGroup().addTo(m);
    this.trail = L.polyline([], { color: '#5fd3ff', weight: 3, opacity: .8 }).addTo(m);
    this.drawZones(); this.drawAds(); this.drawRoute();
    m.on('moveend', () => { S.map.view = { c: [m.getCenter().lat, m.getCenter().lng], z: m.getZoom() }; save(); CARTAS.actualizar(); });
    m.on('contextmenu', e => this.customPoint(e.latlng));
    m.on('click', e => CARTAS.alTocar(e));
    CARTAS.cargar();
    m.on('popupopen', e => {
      const el = e.popup.getElement(); el.onclick = ev => {
        const b = ev.target.closest('[data-pa]'); if (!b) return;
        const p = JSON.parse(b.dataset.p), act = b.dataset.pa; m.closePopup();
        if (act === 'info') showAd(p.i); else if (act === 'notam') showNotam(p.i); else if (act === 'direct') directTo(p); else setRoutePoint(act, p);
      };
    });
    setTimeout(() => { const h = $('.map-hint'); if (h) h.style.opacity = 0; }, 6000);
  },
  color(a) { return a.x ? '#000' : a.t === 'H' ? '#a78bfa' : a.t === 'M' ? '#ef4444' : a.p ? '#22c55e' : '#94a3b8'; },
  cat(a) { return a.t === 'H' ? 'hel' : a.t === 'M' ? 'mil' : a.t === 'X' ? 'mix' : a.p ? 'pub' : 'pvt'; },
  drawAds() {
    if (!this.map) return; this.adLayer.clearLayers();
    AD.forEach(a => {
      if (a.la == null || !S.map.f[this.cat(a)]) return;
      const mk = L.circleMarker([a.la, a.lo], { radius: a.t === 'H' ? 4.5 : (a.p ? 7 : 5.5), color: a.x ? '#ff6b6b' : '#0b1320', weight: a.x ? 2 : 1.2, fillColor: this.color(a), fillOpacity: .95 });
      mk.bindTooltip(a.i, { direction: 'top', offset: [0, -6] });
      mk.bindPopup(() => this.popup(a), { maxWidth: 280 });
      mk.addTo(this.adLayer);
    });
  },
  drawZones() {
    if (!this.map) return; this.zoneLayer.clearLayers();
    if (S.map.z.T !== false) TM.forEach(z => {
      /* Solo la línea del borde abre la ficha (las TMA cubren casi todo el país). Un L.polygon responde en todo su
         interior aunque no tenga relleno, por eso el borde es una L.polyline: visible de 2 px y, encima, una
         invisible de 14 px que da margen para tocarla con el dedo. */
      L.polygon(z.g, { stroke: false, fillColor: '#3b82f6', fillOpacity: .05, interactive: false }).addTo(this.zoneLayer);
      L.polyline(z.g, { color: '#2563eb', weight: 2, opacity: .9, interactive: false }).addTo(this.zoneLayer);
      L.polyline(z.g, { color: '#2563eb', weight: 14, opacity: 0 })
        .bindTooltip(z.id, { sticky: true }).bindPopup(() => this.tmaPopup(z), { maxWidth: 300 }).addTo(this.zoneLayer);
    });
    ZN.forEach(z => {
      if (!z.g || !S.map.z[z.k]) return;
      const c = ZCOL[z.k];
      L.polygon(z.g[0], { color: c, weight: 1.8, fillColor: c, fillOpacity: .16, dashArray: z.k === 'D' ? '6 4' : null })
        .bindTooltip(z.id, { sticky: true }).bindPopup(() => this.zonePopup(z), { maxWidth: 300 }).addTo(this.zoneLayer);
    });
  },
  tmaPopup(z) {
    const T = EA.tma;
    return `<div class="pop"><h4><i class="sq z-T"></i>${esc(z.id)}</h4>
      <div class="muted">Área terminal · espacio aéreo controlado<br><b>Límites:</b> ${esc(tmaLimits(z))}
      ${z.fr ? '<br><b>Frecuencias:</b> ' + z.fr.map(esc).join(' · ') : ''}
      ${z.obs ? '<br><b>Clase y servicio:</b> ' + esc(z.obs.slice(0, 260)) + (z.obs.length > 260 ? '…' : '') : ''}
      ${z.aprox ? '<br><i>Tramo por el límite internacional trazado con datos de Natural Earth: aproximado.</i>' : ''}</div>
      <div class="muted" style="margin-top:6px">Fuente: AIP Chile ENR 2.1, AMDT ${esc(T.amdt)} (${esc(T.fecha)}).</div>
      <div class="pbtns"><a href="${esc(T.fuente)}" target="_blank" rel="noopener">Abrir ENR 2.1 TMA (PDF)</a></div></div>`;
  },
  zonePopup(z) {
    return `<div class="pop"><h4><i class="sq z-${z.k}"></i>${esc(z.id)} · ${ZNOM[z.k]}</h4>
      <div class="muted">${z.n ? esc(z.n) + '<br>' : ''}FIR ${esc(z.fir || '—')}<br><b>Límites:</b> ${esc(zLimits(z))}${z.agl ? ' <i>(AGL: depende del terreno)</i>' : ''}
      ${z.obs ? '<br><b>Observaciones:</b> ' + esc(z.obs) : ''}
      ${z.ord ? '<br><i>El AIP lista los vértices como esquinas; se ordenaron para dibujar el contorno.</i>' : ''}</div>
      <div class="muted" style="margin-top:6px">Fuente: AIP Chile ENR 5.1, AMDT ${esc(EA.amdt)} (${esc(EA.fecha)}). Verifica horarios y NOTAM.</div>
      <div class="pbtns"><a href="${esc(EA.fuente)}" target="_blank" rel="noopener">Abrir ENR 5.1 (PDF)</a></div></div>`;
  },
  popup(a) {
    const p = esc(JSON.stringify({ i: a.i }));
    return `<div class="pop"><h4>${a.i} · ${esc(a.n)}</h4><div class="muted">${TIPO[a.t]}${a.e != null ? ' · ' + num(a.e) + ' ft' : ''}${a.q ? ' · ' + esc(a.q) : ''}<br>${adTags(a)}</div>
      <div class="pbtns"><button data-pa="dep" data-p="${p}">Origen</button><button class="primary" data-pa="dest" data-p="${p}">Destino</button>
      <button data-pa="wp" data-p="${p}">+ Punto</button><button data-pa="info" data-p="${p}">Ficha</button>
      <button data-pa="alt" data-p="${p}">Alternativa</button><button data-pa="direct" data-p="${p}">Directo a</button>
      ${IFIS.usable() ? `<button data-pa="notam" data-p="${p}" style="grid-column:1/-1">${esc(notamLabel(a.i))}</button>` : `<a href="${notamUrl(a.i)}" target="_blank" rel="noopener">NOTAM (IFIS)</a>`}</div></div>`;
  },
  customPoint(ll) {
    const p = esc(JSON.stringify({ n: 'WP' + (S.plan.wps.filter(w => !w.i).length + 1), la: +ll.lat.toFixed(5), lo: +ll.lng.toFixed(5) }));
    L.popup().setLatLng(ll).setContent(`<div class="pop"><h4>Punto personalizado</h4><div class="muted">${fmtCoord(ll.lat, 'S', 'N')} ${fmtCoord(ll.lng, 'W', 'E')}</div>
      <div class="pbtns"><button class="primary" data-pa="wp" data-p="${p}">+ Punto de ruta</button><button data-pa="direct" data-p="${p}">Directo a</button></div></div>`).openOn(this.map);
  },
  showSuggest(full) {
    if (!this.map) return; this.sugLayer.clearLayers();
    const ll = full.map(p => [p.la, p.lo]);
    L.polyline(ll, { color: '#fff', weight: 7, opacity: .8 }).addTo(this.sugLayer);
    L.polyline(ll, { color: '#16a34a', weight: 4, dashArray: '8 6' }).addTo(this.sugLayer);
    full.forEach(p => { if (!p.id) L.circleMarker([p.la, p.lo], { radius: 5, color: '#fff', weight: 2, fillColor: '#16a34a', fillOpacity: 1 }).addTo(this.sugLayer); });
    this.map.fitBounds(ll, { padding: [50, 50], maxZoom: 12 });
  },
  clearSuggest() { if (this.sugLayer) this.sugLayer.clearLayers(); },
  drawRoute() {
    if (!this.map) return; this.routeLayer.clearLayers(); this.clearSuggest();
    const pts = routePts().filter(Boolean); if (pts.length < 1) return;
    const ll = pts.map(p => [p.la, p.lo]);
    if (pts.length > 1) {
      L.polyline(ll, { color: '#000', weight: 7, opacity: .35 }).addTo(this.routeLayer);
      L.polyline(ll, { color: '#f5b301', weight: 4 }).addTo(this.routeLayer);
      const c = computePlan();
      if (c) c.legs.forEach(l => { const m = interp(l.a, l.b, .5); L.marker([m.la, m.lo], { interactive: false, icon: L.divIcon({ className: '', html: `<span class="wp-label">${hdg(l.mh)}° ${num(l.d)}NM</span>`, iconSize: null }) }).addTo(this.routeLayer); });
    }
    pts.forEach((p, i) => L.marker([p.la, p.lo], { interactive: false, icon: L.divIcon({ className: '', html: `<span class="wp-label">${i + 1} ${esc(p.id)}</span>`, iconSize: null, iconAnchor: [-8, 22] }) }).addTo(this.routeLayer));
    const alt = resolve(S.plan.alt), last = pts[pts.length - 1];
    if (alt && last) L.polyline([[last.la, last.lo], [alt.la, alt.lo]], { color: '#f5b301', weight: 2.5, dashArray: '6 8' }).addTo(this.routeLayer);
  },
  fitRoute() { if (!this.map) return; const pts = routePts().filter(Boolean); if (pts.length) this.map.fitBounds(pts.map(p => [p.la, p.lo]), { padding: [50, 50], maxZoom: 11 }); },
  focus(a) { if (this.map && a.la != null) { setTimeout(() => { this.map.invalidateSize(); this.map.setView([a.la, a.lo], 12); }, 80); } },
  updateOwn(pos, trk) {
    if (!this.map || !pos) return;
    const html = `<div class="ownship" style="transform:rotate(${trk || 0}deg)"><svg viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="22" fill="#5fd3ff" fill-opacity=".14" stroke="#5fd3ff" stroke-opacity=".5" stroke-width="1"/>
      <path d="M3.5 21.5 24 18.5 44.5 21.5V26L24 24.6 3.5 26Z" fill="#f5b301" stroke="#1a1a1a" stroke-width="1" stroke-linejoin="round"/>
      <path d="M3.5 21.5v4.5M44.5 21.5v4.5" stroke="#d93025" stroke-width="2.2"/>
      <path d="M15 40.5 24 39l9 1.5V44l-9-.9-9 .9Z" fill="#f5b301" stroke="#1a1a1a" stroke-width="1" stroke-linejoin="round"/>
      <path d="M24 4.5c2.6 0 3.4 3.4 3.4 7.5l-.9 24.5-1.3 8h-2.4l-1.3-8L20.6 12c0-4.1.8-7.5 3.4-7.5Z" fill="#fff" stroke="#1a1a1a" stroke-width="1" stroke-linejoin="round"/>
      <path d="M24 38v6" stroke="#9aa5b1" stroke-width="1"/>
      <path d="M22 14.2c.5-1.6 1.2-2.2 2-2.2s1.5.6 2 2.2l-.5 5.3h-3Z" fill="#3b82c4" stroke="#1a1a1a" stroke-width=".7" stroke-linejoin="round"/>
      <path d="M12 22.5l8-3.6M36 22.5l-8-3.6" stroke="#1a1a1a" stroke-width=".8" opacity=".7"/>
      <ellipse cx="24" cy="4.2" rx="10.5" ry="1.1" fill="#1a1a1a" fill-opacity=".45"/>
      <circle cx="24" cy="5" r="1.4" fill="#d93025" stroke="#1a1a1a" stroke-width=".6"/>
    </svg></div>`;
    const icon = L.divIcon({ className: '', html, iconSize: [48, 48], iconAnchor: [24, 24] });
    if (!this.own) this.own = L.marker([pos.la, pos.lo], { icon, interactive: false, zIndexOffset: 1000 }).addTo(this.map);
    else { this.own.setLatLng([pos.la, pos.lo]); this.own.setIcon(icon); }
    if (this.follow) this.map.panTo([pos.la, pos.lo], { animate: false });
  },
  async metarArea() {
    if (!this.map) return; const b = this.map.getBounds(), btn = $('#map-metar');
    if (this.metarLayer.getLayers().length) { this.metarLayer.clearLayers(); btn.classList.remove('on'); return; }
    btn.classList.add('on'); toast('Consultando METAR del área…');
    try {
      const { metars } = await loadDmcWx(), by = {};
      Object.values(metars).forEach(m => { if (m.lat != null && b.contains([m.lat, m.lon])) by[m.icaoId] = m; });
      const col = { VFR: '#16a34a', MVFR: '#2563eb', IFR: '#dc2626', LIFR: '#c026d3' };
      Object.values(by).forEach(m => {
        if (m.lat == null) return; const cat = flightCat(m);
        L.marker([m.lat, m.lon], { icon: L.divIcon({ className: '', html: `<span class="metar-label" style="background:${col[cat]}">${m.icaoId} ${cat} ${m.wdir === 'VRB' ? 'VRB' : hdg(m.wdir)}/${m.wspd ?? '-'}</span>`, iconSize: null, iconAnchor: [-6, 30] }) })
          .bindPopup(`<div class="pop"><h4>${m.icaoId}</h4><pre class="raw">${esc(m.rawOb)}</pre></div>`).addTo(this.metarLayer);
      });
      toast(Object.keys(by).length ? `${Object.keys(by).length} METAR en el área` : 'No hay METAR en el área visible');
    } catch (e) { btn.classList.remove('on'); toast('No se pudo consultar METAR'); }
  }
};
/* ------------------------------------------------------------------ SOS: aeródromo más cercano */
const PI = (window.PISTAS && window.PISTAS.ad) || {};
function adPhones(a) {
  const out = [];
  String(a.o || '').split(/\r?\n/).forEach(line => {
    if (!/TEL|CEL|FONO|FONE/i.test(line) || /^\s*FAX/i.test(line)) return;
    const label = line.replace(/(?<![A-Za-z\d])\+?\(?\d[\d\s\-()/+.]{5,}.*$/, '').replace(/[:\s]+$/, '').trim() || 'Teléfono';
    const nums = [];
    (line.match(/(?<![A-Za-z\d])\+?\(?\d[\d\s\-()]{6,}\d/g) || []).forEach(n => {
      const parts = n.split(/\s*-\s*/), largos = parts.filter(p => p.replace(/\D/g, '').length >= 8);
      if (largos.length >= 2) nums.push(...largos); else nums.push(n);
    });
    nums.forEach(n => {
      const d = n.replace(/\D/g, ''); if (d.length < 7) return;
      const tel = n.trim().startsWith('+') ? '+' + d : d.startsWith('56') && d.length >= 11 ? '+' + d : d.length === 9 || d.length === 8 ? '+56' + d : d;
      if (!out.some(o => o.tel === tel)) out.push({ label: label.slice(0, 40), show: n.trim().replace(/\s+/g, ' '), tel });
    });
  });
  return out.slice(0, 6);
}
function sosCandidates(pos) {
  return AD.filter(a => a.la != null && a.t !== 'H' && !a.x).map(a => ({ a, d: distNM(pos, a) })).sort((x, y) => x.d - y.d).slice(0, 3);
}
function getFix() {
  return new Promise(res => {
    if (NAV.on && NAV.pos) return res({ ...NAV.pos, live: true });
    if (NATIVO) {
      NP.Geo.getCurrentPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 })
        .then(p => res({ la: p.coords.latitude, lo: p.coords.longitude, live: true }))
        .catch(() => res(NAV.pos ? { ...NAV.pos, live: false } : null));
      return;
    }
    if (!navigator.geolocation) return res(NAV.pos ? { ...NAV.pos, live: false } : null);
    navigator.geolocation.getCurrentPosition(p => res({ la: p.coords.latitude, lo: p.coords.longitude, live: true }),
      () => res(NAV.pos ? { ...NAV.pos, live: false } : null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 });
  });
}
const SOS = {
  layer: null,
  clear() { if (this.layer) this.layer.clearLayers(); $('#map-sos').classList.remove('on'); },
  async start() {
    toast('SOS: buscando tu posición…');
    let pos = await getFix();
    if (!pos) {
      if (!MAP.map || !confirm('No se pudo obtener la posición GPS. ¿Usar el centro del mapa como posición?')) return toast('Sin posición GPS: activa la ubicación del teléfono');
      const c = MAP.map.getCenter(); pos = { la: c.lat, lo: c.lng, live: false, centro: true };
    }
    this.show(pos, 0);
  },
  show(pos, k) {
    const cands = sosCandidates(pos), { a, d } = cands[k];
    const gs = NAV.gs > 30 ? NAV.gs : (+S.ac.tas || 100);
    if (MAP.map) {
      if (!this.layer) this.layer = L.layerGroup().addTo(MAP.map);
      this.layer.clearLayers();
      const ll = [[pos.la, pos.lo], [a.la, a.lo]];
      L.polyline(ll, { color: '#fff', weight: 9, opacity: .85 }).addTo(this.layer);
      L.polyline(ll, { color: '#e11d48', weight: 5, opacity: 1 }).addTo(this.layer);
      L.circleMarker([a.la, a.lo], { radius: 9, color: '#fff', weight: 2, fillColor: '#e11d48', fillOpacity: 1 }).addTo(this.layer)
        .bindTooltip(`${a.i} · ${num(d, 1)} NM`, { permanent: true, direction: 'top', offset: [0, -8] });
      $('#map-sos').classList.add('on');
      showView('v-mapa');
      setTimeout(() => { MAP.map.invalidateSize(); MAP.map.fitBounds(ll, { padding: [60, 60], maxZoom: 12 }); }, 80);
    }
    const ph = adPhones(a), rw = PI[a.i] || [];
    const rwHtml = rw.length ? rw.map(r => `<div class="rwy"><b>${r.c.length ? r.c.map(esc).join(' / ') : 'cabeceras: ver AIP'}</b>
        <span>${num(r.l)} × ${r.w} m${r.s ? ' · ' + esc(r.s) : ''}${r.b ? ' · ' + r.b.map(x => hdg(x) + '°M').join(' / ') : ''}</span></div>`).join('')
      : '<p class="muted">Sin datos de pista en el AIP cargado: consulta la ficha del aeródromo.</p>';
    const body = openModal(`SOS · ${a.i}`, `
      <div class="sos-head"><b>${esc(a.n)}</b><div class="muted">${TIPO[a.t] || a.t}${a.us ? ' · uso ' + esc(a.us) : ''}${a.r ? ' · ' + esc(a.r) : ''}</div></div>
      <div class="sos-big"><div><span>DISTANCIA</span><b>${num(d, 1)} NM</b></div><div><span>RUMBO</span><b>${hdg(bearing(pos, a) - (+S.ac.mvar || 0))}° M</b></div><div><span>ETE</span><b>${hmm(d / gs)}</b></div></div>
      ${pos.live ? '' : `<div class="alert warn">${pos.centro ? 'Posición tomada del centro del mapa.' : 'Sin señal GPS actual: se usó la última posición conocida.'}</div>`}
      <h3>Pista${rw.length > 1 ? 's' : ''}</h3>${rwHtml}
      <div class="kv"><span>Elevación</span><b>${a.e != null ? num(a.e) + ' ft' : '—'}</b>
        ${a.q ? `<span>Frecuencia</span><b>${esc(a.q)}${a.qd ? ' · ' + esc(a.qd) : ''}</b>` : ''}
        <span>Horario</span><b>${esc(a.h || '—')}</b></div>
      <h3>Teléfonos</h3>
      ${ph.length ? ph.map(p => `<a class="btn call" href="tel:${esc(p.tel)}"><span>${esc(p.label)}</span><b>${esc(p.show)}</b></a>`).join('') : '<p class="muted">El AIP no publica teléfono para este aeródromo.</p>'}
      ${TRK.sosHtml()}
      <div class="alert bad" style="margin-top:12px">Emergencia: frecuencia 121.5 MHz · transponder 7700. Verifica por radio el estado de la pista y la autorización; los datos de pista provienen del AIP y pueden no estar vigentes.</div>
      <div class="btn-grid" style="margin-top:12px">
        <button class="btn primary" data-s="direct" type="button">Directo a ${esc(a.i)}</button>
        <button class="btn" data-s="info" type="button">Ficha</button>
        <button class="btn" data-s="again" type="button">Recalcular</button>
        <button class="btn danger" data-s="clear" type="button">Quitar ruta SOS</button>
      </div>
      ${cands.length > 1 ? `<h3>Otras opciones</h3><div class="list">${cands.map((c, i) => i === k ? '' : `<button class="item" data-alt="${i}" type="button"><span class="ic">${c.a.i}</span><span class="tx"><b>${esc(c.a.n)}</b><small>${PI[c.a.i] ? num(PI[c.a.i][0].l) + ' m' : 'sin datos de pista'}</small></span><span class="rt">${num(c.d, 1)} NM</span></button>`).join('')}</div>` : ''}`);
    body.onclick = e => {
      const alt = e.target.closest('[data-alt]'); if (alt) return this.show(pos, +alt.dataset.alt);
      const b = e.target.closest('[data-s]'); if (!b) return;
      if (b.dataset.s === 'direct') { closeModal(); directTo({ i: a.i }); }
      else if (b.dataset.s === 'info') { closeModal(); showAd(a.i); }
      else if (b.dataset.s === 'again') { closeModal(); this.start(); }
      else if (b.dataset.s === 'clear') { closeModal(); this.clear(); }
      else if (b.dataset.s === 'trk') TRK.compartir().then(ok => { if (!ok) TRK.copiar($('#sos-trk', body)); });
      else if (b.dataset.s === 'trkc') TRK.copiar($('#sos-trk', body));
    };
  }
};
$('#map-sos').onclick = () => SOS.start();

$('#map-gps').onclick = () => {
  if (!NAV.pos) { NAV.start(); toast('Buscando posición GPS…'); MAP.follow = true; return; }
  MAP.follow = !MAP.follow; $('#map-gps').classList.toggle('on', MAP.follow);
  if (MAP.follow && MAP.map) MAP.map.setView([NAV.pos.la, NAV.pos.lo], Math.max(MAP.map.getZoom(), 10));
};
$('#map-route').onclick = () => { if (!routeValid()) return toast('Aún no hay ruta'); MAP.fitRoute(); };
$('#map-metar').onclick = () => MAP.metarArea();
$('#map-layers').onclick = () => {
  const body = openModal('Mapa', `<div class="field"><label>Mapa base</label><select id="ly-base">
      <option value="osm">OpenStreetMap</option><option value="topo">Topográfico (OpenTopoMap)</option></select></div>
    <div class="field"><label>Tipo de aeródromo a mostrar</label>
      <label class="chk"><input data-f="pub" type="checkbox"> Públicos</label>
      <label class="chk"><input data-f="pvt" type="checkbox"> Privados</label>
      <label class="chk"><input data-f="mil" type="checkbox"> Militares</label>
      <label class="chk"><input data-f="mix" type="checkbox"> Mixtos</label>
      <label class="chk"><input data-f="hel" type="checkbox"> Helipuertos</label></div>
    <div class="field"><label>Zonas del espacio aéreo (AIP ENR 5.1)</label>
      <label class="chk"><input data-z="P" type="checkbox"> <i class="sq z-P"></i> Prohibidas (P)</label>
      <label class="chk"><input data-z="R" type="checkbox"> <i class="sq z-R"></i> Restringidas (R)</label>
      <label class="chk"><input data-z="D" type="checkbox"> <i class="sq z-D"></i> Peligrosas / instrucción (D)</label>
      <label class="chk"><input data-z="T" type="checkbox"> <i class="sq z-T"></i> Áreas terminales (TMA)</label>
      ${EA ? `<p class="note">AIP Chile · AMDT ${esc(EA.amdt)} · ${esc(EA.fecha)} · ${ZN.filter(z => z.g).length} de ${ZN.length} zonas dibujadas. Se actualiza automáticamente cuando la DGAC publica cambios.</p>
      <button id="ly-zlist" class="btn small" type="button">Lista de zonas y cartas del AIP</button>` : '<p class="note">Datos de espacio aéreo no disponibles.</p>'}</div>
    <div class="field"><label>Cartas del AIP superpuestas</label>
      <label class="chk"><input id="ly-cartas" type="checkbox"> Cartas VAC y rutas visuales</label>
      <label for="ly-cop" class="muted" style="font-size:12.5px">Opacidad: <b id="ly-copv"></b></label>
      <input id="ly-cop" type="range" min="0" max="100" step="5" style="min-height:0;padding:0">
      <p class="note">${CARTAS.data ? `${CARTAS.lista().length} cartas georreferenciadas · lista al ${esc(CARTAS.fecha())}${CARTAS.err ? ' (sin conexión: copia guardada)' : ''}. Se ven desde zoom ${CARTAS_ZOOM}; toca una carta para ver su ficha.` : 'No se pudo descargar la lista de cartas: siguen disponibles los PDF en la ficha de cada aeródromo.'}</p></div>
    <p class="note">Las teselas que ves quedan guardadas en el teléfono y siguen disponibles sin conexión. No son cartas aeronáuticas: no muestran espacios aéreos ni zonas restringidas.</p>`);
  $('#ly-base', body).value = S.map.layer;
  body.querySelectorAll('[data-z]').forEach(cb => { cb.checked = S.map.z[cb.dataset.z] !== false; cb.onchange = () => { S.map.z[cb.dataset.z] = cb.checked; save(); MAP.drawZones(); }; });
  const zl = $('#ly-zlist', body); if (zl) zl.onclick = showZoneList;
  const cc = $('#ly-cartas', body), co = $('#ly-cop', body), cv = $('#ly-copv', body);
  cc.checked = !!S.map.cartas; co.value = S.map.cartasOp ?? 75; cv.textContent = co.value + ' %';
  cc.onchange = () => { S.map.cartas = cc.checked; save(); CARTAS.actualizar(); };
  co.oninput = () => { cv.textContent = co.value + ' %'; CARTAS.opacidad(+co.value); };
  body.querySelectorAll('[data-f]').forEach(cb => { cb.checked = S.map.f[cb.dataset.f] !== false; cb.onchange = () => { S.map.f[cb.dataset.f] = cb.checked; save(); MAP.drawAds(); }; });
  $('#ly-base', body).onchange = e => { Object.values(MAP.base).forEach(l => MAP.map.removeLayer(l)); S.map.layer = e.target.value; MAP.base[S.map.layer].addTo(MAP.map); save(); };
};

function showZoneList() {
  const lnk = (n, u) => `<a class="item" href="${esc(u)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><span class="tx"><b>${esc(n)}</b></span><span class="rt">PDF</span></a>`;
  /* rutas visuales ENR 7: enlace al PDF y, si está georreferenciada, botón para verla en el mapa */
  const ruta = r => {
    const cs = CARTAS.porPdf(r.u);
    return cs.length ? `<div class="item" style="flex-wrap:wrap"><a class="tx" href="${esc(r.u)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><b>${esc(r.n)}</b><small>PDF</small></a>
      ${cs.map(c => `<button class="btn small" data-carta="${esc(c.id)}" type="button">Ver ${esc(c.id.replace('ENR7.', 'ENR 7.'))} en el mapa</button>`).join('')}</div>` : lnk(r.n, r.u);
  };
  const C = EA.cartas || { rutas: [], enr: [] }, O = EA.otras || {};
  const vacio = k => O[k] && O[k].vacio;
  const body = openModal('Espacio aéreo y cartas del AIP', `
    <p class="note">AIP Chile (DGAC) · ENR 5.1 · AMDT ${esc(EA.amdt)} · ${esc(EA.fecha)}. Datos interpretados automáticamente del PDF oficial: <b>contrástalos siempre con el AIP vigente y los NOTAM</b>.</p>
    <h3>Cartas</h3><div class="list">${C.rutas.map(ruta).join('')}${C.enr.map(r => lnk(r.n, r.u)).join('')}${lnk('ENR 5.1 Zonas P, R, D', EA.fuente)}</div>
    <p class="note">Cartas de aproximación visual (VAC): botón "Carta visual VAC" en la ficha de cada aeródromo que la tiene publicada (${Object.keys((EA.cartas || {}).vac || {}).length} aeródromos).</p>
    <h3>Zonas (${ZN.length})</h3>
    <div class="list">${ZN.map((z, i) => `<div class="item" data-zi="${i}"><span class="ic" style="background:${ZCOL[z.k]};color:#000">${z.k}</span><span class="tx"><b>${esc(z.id)}</b><small>${esc(z.n || z.fir)} · ${esc(zLimits(z))}${z.g ? '' : ' · <b>sin dibujar: ver AIP</b>'}</small></span></div>`).join('')}</div>
    ${TM.length ? `<h3>Áreas terminales TMA (${TM.length})</h3>
    <div class="list">${TM.map((z, i) => `<div class="item" data-ti="${i}"><span class="ic" style="background:#3b82f6;color:#fff">T</span><span class="tx"><b>${esc(z.id)}</b><small>${esc(tmaLimits(z))}${z.fr ? ' · ' + z.fr.slice(0, 2).map(esc).join(', ') : ''}${z.aprox ? ' · límite internacional aproximado' : ''}</small></span></div>`).join('')}</div>` : ''}
    <h3>Obstáculos y áreas de instrucción</h3>
    <p class="note">${vacio('enr54') ? 'ENR 5.4 (obstáculos en ruta): el AIP vigente indica «No aplicable»; no hay obstáculos publicados para dibujar. ' : ''}${vacio('enr52') ? 'ENR 5.2 (áreas de maniobras e instrucción militar): «No aplicable»; las áreas de instrucción aparecen como zonas R o D de ENR 5.1 (ej. SC-R27, SC-D11). ' : ''}Los obstáculos de cada aeródromo figuran en su ficha/carta AIP y no están en esta capa.</p>`);
  body.onclick = e => {
    const bc = e.target.closest('[data-carta]');
    if (bc) { const c = CARTAS.lista().find(x => x.id === bc.dataset.carta); if (c) { closeModal(); CARTAS.ver(c); } return; }
    const ti = e.target.closest('[data-ti]'), it = e.target.closest('[data-zi]'); if (!it && !ti) return;
    const z = ti ? TM[+ti.dataset.ti] : ZN[+it.dataset.zi]; if (!z.g) { window.open(EA.fuente, '_blank', 'noopener'); return; }
    closeModal(); showView('v-mapa');
    setTimeout(() => { MAP.map.invalidateSize(); MAP.map.fitBounds([[z.bb[0], z.bb[1]], [z.bb[2], z.bb[3]]], { maxZoom: 11, padding: [40, 40] }); }, 80);
  };
}

/* ------------------------------------------------------------------ AERÓDROMOS */
$('#ad-reg').innerHTML += REGIONES.map(r => `<option>${esc(r)}</option>`).join('');
['ad-q', 'ad-type', 'ad-use', 'ad-reg', 'ad-near'].forEach(id => $('#' + id).addEventListener('input', () => { if (id === 'ad-near' && $('#ad-near').checked && !NAV.pos) { NAV.start(); toast('Activando GPS…'); } renderAdList(); }));
function renderAdList() {
  const r = searchAd($('#ad-q').value, { type: $('#ad-type').value, use: $('#ad-use').value, reg: $('#ad-reg').value, near: $('#ad-near').checked, pos: NAV.pos });
  $('#ad-count').textContent = `${r.length} de ${AD.length} aeródromos y helipuertos · ${AD_IFIS ? 'IFIS' : 'AIP'} al ${window.AD_FECHA || ''}${IFIS.notam ? ' · NOTAM ' + fmtAt(IFIS.notam.at) : ''}`;
  $('#ad-list').innerHTML = r.slice(0, 200).map(a => adItem(a)).join('') + (r.length > 200 ? '<p class="muted">Refina la búsqueda para ver más.</p>' : '');
}
$('#ad-list').onclick = e => { const it = e.target.closest('[data-icao]'); if (it) showAd(it.dataset.icao); };

/* ------------------------------------------------------------------ NAVEGACIÓN / GPS */
const NAV = {
  on: false, sim: false, watch: null, pos: null, prev: null, gs: null, trk: null, alt: null, vs: 0, acc: null,
  route: [], idx: 1, direct: null, directFrom: null, track: [], tAir: null, lastLog: 0, wake: null, simT: null,
  loadRoute() { this.route = routePts().filter(Boolean); this.idx = 1; this.direct = null; },
  target() { return this.direct || this.route[this.idx] || null; },
  legFrom() { return this.direct ? this.directFrom : this.route[this.idx - 1]; },
  start() {
    if (this.on) return;
    if (!NATIVO && !('geolocation' in navigator)) return toast('Este dispositivo no tiene GPS disponible');
    this.on = true; setGps('wait');
    if (!this.route.length) this.loadRoute();
    if (NATIVO) this.startNativo();
    else this.watch = navigator.geolocation.watchPosition(p => this.onFix({
      la: p.coords.latitude, lo: p.coords.longitude, alt: p.coords.altitude, spd: p.coords.speed, hdg: p.coords.heading, acc: p.coords.accuracy, t: p.timestamp
    }), err => { setGps('off'); toast(err.code === 1 ? 'Permiso de ubicación denegado' : 'Sin señal GPS'); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    this.keepAwake(); renderNav();
  },
  /* Android: servicio en primer plano con notificación, para seguir registrando con la pantalla apagada
     o con otra app delante (no usa el permiso de ubicación en segundo plano). */
  async startNativo() {
    try { const p = await NP.Notif.checkPermissions(); if (p.display !== 'granted') await NP.Notif.requestPermissions(); } catch (e) { }
    if (!this.on) return;
    try {
      const id = await NP.BgGeo.addWatcher({
        backgroundTitle: 'VFR Chile', backgroundMessage: TRK.activo() ? 'VFR Chile · registrando y compartiendo el vuelo' : 'VFR Chile registrando el vuelo', requestPermissions: true, stale: false, distanceFilter: 0
      }, (l, err) => {
        if (err) {
          setGps('off');
          if (err.code === 'NOT_AUTHORIZED') { toast('Permiso de ubicación denegado'); this.stop(); } else toast('Sin señal GPS');
          return;
        }
        if (l) this.onFix({ la: l.latitude, lo: l.longitude, alt: l.altitude, spd: l.speed, hdg: l.bearing, acc: l.accuracy, t: l.time || Date.now() });
      });
      if (this.on) this.watch = id; else NP.BgGeo.removeWatcher({ id }).catch(() => { }); // se detuvo mientras se pedían permisos
    } catch (e) { setGps('off'); toast('No se pudo iniciar el GPS'); }
  },
  /* Android: el texto de la notificación solo cambia reiniciando el watcher */
  async reiniciarNativo() {
    if (!NATIVO || !this.on || this.sim || this.watch == null) return;
    const id = this.watch; this.watch = null;
    try { await NP.BgGeo.removeWatcher({ id }); } catch (e) { }
    if (this.on) this.startNativo();
  },
  stop() {
    if (this.watch != null) { if (NATIVO) NP.BgGeo.removeWatcher({ id: this.watch }).catch(() => { }); else navigator.geolocation.clearWatch(this.watch); }
    clearInterval(this.simT); this.watch = null; this.on = false; this.sim = false; setGps('off');
    if (NATIVO) { if (this.wake) NP.Awake.allowSleep().catch(() => { }); this.wake = null; }
    else if (this.wake) { this.wake.release().catch(() => { }); this.wake = null; }
    renderNav();
  },
  async keepAwake() {
    if (NATIVO) { try { await NP.Awake.keepAwake(); this.wake = true; } catch (e) { } return; }
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') this.wake = await navigator.wakeLock.request('screen'); } catch (e) { }
  },
  onFix(f) {
    setGps('on');
    const prev = this.pos; this.pos = { la: f.la, lo: f.lo }; this.acc = f.acc;
    let gs = f.spd != null && !isNaN(f.spd) ? f.spd * 1.94384 : null, trk = f.hdg != null && !isNaN(f.hdg) ? f.hdg : null;
    if (prev && this.prevT && f.t > this.prevT) {
      const dt = (f.t - this.prevT) / 3600e3, d = distNM(prev, this.pos);
      if (gs == null) gs = d / dt;
      if (trk == null && d > 0.005) trk = bearing(prev, this.pos);
      if (f.alt != null && this.altM != null) { const vs = (f.alt - this.altM) * 3.28084 / ((f.t - this.prevT) / 60000); this.vs = this.vs * 0.6 + vs * 0.4; }
    }
    this.prevT = f.t; this.altM = f.alt;
    this.gs = gs; if (trk != null && (gs == null || gs > 3)) this.trk = trk;
    this.alt = f.alt != null ? f.alt * 3.28084 : null;
    if (gs > 40 && !this.tAir) { this.tAir = Date.now(); toast('Despegue detectado: cronómetro iniciado'); }
    if (Date.now() - this.lastLog > 5000) { this.track.push([+f.la.toFixed(6), +f.lo.toFixed(6), this.alt != null ? Math.round(this.alt) : null, f.t]); this.lastLog = Date.now(); if (MAP.trail) MAP.trail.addLatLng([f.la, f.lo]); }
    this.sequence();
    MAP.updateOwn(this.pos, this.trk);
    registrarPosicion(f);
    if ($('#v-vuelo').classList.contains('active')) renderNav();
  },
  sequence() {
    if (this.direct || !this.route.length) return;
    const tgt = this.target(), from = this.legFrom(); if (!tgt || !from || this.idx >= this.route.length - 1) return;
    const d = distNM(this.pos, tgt), legD = distNM(from, tgt), x = crossTrack(from, tgt, this.pos);
    if (d < 1 || (x.atk > legD && d < 5)) { this.idx++; toast('Siguiente punto: ' + this.route[this.idx].id); if (navigator.vibrate) navigator.vibrate(200); }
  },
  simulate() {
    if (this.sim) { this.stop(); return; }
    if (!routeValid()) return toast('Define una ruta para simular');
    if (this.on) this.stop();
    this.loadRoute(); this.on = true; this.sim = true; this.track = []; this.tAir = null; if (MAP.trail) MAP.trail.setLatLngs([]);
    const r = this.route; let leg = 0, f = 0, t = Date.now(); const spd = +S.ac.tas || 100, crz = (+S.plan.cruise || 4500) / 3.28084;
    const e0 = (r[0].e || 0) / 3.28084;
    this.simT = setInterval(() => {
      t += 1000 * 10; // 10x
      const a = r[leg], b = r[leg + 1]; if (!b) { endNavigation(); toast('Simulación terminada'); return; }
      const L = distNM(a, b); f += (spd * 10 / 3600) / L;
      if (f >= 1) { f = 0; leg++; if (!r[leg + 1]) { endNavigation(); toast('Simulación terminada'); return; } }
      const p = interp(r[leg], r[leg + 1], f), total = this.track.length;
      const alt = Math.min(crz, e0 + total * 50);
      this.onFix({ la: p.la, lo: p.lo, alt, spd: spd / 1.94384, hdg: bearing(r[leg], r[leg + 1]), acc: 5, t });
    }, 1000);
    setGps('on'); toast('Simulación a 10× sobre la ruta'); showView('v-vuelo');
  }
};
function setGps(s) { const p = $('#gps-pill'); p.className = 'pill' + (s === 'on' ? '' : s === 'wait' ? ' wait' : ' off'); p.textContent = s === 'on' ? (NAV.sim ? 'SIM' : 'GPS') : s === 'wait' ? 'GPS…' : 'GPS'; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && NAV.on && !NAV.wake) NAV.keepAwake(); });

function directTo(p) {
  const r = resolve(p); if (!r) return;
  if (!NAV.pos) { NAV.start(); toast('Esperando GPS para el directo…'); const iv = setInterval(() => { if (NAV.pos) { clearInterval(iv); directTo(p); } }, 1000); setTimeout(() => clearInterval(iv), 30000); return; }
  NAV.direct = r; NAV.directFrom = { ...NAV.pos, id: 'POS', name: 'Posición' }; showView('v-vuelo'); toast('Directo a ' + r.id); renderNav();
}
/* Borra la ruta del plan, del mapa y de la navegación (conserva avión, crucero y hora de salida) */
function clearRoute() {
  const P = S.plan; P.dep = null; P.wps = []; P.dest = null; P.alt = null; P.winds = []; S.terr = null;
  NAV.route = []; NAV.idx = 1; NAV.direct = null; NAV.directFrom = null;
  if (MAP.trail) MAP.trail.setLatLngs([]);
  SOS.clear();
  if (MAP.map) MAP.map.closePopup();
  planChanged(); renderNav();
}
/* Detener la navegación quita también la ruta del mapa */
function endNavigation() { const had = routeValid(); NAV.stop(); clearRoute(); if (had) toast('Navegación detenida · ruta eliminada'); TRK.alDetenerGps(); }
$('#nav-toggle').onclick = () => {
  if (!NAV.on) return NAV.start();
  if (routeValid() && !NAV.sim && !confirm('¿Detener la navegación? También se quitará la ruta del mapa.')) return;
  endNavigation();
};
$('#nav-sim').onclick = () => NAV.sim ? endNavigation() : NAV.simulate();
$('#map-clear').onclick = () => {
  if (!routeValid() && !S.plan.dep && !S.plan.dest && !S.plan.wps.length) return toast('No hay ruta que borrar');
  if (!confirm('¿Borrar la ruta del mapa y del plan?')) return;
  if (NAV.on) { NAV.stop(); TRK.alDetenerGps(); }
  clearRoute(); toast('Ruta eliminada');
};
$('#nav-direct').onclick = () => pickAerodrome('Directo a…', p => p && directTo(p));
$('#nav-nearest').onclick = () => {
  if (!NAV.pos) { NAV.start(); return toast('Esperando posición GPS…'); }
  const list = AD.filter(a => a.la != null && !a.x && a.t !== 'H').map(a => ({ a, d: distNM(NAV.pos, a) })).sort((x, y) => x.d - y.d).slice(0, 8);
  const gs = NAV.gs > 30 ? NAV.gs : +S.ac.tas;
  const body = openModal('Aeródromos más cercanos', `<div class="list">${list.map(({ a, d }) => adItem(a, `${num(d, 1)} NM<br>${hdg(bearing(NAV.pos, a) - S.ac.mvar)}°M · ${hmm(d / gs)}`)).join('')}</div>
    <p class="note">Toca uno para navegar directo. Excluye helipuertos y aeródromos cerrados. Verifica si son de uso privado.</p>`);
  $('.list', body).onclick = e => { const it = e.target.closest('[data-icao]'); if (it) { closeModal(); directTo({ i: it.dataset.icao }); } };
};
$('#nav-gpx').onclick = () => {
  if (!NAV.track.length) return toast('Aún no hay traza registrada');
  const seg = NAV.track.map(([la, lo, alt, t]) => `   <trkpt lat="${la}" lon="${lo}">${alt != null ? `<ele>${(alt / 3.28084).toFixed(0)}</ele>` : ''}<time>${new Date(t).toISOString()}</time></trkpt>`).join('\n');
  saveFile(`traza-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.gpx`, `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="VFR Chile" xmlns="http://www.topografix.com/GPX/1/1">\n <trk><name>Vuelo ${new Date().toLocaleDateString('es-CL')}</name><trkseg>\n${seg}\n </trkseg></trk>\n</gpx>\n`, 'application/gpx+xml');
};

/* ------------------------------------------------------------------ SEGUIMIENTO EN VIVO
   Envía la posición a un Worker de Cloudflare (carpeta worker/) para que otros sigan el vuelo en seguir.html.
   Sin TRACK_API, o si el servidor no responde, la app funciona igual y el botón lo explica.
   No usa temporizadores: cada posición del GPS decide si toca enviar (registrarPosicion). */
const TRACK_API = 'https://vfr-chile-track.vfrchile.workers.dev'; /* URL del Worker publicado, sin "/" final; p. ej. 'https://vfr-chile-track.TU-SUBDOMINIO.workers.dev' */
const TRACK_VISOR = 'https://rodri780601-ship-it.github.io/VFR-Chile/seguir.html#';
const TRK_KEY = 'vfrchile.track', TRK_COLA_MAX = 5000, TRK_LOTE = 200;
const hhmmZ = d => String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
const esperar = ms => new Promise(r => setTimeout(r, ms));
function registrarPosicion(fix) { try { TRK.registrar(fix); } catch (e) { } }

const TRK = {
  s: null,          // sesión: {id, token, expira, creado, reg, tipo, dep, dest, eta, estado, cola, ultT, ultOk, ultIntento, fallos, prox, aterrizar, redespegar}
  enviando: false, lento: null, ultTrk: null,
  cargar() {
    try {
      const s = JSON.parse(localStorage.getItem(TRK_KEY));
      if (s && s.id && s.token && s.expira > Date.now()) { s.cola = Array.isArray(s.cola) ? s.cola : []; s.fallos = 0; s.prox = 0; this.s = s; }
      else localStorage.removeItem(TRK_KEY);
    } catch (e) { }
    this.pintar();
  },
  guardar() { try { if (this.s) localStorage.setItem(TRK_KEY, JSON.stringify(this.s)); else localStorage.removeItem(TRK_KEY); } catch (e) { } },
  activo() { if (this.s && Date.now() > this.s.expira) this.terminarLocal(); return !!this.s; },
  link() { return TRACK_VISOR + this.s.id; },

  async api(method, path, body, token) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null, to = ctl && setTimeout(() => ctl.abort(), 15000);
    try {
      const h = {}; if (body !== undefined) h['Content-Type'] = 'application/json'; if (token) h.Authorization = 'Bearer ' + token;
      const r = await fetch(TRACK_API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal: ctl ? ctl.signal : undefined });
      let j = null; try { j = await r.json(); } catch (e) { }
      return { st: r.status, j, ra: +r.headers.get('Retry-After') || 0 };
    } catch (e) { return { st: 0, j: null, ra: 0 }; }
    finally { if (to) clearTimeout(to); }
  },

  /* Llamada desde NAV.onFix con cada posición */
  registrar(f) {
    if (!this.activo()) return;
    const s = this.s, ahora = Date.now(), gs = NAV.gs;
    // Aterrizaje: menos de 30 kt durante 2 min después del despegue. Nuevo despegue: más de 40 kt.
    if (s.estado === 'en_vuelo' && NAV.tAir) {
      if (gs != null && gs < 30) {
        if (!this.lento) this.lento = ahora;
        else if (ahora - this.lento >= 120e3 && !s.aterrizar) { s.aterrizar = true; toast('Aterrizaje detectado: se informará en el seguimiento'); }
      } else { this.lento = null; if (s.aterrizar && gs > 40) s.aterrizar = false; }
    } else if (s.estado === 'aterrizado' && gs > 40 && !s.redespegar) s.redespegar = true;

    // Muestreo: un punto cada 5 s, o antes (≥1 s) si el track cambia más de 15°
    const t = NAV.sim ? ahora : Math.round(f.t || ahora), dt = t - (s.ultT || 0);
    const giro = this.ultTrk != null && NAV.trk != null && Math.abs(((NAV.trk - this.ultTrk + 540) % 360) - 180) > 15;
    if ((s.estado === 'en_vuelo' || s.redespegar) && !s.aterrizar && dt > 0 && (dt >= 5000 || (giro && dt >= 1000))) {
      const r = (v, min, max) => v != null && isFinite(v) && v >= min && v <= max ? Math.round(v) : null;
      s.cola.push({ t, lat: +f.la.toFixed(6), lon: +f.lo.toFixed(6), alt_ft: r(NAV.alt, -2000, 60000), gs_kt: r(gs, 0, 1000),
        trk: NAV.trk != null ? Math.round(norm(NAV.trk)) % 360 : null, vs_fpm: r(NAV.vs, -20000, 20000), acc_m: r(f.acc, 0, 100000) });
      if (s.cola.length > TRK_COLA_MAX) s.cola.splice(0, s.cola.length - TRK_COLA_MAX);
      s.ultT = t; this.ultTrk = NAV.trk; this.guardar();
    }
    this.quizasEnviar();
    this.pintar();
  },

  /* Decide si toca enviar: cada ≥15 s o con ≥20 puntos; con fallos, espera creciente (s.prox) */
  quizasEnviar(forzar) {
    const s = this.s; if (!s || this.enviando || !TRACK_API) return;
    const ahora = Date.now(); if (ahora < (s.prox || 0)) return;
    if (s.cola.length && (forzar || s.aterrizar || s.redespegar || ahora - (s.ultIntento || 0) >= 15000 || s.cola.length >= 20)) return this.enviar();
    if (!s.cola.length && (s.aterrizar || s.redespegar)) return this.cambiarEstado();
  },
  falla(s) { s.fallos = (s.fallos || 0) + 1; s.prox = Date.now() + Math.min(300e3, 5000 * 2 ** Math.min(s.fallos - 1, 6)); },
  async enviar() {
    const s = this.s; this.enviando = true; s.ultIntento = Date.now();
    const lote = s.cola.slice(0, TRK_LOTE);
    const r = await this.api('POST', `/track/${s.id}/pos`, lote, s.token);
    this.enviando = false;
    if (this.s !== s) return;
    if (r.st === 200) { s.cola.splice(0, lote.length); s.fallos = 0; s.ultOk = Date.now(); s.prox = Date.now() + 5000; } // el servidor acepta 1 lote cada 5 s
    else if (r.st === 429) s.prox = Date.now() + (r.ra || 5) * 1000;
    else if (r.st === 404 || r.st === 409) return this.perdida();
    else if (r.st === 400 || r.st === 413) s.cola.splice(0, lote.length); // lote rechazado: no bloquear la cola
    else this.falla(s);
    this.guardar(); this.pintar();
  },
  async cambiarEstado() {
    const s = this.s, nuevo = s.aterrizar ? 'aterrizado' : 'en_vuelo';
    this.enviando = true; s.ultIntento = Date.now();
    const r = await this.api('PATCH', `/track/${s.id}`, { estado: nuevo }, s.token);
    this.enviando = false;
    if (this.s !== s) return;
    if (r.st === 200) {
      s.estado = nuevo; s.aterrizar = s.redespegar = false; s.fallos = 0; s.ultOk = Date.now(); this.lento = null;
      if (r.j && r.j.expira) s.expira = r.j.expira;
      toast(nuevo === 'aterrizado' ? 'Seguimiento: aterrizaje informado' : 'Seguimiento: nuevo despegue informado');
    } else if (r.st === 404 || r.st === 409) return this.perdida();
    else this.falla(s);
    this.guardar(); this.pintar();
  },
  alVolverConexion() { if (this.s) { this.s.prox = 0; this.quizasEnviar(true); } },
  perdida() { this.terminarLocal(); toast('El seguimiento terminó o expiró en el servidor', 4000); },
  terminarLocal() {
    if (!this.s) return;
    this.s = null; this.lento = null; this.ultTrk = null; this.guardar(); this.pintar();
    NAV.reiniciarNativo(); // vuelve al texto normal de la notificación
  },

  sinSenal() { const s = this.s; return !!s && (s.fallos > 0 || (s.cola.length > 0 && Date.now() - (s.ultOk || s.creado) > 90e3)); },
  pintar() {
    const p = $('#trk-pill'), b = $('#nav-share'); if (!p || !b) return;
    $('.topbar').classList.toggle('trk-on', !!this.s);
    if (!this.s) { p.classList.add('hidden'); b.textContent = 'Compartir seguimiento'; b.classList.remove('on'); return; }
    const n = this.s.cola.length, mal = this.sinSenal();
    const txt = mal ? `SIN SEÑAL · ${n} pendiente${n === 1 ? '' : 's'}` : 'EN VIVO';
    if (p.textContent !== txt) p.textContent = txt;
    p.classList.toggle('wait', mal); p.classList.remove('hidden');
    b.textContent = 'Seguimiento en vivo · ver enlace'; b.classList.add('on');
  },

  rutaTxt(s) { return s.dep && s.dest ? `${s.dep} → ${s.dest}` : ''; },
  texto() {
    const s = this.s, ruta = this.rutaTxt(s);
    let t = `Sigue mi vuelo${s.reg ? ' ' + s.reg : ''}${ruta ? ' ' + ruta : ''} en vivo: ${this.link()}.`;
    if (s.eta) { const d = new Date(s.eta); t += ` ETA ${hhmm(d)} (${hhmmZ(d)} UTC).`; }
    return t;
  },
  async compartir() {
    const text = this.texto();
    if (NATIVO) { try { await NP.Share.share({ title: 'Seguimiento de vuelo', text, dialogTitle: 'Compartir seguimiento' }); return true; } catch (e) { return false; } }
    if (navigator.share) { try { await navigator.share({ text }); return true; } catch (e) { return e && e.name === 'AbortError'; } }
    return false;
  },
  async copiar(input) {
    const v = input.value;
    try { await navigator.clipboard.writeText(v); return toast('Enlace copiado'); } catch (e) { }
    try { input.focus(); input.select(); if (document.execCommand('copy')) return toast('Enlace copiado'); } catch (e) { }
    toast('Mantén presionado el enlace para copiarlo');
  },

  /* ETA "HH:MM" local → Date (hoy, o mañana si ya pasó hace más de 6 h). '' → null; inválida → undefined */
  etaDe(v) {
    v = (v || '').trim(); if (!v) return null;
    const m = /^(\d{1,2}):?(\d{2})$/.exec(v); if (!m || +m[1] > 23 || +m[2] > 59) return undefined;
    const d = new Date(); d.setHours(+m[1], +m[2], 0, 0);
    if (d.getTime() < Date.now() - 6 * 3600e3) d.setDate(d.getDate() + 1);
    return d;
  },
  etaSugerida() {
    if (!routeValid()) return null;
    const c = computePlan(); if (!c || !isFinite(c.ete)) return null;
    return new Date(Math.max(Date.now(), c.t0.getTime()) + c.ete * 3600e3);
  },
  etaUtc(inp, out) { const f = () => { const d = this.etaDe(inp.value); out.textContent = d ? `${hhmmZ(d)} UTC · ${d.toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric' })}` : d === undefined ? 'Formato HH:MM (24 h)' : 'Sin ETA'; }; inp.oninput = f; f(); },

  abrir() {
    if (!TRACK_API) return openModal('Compartir seguimiento', `<div class="alert warn">El seguimiento en vivo todavía no está configurado en esta versión: falta publicar el servidor de seguimiento.</div>
      <p class="note">El resto de la app funciona normalmente.</p>`);
    if (this.activo()) return this.verActivo();
    this.formulario();
  },
  avisoWeb() { return NATIVO ? '' : '<div class="alert warn">En el navegador, el envío se pausa con la pantalla apagada o si cambias de app. Mantén VFR Chile a la vista durante el vuelo (la pantalla se mantiene encendida mientras navegas). La app Android sigue enviando en segundo plano.</div>'; },
  formulario() {
    const pts = routeValid() ? routePts() : null, eta = this.etaSugerida();
    const body = openModal('Compartir seguimiento', `
      <p class="note">Crea un enlace para que otras personas vean tu posición en vivo durante el vuelo. No se piden ni se envían nombre, teléfono ni correo.</p>
      <div class="field"><label for="tk-reg">Matrícula</label><input id="tk-reg" maxlength="12" autocapitalize="characters" autocomplete="off" value="${esc(S.ac.reg || '')}"></div>
      <div class="field"><label for="tk-tipo">Tipo de aeronave</label><input id="tk-tipo" maxlength="24" autocomplete="off" value="${esc(S.ac.type || '')}"></div>
      ${pts ? `<label class="chk"><input id="tk-ruta" type="checkbox" checked> Compartir la ruta planificada (${esc(pts.map(p => p.id).join(' → '))})</label>` : '<p class="note">Sin ruta planificada: solo se compartirá la posición.</p>'}
      <div class="field" style="margin-top:10px"><label for="tk-eta">ETA (hora local, 24 h)</label><input id="tk-eta" inputmode="numeric" maxlength="5" placeholder="HH:MM" autocomplete="off" value="${eta ? hhmm(eta) : ''}"><small id="tk-eta-utc" class="muted"></small></div>
      <p class="note">Quien tenga el enlace verá tu posición, altitud y velocidad hasta que detengas el seguimiento o, como máximo, 12 horas. Los datos se borran 2 horas después del aterrizaje.</p>
      ${this.avisoWeb()}
      <div id="tk-msg"></div>
      <div class="btn-grid" style="margin-top:12px"><button id="tk-crear" class="btn primary" type="button">Crear enlace y compartir</button><button id="tk-cancel" class="btn" type="button">Cancelar</button></div>`);
    this.etaUtc($('#tk-eta', body), $('#tk-eta-utc', body));
    $('#tk-cancel', body).onclick = closeModal;
    $('#tk-crear', body).onclick = () => this.crear(body, pts);
  },
  async crear(body, pts) {
    const msg = m => { $('#tk-msg', body).innerHTML = m; }, btn = $('#tk-crear', body);
    const eta = this.etaDe($('#tk-eta', body).value);
    if (eta === undefined) return msg('<div class="alert bad">Revisa la ETA: usa el formato HH:MM (24 h).</div>');
    const reg = $('#tk-reg', body).value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12), tipo = $('#tk-tipo', body).value.trim().slice(0, 24);
    const conRuta = !!(pts && $('#tk-ruta', body) && $('#tk-ruta', body).checked);
    const ruta = conRuta ? pts.map(p => ({ id: String(p.id).slice(0, 16), lat: +p.la.toFixed(5), lon: +p.lo.toFixed(5) })) : [];
    const c = routeValid() ? computePlan() : null, ahora = Date.now();
    const salida = NAV.tAir || (c && Math.abs(c.t0.getTime() - ahora) < 20 * 3600e3 ? c.t0.getTime() : null);
    btn.disabled = true; msg('<p class="note">Creando enlace…</p>');
    const r = await this.api('POST', '/track', { matricula: reg, tipo, ruta, salida, eta: eta ? eta.getTime() : null });
    btn.disabled = false;
    if (r.st !== 201 || !r.j || !r.j.id) {
      return msg(`<div class="alert bad">${r.st === 0 ? 'No se pudo conectar con el servidor de seguimiento. Revisa la conexión e inténtalo de nuevo.'
        : r.st === 429 ? esc((r.j && r.j.mensaje) || 'Demasiados seguimientos creados. Intenta más tarde.')
          : `El servidor de seguimiento no respondió correctamente (código ${r.st}).`} La navegación funciona igual.</div>`);
    }
    this.s = { id: r.j.id, token: r.j.token, expira: r.j.expira, creado: ahora, reg, tipo, dep: conRuta ? ruta[0].id : '', dest: conRuta ? ruta[ruta.length - 1].id : '',
      eta: eta ? eta.getTime() : null, estado: 'en_vuelo', cola: [], ultT: 0, ultOk: 0, ultIntento: 0, fallos: 0, prox: 0 };
    this.lento = null; this.ultTrk = null;
    this.guardar(); this.pintar();
    if (!NAV.on) NAV.start(); else NAV.reiniciarNativo();
    this.verActivo();
    this.compartir();
  },
  verActivo() {
    const s = this.s; if (!s) return;
    const n = s.cola.length, mal = this.sinSenal(), link = this.link();
    const est = s.aterrizar ? 'Aterrizaje detectado (informando…)' : s.estado === 'aterrizado' ? 'Aterrizado' : 'En vuelo';
    const body = openModal('Seguimiento en vivo', `
      <div class="alert ${mal ? 'warn' : 'ok'}" style="margin-top:0">${mal ? `Sin señal: ${n} posición${n === 1 ? '' : 'es'} pendiente${n === 1 ? '' : 's'}. Se enviarán al recuperar la conexión.` : s.ultOk ? 'Compartiendo tu posición en vivo.' : 'Enlace creado. La primera posición se envía al recibir señal GPS.'}</div>
      ${!NAV.on ? '<div class="alert warn">El GPS está detenido: no se envían posiciones. <button id="tk-gps" class="btn small" type="button">Iniciar GPS</button></div>' : ''}
      <div class="field" style="margin-top:10px"><label for="tk-link">Enlace para seguir el vuelo</label><input id="tk-link" class="trk-link" readonly value="${esc(link)}"></div>
      <div class="btn-grid"><button id="tk-share" class="btn primary" type="button">Compartir</button>
        <a class="btn" style="text-align:center;text-decoration:none;color:inherit" href="https://wa.me/?text=${encodeURIComponent(this.texto())}" target="_blank" rel="noopener">WhatsApp</a>
        <button id="tk-copy" class="btn" type="button">Copiar enlace</button></div>
      <div class="kv">${s.reg || s.tipo ? `<span>Aeronave</span><b>${esc([s.reg, s.tipo].filter(Boolean).join(' · '))}</b>` : ''}
        ${this.rutaTxt(s) ? `<span>Ruta</span><b>${esc(this.rutaTxt(s))}</b>` : ''}
        <span>Estado</span><b>${est}</b>
        <span>Pendientes</span><b>${n}</b>
        <span>Expira</span><b>${hhmm(new Date(s.expira))} (${hhmmZ(new Date(s.expira))} UTC)</b></div>
      <div class="field"><label for="tk-eta">ETA (hora local, 24 h)</label><div style="display:flex;gap:6px"><input id="tk-eta" inputmode="numeric" maxlength="5" placeholder="HH:MM" autocomplete="off" value="${s.eta ? hhmm(new Date(s.eta)) : ''}" style="flex:1"><button id="tk-eta-ok" class="btn small" type="button">Actualizar ETA</button></div><small id="tk-eta-utc" class="muted"></small></div>
      ${this.avisoWeb()}
      <div id="tk-msg"></div>
      <button id="tk-stop" class="btn danger" type="button" style="width:100%;margin-top:12px">Detener seguimiento</button>`);
    this.etaUtc($('#tk-eta', body), $('#tk-eta-utc', body));
    $('#tk-share', body).onclick = async () => { if (!(await this.compartir())) this.copiar($('#tk-link', body)); };
    $('#tk-copy', body).onclick = () => this.copiar($('#tk-link', body));
    const g = $('#tk-gps', body); if (g) g.onclick = () => { NAV.start(); closeModal(); };
    $('#tk-eta-ok', body).onclick = async () => {
      const d = this.etaDe($('#tk-eta', body).value); if (d === undefined) return toast('ETA: usa el formato HH:MM');
      const r = await this.api('PATCH', `/track/${s.id}`, { eta: d ? d.getTime() : null }, s.token);
      if (r.st === 200) { s.eta = d ? d.getTime() : null; this.guardar(); toast('ETA actualizada'); this.verActivo(); }
      else if (r.st === 404 || r.st === 409) { closeModal(); this.perdida(); }
      else toast('No se pudo actualizar la ETA: sin conexión con el servidor');
    };
    $('#tk-stop', body).onclick = () => this.preguntarDetener();
  },
  preguntarDetener(intro) {
    const body = openModal('Detener seguimiento', `${intro || ''}
      <p>Al finalizar, el enlace mostrará «Finalizado» durante 2 horas y luego se borrarán todos los datos. También puedes borrarlos ahora.</p>
      <div id="tk-msg"></div>
      <div class="btn-grid" style="margin-top:12px">
        <button class="btn danger" data-d="fin" type="button">Finalizar seguimiento</button>
        <button class="btn" data-d="borrar" type="button">Finalizar y borrar ahora</button>
        <button class="btn" data-d="no" type="button">${intro ? 'Mantener enlace activo' : 'Cancelar'}</button></div>`);
    body.onclick = async e => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      if (b.dataset.d === 'no') return closeModal();
      body.querySelectorAll('[data-d]').forEach(x => x.disabled = true);
      $('#tk-msg', body).innerHTML = '<p class="note">Avisando al servidor…</p>';
      await this.detener(b.dataset.d === 'borrar');
      closeModal();
    };
  },
  async detener(borrar) {
    const s = this.s; if (!s) return;
    if (!borrar && s.cola.length) { // últimos puntos pendientes
      for (let i = 0; i < 20 && this.enviando; i++) await esperar(250);
      const w = (s.prox || 0) - Date.now(); if (w > 0 && w <= 6000) await esperar(w);
      if (this.s === s && !this.enviando) await this.enviar();
      if (this.s !== s) return;
    }
    const r = borrar ? await this.api('DELETE', `/track/${s.id}`, undefined, s.token) : await this.api('PATCH', `/track/${s.id}`, { estado: 'finalizado' }, s.token);
    this.terminarLocal();
    if (r.st === 200 || r.st === 204 || r.st === 404) toast(borrar ? 'Seguimiento finalizado y borrado' : 'Seguimiento finalizado');
    else toast(`Seguimiento detenido en la app. El servidor no respondió: el enlace expira solo a las ${hhmm(new Date(s.expira))}.`, 5000);
  },
  /* Al detener el GPS con una sesión activa */
  alDetenerGps() {
    if (!this.activo()) return;
    this.preguntarDetener('<div class="alert warn" style="margin-top:0">El GPS se detuvo, pero el enlace de seguimiento sigue compartido. Quien lo mire verá «Sin señal».</div>');
  },
  /* Bloque para la ventana SOS */
  sosHtml() {
    if (!this.activo()) return '';
    return `<h3>Seguimiento en vivo</h3><div class="field"><input id="sos-trk" class="trk-link" readonly value="${esc(this.link())}"></div>
      <div class="btn-grid"><button class="btn" data-s="trk" type="button">Compartir enlace</button><button class="btn" data-s="trkc" type="button">Copiar enlace</button></div>`;
  }
};
TRK.cargar();
$('#nav-share').onclick = () => TRK.abrir();
$('#trk-pill').onclick = () => TRK.abrir();

function setT(id, v) { const el = $('#' + id); if (el && el.textContent !== String(v)) el.textContent = v; }
function renderNav() {
  const mv = +S.ac.mvar || 0;
  $('#nav-toggle').textContent = NAV.on && !NAV.sim ? 'Detener GPS' : 'Iniciar GPS';
  $('#nav-toggle').classList.toggle('on', NAV.on && !NAV.sim);
  $('#nav-sim').textContent = NAV.sim ? 'Detener sim.' : 'Simular';
  $('#nav-sim').classList.toggle('on', NAV.sim);
  $('#t-fuel-u').textContent = S.ac.unit;
  const pos = NAV.pos, tgt = NAV.target(), from = NAV.legFrom();
  setT('t-gs', NAV.gs != null ? num(NAV.gs) : '—');
  setT('t-alt', NAV.alt != null ? num(Math.round(NAV.alt / 10) * 10) : '—');
  const tt = TERR.get(NAV.route), lm = tt && !NAV.direct ? tt.legs[NAV.idx - 1] : null;
  const zk = pos0 => {
    if (!pos0) return '';
    return zonesAt(pos0).map(z => { const v = NAV.alt != null ? zVert(z, NAV.alt) : null; return `${z.id}|${v}`; }).concat(tmaAt(pos0).map(z => z.id)).join(',');
  };
  const zkey = zk(NAV.pos);
  if (zkey !== MAP.zkey) {
    MAP.zkey = zkey;
    $('#nav-zone').innerHTML = (NAV.pos ? zonesAt(NAV.pos).map(z => {
      const v = NAV.alt != null ? zVert(z, NAV.alt) : null;
      return `<div class="alert ${v === false ? 'ok' : z.k === 'P' ? 'bad' : 'warn'}">Dentro de ${esc(z.id)} (${ZNOM[z.k]}${z.n ? ' · ' + esc(z.n) : ''}) · ${esc(zLimits(z))}${v === false ? ' · tu altitud está fuera de los límites' : ''}</div>`;
    }).join('') : '') + (NAV.pos ? tmaAt(NAV.pos).map(z => `<div class="alert ok">En ${esc(z.id)} · ${esc(tmaLimits(z))}${z.fr ? ' · ' + z.fr.slice(0, 2).map(esc).join(', ') : ''}</div>`).join('') : '');
  }
  setT('t-msa', lm ? num(lm.msa) : '—');
  $('#t-msa').parentElement.classList.toggle('low', !!(lm && NAV.alt != null && NAV.alt < lm.msa));
  setT('t-trk', NAV.trk != null ? hdg(NAV.trk - mv) : '—');
  setT('t-vs', NAV.alt != null && NAV.prevT ? (Math.abs(NAV.vs) < 50 ? '0' : (NAV.vs > 0 ? '+' : '') + num(Math.round(NAV.vs / 10) * 10)) : '—');
  setT('t-acc', NAV.acc != null ? num(NAV.acc) : '—');
  let brgT = null, dtkT = null;
  if (pos && tgt) {
    const d = distNM(pos, tgt); brgT = bearing(pos, tgt);
    setT('t-dwp', num(d, d < 10 ? 1 : 0)); setT('t-bwp', hdg(brgT - mv));
    const gs = NAV.gs > 20 ? NAV.gs : null; setT('t-ewp', gs ? hmm(d / gs) : '—');
    if (from) { dtkT = bearing(from, tgt); const x = crossTrack(from, tgt, pos); setT('t-dtk', hdg(dtkT - mv)); setT('t-xtk', Math.abs(x.xtk) < 0.05 ? '0.0' : num(Math.abs(x.xtk), 1) + (x.xtk > 0 ? ' D' : ' I')); }
    let rem = d; if (!NAV.direct) for (let i = NAV.idx; i < NAV.route.length - 1; i++) rem += distNM(NAV.route[i], NAV.route[i + 1]);
    setT('t-dds', num(rem)); setT('t-eta', gs ? hhmm(new Date(Date.now() + rem / gs * 3600e3)) : '—');
    $('#nav-target').textContent = `${NAV.direct ? 'DIRECTO → ' : '→ '}${tgt.id}${tgt.name && tgt.name !== tgt.id ? ' · ' + tgt.name : ''}`;
  } else {
    ['t-dwp', 't-bwp', 't-ewp', 't-dtk', 't-xtk', 't-dds', 't-eta'].forEach(i => setT(i, '—'));
    $('#nav-target').textContent = tgt ? `→ ${tgt.id} (esperando GPS)` : 'Sin destino activo · define una ruta en Plan o usa "Directo a"';
  }
  const ff = +S.ac.ff || 0;
  if (NAV.tAir) {
    const h = (Date.now() - NAV.tAir) / 3600e3, rem = (+S.ac.fuel || 0) - (+S.ac.taxi || 0) - ff * h;
    setT('t-time', hmm(h)); setT('t-fuel', num(rem, 0)); setT('t-end', ff ? hmm(rem / ff) : '—');
  } else { setT('t-time', '—'); setT('t-fuel', num(+S.ac.fuel || 0)); setT('t-end', ff ? hmm(((+S.ac.fuel || 0) - (+S.ac.taxi || 0)) / ff) : '—'); }
  drawHsi(NAV.trk, brgT, dtkT);
  const legs = NAV.route.length ? NAV.route : routePts().filter(Boolean);
  $('#nav-legs').innerHTML = legs.length ? legs.map((p, i) => {
    const cls = !NAV.direct && i === NAV.idx ? 'active' : (!NAV.direct && i < NAV.idx && NAV.on ? 'done' : '');
    const d = pos ? distNM(pos, p) : null;
    return `<div class="item ${cls}" data-leg="${i}"><span class="ic">${i + 1}</span><span class="tx"><b>${esc(p.id)}</b><small>${esc(p.ad ? p.ad.n : p.name)}${p.ad && p.ad.q ? ' · ' + esc(p.ad.q) : ''}</small></span><span class="rt">${d != null ? num(d, 1) + ' NM' : ''}</span></div>`;
  }).join('') : '<p class="muted">Sin ruta.</p>';
}
$('#nav-legs').onclick = e => { const it = e.target.closest('[data-leg]'); if (!it || !NAV.route.length) return; const i = +it.dataset.leg; if (i === 0) return; NAV.direct = null; NAV.idx = i; toast('Navegando hacia ' + NAV.route[i].id); renderNav(); };

/* HSI simplificado: rosa de rumbos girando con el track; aguja amarilla al waypoint; línea de DTK */
let hsiBuilt = false;
function drawHsi(trk, brgT, dtkT) {
  const svg = $('#hsi'); const mv = +S.ac.mvar || 0;
  if (!hsiBuilt) {
    let ticks = '';
    for (let a = 0; a < 360; a += 5) {
      const long = a % 30 === 0, r1 = long ? 78 : (a % 10 === 0 ? 84 : 88);
      ticks += `<line x1="0" y1="${-r1}" x2="0" y2="-94" transform="rotate(${a})" stroke="#9fb3cf" stroke-width="${long ? 2 : 1}"/>`;
      if (long) { const lbl = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a] || String(a / 10); ticks += `<text x="0" y="-62" transform="rotate(${a})" text-anchor="middle" font-size="${'NESW'.includes(lbl) ? 15 : 12}" font-weight="700" fill="${lbl === 'N' ? '#f5b301' : '#e8eef7'}">${lbl}</text>`; }
    }
    svg.innerHTML = `<circle r="104" fill="#0a1220" stroke="#24344d" stroke-width="2"/>
      <g id="hsi-rose">${ticks}<g id="hsi-dtk"><line x1="0" y1="-56" x2="0" y2="56" stroke="#d946ef" stroke-width="3" stroke-dasharray="6 5"/></g>
        <g id="hsi-brg"><path d="M0 -96 L7 -80 L2 -80 L2 60 L-2 60 L-2 -80 L-7 -80 Z" fill="#f5b301"/></g></g>
      <path d="M0 -104 L-7 -114 L7 -114 Z" fill="#fff"/>
      <path d="M0 -18 L3 -4 L16 3 L16 6 L3 3 L2 13 L6 16 L6 18 L0 17 L-6 18 L-6 16 L-2 13 L-3 3 L-16 6 L-16 3 L-3 -4 Z" fill="#fff"/>
      <rect x="-30" y="24" width="60" height="38" rx="8" fill="#0a1220" fill-opacity=".9" stroke="#24344d"/>
      <text id="hsi-trk" x="0" y="48" text-anchor="middle" font-size="22" font-weight="800" fill="#5fd3ff">---</text>
      <text x="0" y="58" text-anchor="middle" font-size="8.5" fill="#8a9bb4">TRK °M</text>`;
    hsiBuilt = true;
  }
  const t = trk != null ? trk - mv : 0; // rosa en grados magnéticos
  $('#hsi-rose').setAttribute('transform', `rotate(${-t})`);
  $('#hsi-trk').textContent = trk != null ? hdg(trk - mv) : '---';
  const b = $('#hsi-brg'), k = $('#hsi-dtk');
  if (brgT != null) { b.style.display = ''; b.setAttribute('transform', `rotate(${brgT - mv})`); } else b.style.display = 'none';
  if (dtkT != null) { k.style.display = ''; k.setAttribute('transform', `rotate(${dtkT - mv})`); } else k.style.display = 'none';
}

/* ------------------------------------------------------------------ NOTAM y aeródromos desde el IFIS
   La API del IFIS (aipchile.dgac.gob.cl/api) no envía cabeceras CORS: el navegador no la puede consultar directo.
   Android: CapacitorHttp hace la petición desde el teléfono, sin esa restricción.
   Web: se pide al Worker (TRACK_API + /ifis/notam y /ifis/aerodrome), que la consulta como máximo una vez
   cada 5 min (NOTAM) o 6 h (aeródromos) y, si el IFIS falla, entrega la última copia marcada como desactualizada.
   NOTAM: al abrir y cada 10 min con la app visible. Aeródromos: una vez al día. Todo queda guardado en el dispositivo. */
const IFIS_API = 'https://aipchile.dgac.gob.cl/api/', IFIS_UA = 'VFR-Chile/1.0 (Android)';
const NOTAM_KEY = 'vfrchile.notam', NOTAM_CADA = 10 * 60e3, AD_CADA = 24 * 3600e3;
const fmtAt = ts => { const d = new Date(ts), z = n => String(n).padStart(2, '0'); return `${z(d.getDate())}-${z(d.getMonth() + 1)} ${hhmm(d)}`; };
/* Fecha/hora NOTAM "AAMMDDHHMM" (UTC), "PERM" o con "EST" (estimada) */
function notamFecha(s) {
  s = String(s || '').trim(); if (!s) return ''; if (/^PERM/i.test(s)) return 'permanente';
  const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*(EST)?/i.exec(s); if (!m) return s;
  return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]} UTC${m[6] ? ' (estimada)' : ''}`;
}
function notamDesde(s) { const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(s || '')); return m ? Date.UTC(2000 + +m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null; }

/* Convierte un registro de /api/aerodrome al formato compacto de data/aerodromos.js (la región se conserva del registro previo) */
function apiToAd(b, prev) {
  const TT = { 1: 'C', 3: 'M', 7: 'H' };
  const s = v => v == null ? '' : String(v).replace(/\r/g, '').trim();
  const obs = s(b.Observaciones).replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n').trim();
  const fld = k => { const m = new RegExp(String.raw`^[ \t]*${k}[ \t]*:[ \t]*(.*\S)`, 'mi').exec(obs); return m ? m[1].trim() : ''; };
  const et = s(b.Elevacion);
  const ftOf = t => { const m = /(-?\d+(?:[.,]\d+)?)\s*ft/i.exec(t) || /\/\s*(-?\d+(?:[.,]\d+)?)/.exec(t) || /m\s+(-?\d+(?:[.,]\d+)?)\s*$/.exec(t); return m ? Math.round(+m[1].replace(',', '.')) : null; };
  const a = {
    i: s(b.DesignadorOaci), ia: s(b.DesignadorIata), n: s(b.Aerodromo), t: TT[b.AerodromoTipoId] || (prev && prev.t) || 'C', p: b.Publico ? 1 : 0,
    r: prev ? prev.r : '', f: s(b.Fir), la: b.Latitud, lo: b.Longitud, e: prev && prev.et === et && prev.e != null ? prev.e : ftOf(et), et,
    h: s(b.HorasOperacion), m: b.Met ? 1 : 0, s: b.ServicioAts ? 1 : 0, q: s(b.Frecuencia), qd: s(b.FrecuenciaDistintivo), qo: s(b.FrecuenciaObservacion),
    so: s(b.ServicioAtsObservacion), a: s(b.AipLinkNombre), u: s(b.AipLink), ad: fld('Adm(?:inistra(?:dor|dora|ci[oó]n)?)?'), us: fld('Uso'), o: obs, x: b.Cerrado ? 1 : 0
  };
  for (const k of Object.keys(a)) if (a[k] === '' || a[k] == null || (a[k] === 0 && k !== 'p')) delete a[k];
  return a;
}

const IFIS = {
  notam: null, errNotam: null, busy: {},
  /* true si se pueden mostrar NOTAM dentro de la app (si no, se enlaza al IFIS) */
  usable() { return NATIVO || (!!TRACK_API && !(this.errNotam && !this.notam)); },
  async post(path) {
    if (!NATIVO) {
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), 25000);
      try {
        const r = await fetch(TRACK_API + '/ifis/' + path, { signal: ac.signal, cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = await r.json();
        if (!Array.isArray(d)) throw new Error('Respuesta inesperada del servidor');
        return { d, at: Date.parse(r.headers.get('X-Actualizado') || '') || Date.now(), stale: r.headers.get('X-Datos-Desactualizados') === '1' };
      } finally { clearTimeout(t); }
    }
    const r = await NP.Http.request({
      method: 'POST', url: IFIS_API + path, data: {}, connectTimeout: 20000, readTimeout: 60000,
      headers: { 'User-Agent': IFIS_UA, 'Content-Type': 'application/json', Accept: 'application/json' }
    });
    if (r.status < 200 || r.status >= 300) throw new Error('HTTP ' + r.status);
    const d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    if (!Array.isArray(d)) throw new Error('Respuesta inesperada del IFIS');
    return { d, at: Date.now(), stale: false };
  },
  async actualizarNotam() {
    if (this.busy.notam) return this.busy.notam;
    return (this.busy.notam = (async () => {
      try {
        const { d: j, at, stale } = await this.post('notam');
        const items = j.filter(n => n && n.CasillaA && String(n.Tipo).toUpperCase() !== 'C')
          .map(n => ({ s: n.Serie, a: String(n.CasillaA).trim(), b: n.CasillaB, c: n.CasillaC, d: n.CasillaD || '', e: n.Texto || n.CasillaE || '' }));
        this.notam = { at, items, stale }; this.errNotam = null;
        try { localStorage.setItem(NOTAM_KEY, JSON.stringify(this.notam)); } catch (e) { }
        if ($('#v-ad').classList.contains('active')) renderAdList();
      } catch (e) { this.errNotam = e; }
      finally { this.busy.notam = null; }
    })());
  },
  async actualizarAd(forzar) {
    let c = null; try { c = JSON.parse(localStorage.getItem(AD_KEY)); } catch (e) { }
    if (!forzar && c && Date.now() - c.at < AD_CADA) return;
    if (this.busy.ad) return; this.busy.ad = true;
    try {
      const { d: j } = await this.post('aerodrome');
      const list = j.filter(b => b && b.DesignadorOaci && b.Estado !== 0).map(b => apiToAd(b, ADX[String(b.DesignadorOaci).trim()]));
      if (list.length < 100 || list.some(a => !/^[A-Z0-9]{4}$/.test(a.i))) throw new Error('Lista de aeródromos incompleta');
      const fecha = new Date().toISOString().slice(0, 10);
      try { localStorage.setItem(AD_KEY, JSON.stringify({ at: Date.now(), fecha, list })); } catch (e) { }
      /* actualizar en la sesión: mismos objetos (las rutas y la ficha los referencian) y los nuevos al final */
      list.forEach(n => {
        const o = ADX[n.i];
        if (o) { Object.keys(o).forEach(k => { if (!(k in n)) delete o[k]; }); Object.assign(o, n); }
        else { AD.push(n); ADX[n.i] = n; }
      });
      window.AD_FECHA = fecha; AD_IFIS = true;
      MAP.drawAds(); if ($('#v-ad').classList.contains('active')) renderAdList();
    } catch (e) { }
    finally { this.busy.ad = false; }
  },
  de(icao) { return this.notam ? this.notam.items.filter(n => n.a.split(/[\s,]+/).includes(icao)) : null; },
  alVolverConexion() {
    if (!this.notam || Date.now() - this.notam.at > NOTAM_CADA) this.actualizarNotam();
    this.actualizarAd();
  },
  iniciar() {
    try { this.notam = JSON.parse(localStorage.getItem(NOTAM_KEY)); } catch (e) { }
    this.actualizarNotam(); this.actualizarAd();
    setInterval(() => { if (document.visibilityState === 'visible') this.actualizarNotam(); }, NOTAM_CADA);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && (!this.notam || Date.now() - this.notam.at > NOTAM_CADA)) this.actualizarNotam();
    });
  }
};
function notamLabel(icao) { const l = IFIS.de(icao); return l ? `NOTAM (${l.length})` : 'NOTAM'; }
function showNotam(icao) {
  const a = ADX[icao], d = IFIS.notam, lst = IFIS.de(icao), ahora = Date.now();
  const estado = d
    ? `<p class="muted">IFIS (DGAC)${NATIVO ? '' : ' vía servidor de VFR Chile'} · actualizado ${fmtAt(d.at)}${IFIS.errNotam ? ' · <b>sin conexión</b>: se muestran los últimos datos guardados' : ''}${IFIS.busy.notam ? ' · actualizando…' : ''}</p>
       ${d.stale ? '<div class="alert warn">Datos desactualizados: el IFIS no responde y se muestra la última copia disponible. Confirma en el IFIS.</div>' : ''}`
    : !NATIVO && IFIS.errNotam
      ? `<div class="alert warn">No se pudieron obtener los NOTAM desde el servidor de VFR Chile. Consúltalos directamente en el IFIS.</div>`
      : `<div class="alert warn">${IFIS.busy.notam ? 'Descargando NOTAM del IFIS…' : 'Aún no hay NOTAM descargados' + (IFIS.errNotam ? ' (sin conexión con el IFIS)' : '') + '.'}</div>`;
  const items = lst == null ? '' : lst.length ? lst.map(n => {
    const ini = notamDesde(n.b), fut = ini && ini > ahora;
    return `<div class="wx"><div class="wx-head"><b>${esc(n.s)}${fut ? ' <span class="tag">FUTURO</span>' : ''}</b></div>
      <div class="muted" style="font-size:12.5px">Desde ${esc(notamFecha(n.b))} · hasta ${esc(notamFecha(n.c))}${n.d ? '<br>Horario: ' + esc(n.d) : ''}</div>
      <pre class="raw">${esc(n.e)}</pre></div>`;
  }).join('') : '<p class="muted">Sin NOTAM vigentes para este aeródromo en el IFIS.</p>';
  const body = openModal(`NOTAM · ${icao}${a ? ' · ' + a.n : ''}`, `${estado}${items}
    <div class="btn-grid" style="margin-top:12px">
      <button class="btn" data-n="upd" type="button">Actualizar</button>
      <a class="btn" href="${notamUrl(icao)}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none;color:inherit">Ver en IFIS</a>
    </div>
    <p class="note">Fuente: IFIS – DGAC (aipchile.dgac.gob.cl). Verifica siempre en el briefing oficial antes de volar.</p>`);
  body.onclick = async e => {
    if (!e.target.closest('[data-n="upd"]')) return;
    toast('Consultando NOTAM…'); await IFIS.actualizarNotam();
    if (IFIS.errNotam) toast('No se pudo consultar el IFIS'); showNotam(icao);
  };
}

/* ------------------------------------------------------------------ información, instalación, SW */
/* Tema claro / oscuro (se recuerda en el dispositivo) */
function applyTheme(t) {
  const light = t === 'light';
  if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = light ? '#dfe6ef' : '#0b1320';
  const b = $('#btn-theme'); if (b) b.setAttribute('aria-label', light ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro');
  if (NATIVO) {   // barra de estado de Android con el color del tema (DARK = íconos claros sobre fondo oscuro)
    NP.Bar.setStyle({ style: light ? 'LIGHT' : 'DARK' }).catch(() => { });
    NP.Bar.setBackgroundColor({ color: light ? '#dfe6ef' : '#0b1320' }).catch(() => { });
  }
}
applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
$('#btn-theme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme(t); try { localStorage.setItem('vfrchile.theme', t); } catch (e) { }
};
$('#btn-info').onclick = () => {
  openModal('Acerca de VFR Chile', `<p>Herramienta de apoyo para planificar vuelos VFR en Chile.</p>
    <div class="kv"><span>Aeródromos</span><b>${AD.length} registros del IFIS / AIP Chile (DGAC), ${NATIVO ? 'actualizados' : 'extraídos'} el ${esc(window.AD_FECHA || '')}</b>
    ${NATIVO ? `<span>NOTAM</span><b>IFIS (DGAC), cada 10 min${IFIS.notam ? ' · último ' + fmtAt(IFIS.notam.at) : ''}</b>` : ''}
    <span>METAR / TAF</span><b>Dirección Meteorológica de Chile (meteochile.gob.cl)</b><span>Pronóstico</span><b>Open-Meteo</b><span>Mapas</span><b>OpenStreetMap, OpenTopoMap</b></div>
    <div class="alert warn">No es una fuente oficial ni reemplaza el AIP vigente, los NOTAM, el briefing meteorológico de la DGAC, las cartas aeronáuticas ni los instrumentos de la aeronave. El piloto al mando es responsable de verificar toda la información antes y durante el vuelo.</div>
    <h3>Consejos</h3><ul class="muted"><li>Abre el mapa de tu zona con conexión antes de volar para que quede disponible sin internet.</li><li>Mantén presionado el mapa para crear puntos de ruta propios.</li><li>"Simular" recorre tu ruta a 10× para practicar sin moverte.</li></ul>
    <button id="reset-all" class="btn danger small" type="button">Borrar todos los datos guardados</button>`);
  $('#reset-all').onclick = async () => {
    if (!confirm('Se borrarán planes, aeronave y preferencias.')) return;
    localStorage.removeItem(LS); localStorage.removeItem('vfrchile.wx'); localStorage.removeItem(TRK_KEY);
    if (NATIVO) { localStorage.removeItem(NOTAM_KEY); localStorage.removeItem(AD_KEY); await TILES.clear(); }
    location.reload();
  };
};
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#btn-install').classList.remove('hidden'); });
$('#btn-install').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#btn-install').classList.add('hidden'); };
/* Service worker solo en la web: en Android la app ya está en el dispositivo y las teselas se guardan con TILES */
if (!NATIVO && 'serviceWorker' in navigator && location.protocol !== 'file:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));

function firstRun() {
  if (S.ok) return;
  const body = openModal('Antes de comenzar', `<p>VFR Chile es una ayuda de planificación para pilotos civiles. La información del AIP puede cambiar y la ubicación del teléfono puede ser imprecisa.</p>
    <div class="alert warn">No uses esta app como medio primario de navegación. Verifica siempre AIP, NOTAM y meteorología oficial de la DGAC.</div>
    <button id="ok-go" class="btn primary" type="button" style="width:100%;margin-top:14px">Entiendo</button>`);
  $('#ok-go', body).onclick = () => { S.ok = true; save(); closeModal(); };
}

/* ------------------------------------------------------------------ inicio */
fillForm(); renderPickers(); renderWps(); renderNavlog(); renderSaved(); renderExamples(); renderWxChips(); renderAdList();
MAP.init(); renderNav(); firstRun();
if (NATIVO || TRACK_API) IFIS.iniciar();
{ const v = { '#plan': 'v-plan', '#meteo': 'v-meteo', '#vuelo': 'v-vuelo', '#aerodromos': 'v-ad' }[location.hash]; if (v) showView(v); }
setInterval(() => { renderWxChips(); if (NAV.on && $('#v-vuelo').classList.contains('active')) renderNav(); }, 30000);
