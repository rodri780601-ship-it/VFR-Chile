#!/usr/bin/env python3
"""
Cartas VAC y de rutas visuales (ENR 7) del AIP Chile georreferenciadas para superponerlas en el mapa.

Para cada carta (la lista sale de data/espacio-aereo.js: EA.cartas.vac y EA.cartas.rutas):
  1. Descarga el PDF (se omite si su SHA-256 no cambió desde la última ejecución: manifest.json).
  2. Busca las páginas que son carta (marco del mapa con marcas de coordenadas); las de solo texto se ignoran.
  3. Puntos de control: rótulos de la grilla ("33°10'", "15'", "70°35’"…) asociados a la marca vectorial
     que tocan en el borde del marco. Izquierda/derecha = latitud, arriba/abajo = longitud. Los rótulos
     que solo traen minutos heredan los grados del rótulo completo más cercano en el mismo borde.
     tools/cartas_gcp.json permite dar los puntos a mano y tiene prioridad.
  4. Ajusta lon(x, y) y lat(x, y) por mínimos cuadrados (afín; bilineal si hay marcas en los cuatro
     bordes, para la convergencia de meridianos de las cartas cónicas) y genera puntos de control para GDAL.
  5. Renderiza la página a ~300 dpi, recorta el marco (sin título, notas ni leyenda) y reproyecta con
     gdal_translate (GCP) + gdalwarp a EPSG:3857, con transparencia fuera de la carta. Exporta WebP.
  6. Valida: error medio de los puntos de control y, en las VAC, distancia entre el punto de referencia
     del aeródromo (data/aerodromos.js) y el centro de la pista dibujada. Sobre 250 m no se publica.
  7. Escribe cartas.json, reporte.md y (opcional) vistas previas sobre OpenStreetMap.

Uso:
  python tools/update_cartas.py --out out_cartas [--preview previews] [--solo KEY,KEY] [--sin-gdal]
Requiere: pymupdf, pillow; GDAL (gdal_translate, gdalwarp, gdalinfo) en el PATH salvo con --sin-gdal.
"""
import argparse, hashlib, io, json, math, os, re, shutil, subprocess, sys, tempfile, urllib.request
from datetime import datetime, timezone
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
UA = "VFR-Chile/1.0 (+https://rodri780601-ship-it.github.io/VFR-Chile/)"
DPI = 300
ERROR_MAX = 250.0          # m: error medio de los puntos de control sobre el cual la carta no se publica
ARP_MAX = 2000.0           # m: pista dibujada vs punto de referencia del aeródromo (data/aerodromos.js). El símbolo
                           # de pista de las VAC es esquemático: 300–800 m de diferencia es normal aunque la grilla
                           # esté bien. Este control solo busca errores gruesos (un grado o varios minutos mal leídos);
                           # los errores de un rótulo aislado los detectan el residuo y la igualdad de escalas.
LADO_MAX_PX = 4096         # tope del lado mayor de la imagen publicada

# ---------------------------------------------------------------- datos del repositorio


def leer_js(path, var):
    t = path.read_text(encoding="utf-8")
    s = t[t.index(var + "=") + len(var) + 1:]
    return json.loads(s[:s.rindex(";")] if s.rstrip().endswith(";") else s)


def lista_cartas():
    ea = leer_js(ROOT / "data" / "espacio-aereo.js", "window.ESPACIO_AEREO")
    c = ea.get("cartas", {})
    out = [{"key": k, "tipo": "VAC", "oaci": k, "url": u} for k, u in sorted(c.get("vac", {}).items())]
    for r in c.get("rutas", []):
        m = re.search(r"ENR\s*7\.(\d+)", r["n"])
        out.append({"key": "ENR7." + (m.group(1) if m else re.sub(r"\W+", "", r["n"])[:12]), "tipo": "ENR7", "url": r["u"], "titulo": r["n"]})
    return out


def aerodromos():
    t = (ROOT / "data" / "aerodromos.js").read_text(encoding="utf-8")
    s = t[t.index("window.AERODROMOS=") + len("window.AERODROMOS="):]
    return {a["i"]: a for a in json.loads(s[:s.rindex("];") + 1])}


def descargar(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=180) as r:
        return r.read()


# ---------------------------------------------------------------- geometría de la página

def marco(page):
    """Rectángulo del mapa. Los bordes candidatos son los lados de los recuadros grandes y las líneas oscuras
    largas (el mapa a veces termina en una línea que lo separa del cuadro de información). Se elige la
    combinación con marcas de coordenadas en más lados y, a igualdad, con más marcas; así se descartan el
    borde de la hoja, el cajetín y la barra de escala."""
    W, H = page.rect.width, page.rect.height
    rects = []
    for d in page.get_drawings():
        r = d["rect"]
        if r.width < 0.4 * W or r.height < 0.3 * H or (r.width > 0.97 * W and r.height > 0.97 * H):
            continue
        rects.append(r)
    if not rects:
        return None
    ext = max(rects, key=lambda r: r.width * r.height)
    xs, ys = set(), set()
    for r in rects:
        xs |= {round(r.x0, 1), round(r.x1, 1)}; ys |= {round(r.y0, 1), round(r.y1, 1)}
    for d in page.get_drawings():
        if not oscuro(d.get("color")):
            continue
        for it in d["items"]:
            if it[0] != "l":
                continue
            a, b = it[1], it[2]
            if abs(a.y - b.y) < 0.6 and abs(b.x - a.x) > 0.4 * ext.width and ext.y0 - 1 <= a.y <= ext.y1 + 1:
                ys.add(round(a.y, 1))
            if abs(a.x - b.x) < 0.6 and abs(b.y - a.y) > 0.3 * ext.height and ext.x0 - 1 <= a.x <= ext.x1 + 1:
                xs.add(round(a.x, 1))
    xs, ys = sorted(xs), sorted(ys)
    mejor = None
    for x0 in xs:
        for x1 in xs:
            if x1 - x0 < 0.4 * W:
                continue
            for y0 in ys:
                for y1 in ys:
                    if y1 - y0 < 0.3 * H:
                        continue
                    r = pymupdf.Rect(x0, y0, x1, y1)
                    mk = marcas(page, r)
                    p = (sum(1 for v in mk.values() if v), sum(len(v) for v in mk.values()), -r.width * r.height)
                    if mejor is None or p > mejor[0]:
                        mejor = (p, r)
    return mejor[1] if mejor else ext


def oscuro(color):
    return color is not None and len(color) >= 3 and max(color[:3]) < 0.45


def segmentos_cortos(page):
    """Trazos oscuros de 3 a 12 pt de la página (candidatos a marca); se calculan una vez por objeto página."""
    segs = getattr(page, "_vfr_segs", None)
    if segs is None:
        segs = []
        for d in page.get_drawings():
            if not oscuro(d.get("color")) or (d.get("width") or 0) < 0.3:
                continue
            for it in d["items"]:
                if it[0] == "l" and 3.0 <= math.hypot(it[2].x - it[1].x, it[2].y - it[1].y) <= 12.0:
                    segs.append((it[1], it[2]))
        page._vfr_segs = segs
    return segs


def marcas(page, fr, tol=1.6):
    """Marcas de coordenadas: trazos oscuros cortos, casi perpendiculares al borde, que parten del marco hacia adentro."""
    out = {"L": [], "R": [], "T": [], "B": []}
    for a, b in segmentos_cortos(page):
        if True:
            L = math.hypot(b.x - a.x, b.y - a.y)
            for P, Q in ((a, b), (b, a)):
                lado = None
                if abs(P.x - fr.x0) < tol and fr.y0 - 1 < P.y < fr.y1 + 1 and Q.x > P.x and abs(Q.y - P.y) < 0.27 * L:
                    lado, pos = "L", P.y
                elif abs(P.x - fr.x1) < tol and fr.y0 - 1 < P.y < fr.y1 + 1 and Q.x < P.x and abs(Q.y - P.y) < 0.27 * L:
                    lado, pos = "R", P.y
                elif abs(P.y - fr.y0) < tol and fr.x0 - 1 < P.x < fr.x1 + 1 and Q.y > P.y and abs(Q.x - P.x) < 0.27 * L:
                    lado, pos = "T", P.x
                elif abs(P.y - fr.y1) < tol and fr.x0 - 1 < P.x < fr.x1 + 1 and Q.y < P.y and abs(Q.x - P.x) < 0.27 * L:
                    lado, pos = "B", P.x
                if lado:
                    if not any(abs(p - pos) < 1.0 for p, _ in out[lado]):
                        out[lado].append((pos, (P.x, P.y)))
                    break
    return out


ROT = re.compile(r"^\(?(?:(\d{1,3})\s*[°º]\s*)?(\d{1,2})?\s*['’´′]?\s*$")


def rotulos(page, fr, mk=None, margen=28):
    """Rótulos de la grilla cerca de cada borde: [(lado, posición a lo largo del borde, grados|None, minutos)].
    El eje de un rótulo con grados sale de su valor (17°–56° latitud de Chile, 66°–110° longitud); en las
    esquinas, un rótulo de solo minutos va al borde donde tiene una marca más cerca."""
    mk = mk or marcas(page, fr)
    out = []
    for w in page.get_text("words"):
        t = w[4].strip().replace("''", "'")
        if not re.search(r"\d", t) or not re.search(r"[°º'’´′]", t) or len(t) > 9:
            continue
        if re.search(r"[\"”]|[NSEW]$", t):          # coordenadas completas (p. ej. del ARP), no grilla
            continue
        m = ROT.match(t)
        if not m or m.group(2) is None and m.group(1) is None:
            continue
        g = int(m.group(1)) if m.group(1) else None
        mi = int(m.group(2)) if m.group(2) else 0
        if mi > 59 or (g is not None and not 15 <= g <= 115):
            continue
        cx, cy = (w[0] + w[2]) / 2, (w[1] + w[3]) / 2
        dist = {"L": abs(cx - fr.x0), "R": abs(cx - fr.x1), "T": abs(cy - fr.y0), "B": abs(cy - fr.y1)}
        if g is not None:   # el valor decide el eje
            permitidos = "LR" if g < 60 else "TB"
            dist = {k: v for k, v in dist.items() if k in permitidos}
        lados = [k for k, v in dist.items() if v <= margen]
        if not lados:
            continue
        def marca_cerca(k):
            p = cy if k in "LR" else cx
            return min([abs(t[0] - p) for t in mk[k]] or [99])
        lado = min(lados, key=lambda k: (marca_cerca(k) > 14, dist[k] if len(lados) == 1 else marca_cerca(k)))
        pos = cy if lado in "LR" else cx
        if lado in "LR" and not fr.y0 - 15 < cy < fr.y1 + 15 or lado in "TB" and not fr.x0 - 25 < cx < fr.x1 + 25:
            continue
        out.append({"lado": lado, "pos": pos, "g": g, "m": mi, "txt": t, "bbox": (w[0], w[1], w[2], w[3])})
    return out


def completar_grados(rs, lado_eje, ref_val=None):
    """Asigna grados a los rótulos que solo traen minutos. lado_eje: 'lat' (crece hacia abajo, S)
    o 'lon' (crece hacia la izquierda, W). ref_val: valor conocido dentro de la carta (p. ej. el punto de
    referencia del aeródromo, positivo S/W): se elige el grado que deja el rótulo más cerca de él.
    Devuelve [(rótulo, valor en grados decimales positivos S/W)]."""
    con = [r for r in rs if r["g"] is not None]
    out = []
    if ref_val is not None:
        for r in rs:
            if r["g"] is not None:
                out.append((r, r["g"] + r["m"] / 60)); continue
            g0 = int(ref_val)
            val = min((g0 + k + r["m"] / 60 for k in (-1, 0, 1)), key=lambda v: abs(v - ref_val))
            if abs(val - ref_val) < 0.75:
                out.append((r, val))
        return out
    if not con:
        return []
    for r in rs:
        if r["g"] is not None:
            out.append((r, r["g"] + r["m"] / 60))
            continue
        ref = min(con, key=lambda c: abs(c["pos"] - r["pos"]))
        v0 = ref["g"] + ref["m"] / 60
        cands = [ref["g"] + k + r["m"] / 60 for k in (-1, 0, 1)]
        # lat: más abajo (pos mayor) = valor mayor; lon: más a la derecha (pos mayor) = valor menor (oeste)
        crece = (r["pos"] > ref["pos"]) if lado_eje == "lat" else (r["pos"] < ref["pos"])
        val = [c for c in cands if (c > v0 if crece else c < v0)]
        if not val:
            continue
        out.append((r, min(val, key=lambda c: abs(c - v0))))
    return out


# ---------------------------------------------------------------- modelo píxel <-> lon/lat

def lstsq(A, b):
    """Mínimos cuadrados con ecuaciones normales (sin numpy). A: filas de términos."""
    n = len(A[0])
    M = [[sum(r[i] * r[j] for r in A) for j in range(n)] for i in range(n)]
    v = [sum(r[i] * bb for r, bb in zip(A, b)) for i in range(n)]
    for i in range(n):                         # Gauss-Jordan con pivoteo
        p = max(range(i, n), key=lambda k: abs(M[k][i]))
        if abs(M[p][i]) < 1e-12:
            raise ValueError("sistema singular")
        M[i], M[p], v[i], v[p] = M[p], M[i], v[p], v[i]
        for k in range(n):
            if k != i:
                f = M[k][i] / M[i][i]
                M[k] = [a - f * c for a, c in zip(M[k], M[i])]
                v[k] -= f * v[i]
    return [v[i] / M[i][i] for i in range(n)]


def terminos(x, y, orden):
    return [1, x, y] if orden == 1 else [1, x, y, x * y]


class Modelo:
    def __init__(self, eq_lon, eq_lat, orden):
        """eq_*: [(x, y, valor)] en puntos PDF. valor = grados con signo (S y W negativos)."""
        self.orden = orden
        self.cl = self._ajuste(eq_lon, orden, "lon")
        self.ca = self._ajuste(eq_lat, orden, "lat")

    @staticmethod
    def _ajuste(eq, orden, eje):
        xs = {round(e[0]) for e in eq}; ys = {round(e[1]) for e in eq}
        if orden == 1 and eje == "lon" and len({round(e[1] / 5) for e in eq}) < 2:
            # marcas de longitud en un solo borde: se asume carta orientada al norte (sin término en y)
            c = lstsq([[1, e[0]] for e in eq], [e[2] for e in eq]); return [c[0], c[1], 0.0]
        if orden == 1 and eje == "lat" and len({round(e[0] / 5) for e in eq}) < 2:
            c = lstsq([[1, e[1]] for e in eq], [e[2] for e in eq]); return [c[0], 0.0, c[1]]
        return lstsq([terminos(e[0], e[1], orden) for e in eq], [e[2] for e in eq])

    def lonlat(self, x, y):
        t = terminos(x, y, self.orden)
        return sum(a * b for a, b in zip(self.cl, t)), sum(a * b for a, b in zip(self.ca, t))


def m_por_grado(lat):
    return 111320.0 * math.cos(math.radians(lat)), 110540.0


def distancia_m(lo1, la1, lo2, la2):
    R = 6371008.8
    p1, p2 = math.radians(la1), math.radians(la2)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def georreferenciar(page, fr, manual=None, ref=None):
    """Devuelve dict con modelo, puntos y error; o {'error': motivo}.
    ref: (lon, lat) de un punto conocido dentro de la carta (ARP del aeródromo) para completar grados."""
    if manual:
        # puntos manuales en píxeles del render a DPI: [[x_px, y_px, lon, lat], ...]
        k = 72.0 / DPI
        pts = [(p[0] * k, p[1] * k, p[2], p[3]) for p in manual]
        if len(pts) < 3:
            return {"error": "menos de 3 puntos manuales"}
        orden = 2 if len(pts) >= 6 else 1
        mod = Modelo([(x, y, lo) for x, y, lo, la in pts], [(x, y, la) for x, y, lo, la in pts], orden)
        res = []
        for x, y, lo, la in pts:
            plo, pla = mod.lonlat(x, y)
            res.append(distancia_m(lo, la, plo, pla))
        return {"modelo": mod, "n": len(pts), "error_m": sum(res) / len(res), "fuente": "manual", "detalle": []}

    mk = marcas(page, fr)
    if sum(len(v) for v in mk.values()) < 2:
        return {"error": "la carta no tiene marcas de coordenadas en el borde (sin grilla): solo con puntos manuales", "detalle": []}
    rs = rotulos(page, fr, mk)
    eq_lon, eq_lat, detalle = [], [], []
    for eje, lados in (("lat", "LR"), ("lon", "TB")):
        grupo = [r for r in rs if r["lado"] in lados]
        ref_val = None if ref is None else (-ref[1] if eje == "lat" else -ref[0])
        for lado in lados:
            sub = [r for r in grupo if r["lado"] == lado]
            # los rótulos de un borde pueden heredar grados del borde opuesto
            if not any(r["g"] is not None for r in sub):
                sub_ref = sub + [dict(r, lado=lado, _ref=True) for r in grupo if r["lado"] != lado and r["g"] is not None]
            else:
                sub_ref = sub
            for r, val in completar_grados(sub_ref, eje, ref_val):
                if r.get("_ref"):
                    continue
                cerca = [t for t in mk[lado] if abs(t[0] - r["pos"]) < 14]
                if not cerca:
                    continue
                pos, (px, py) = min(cerca, key=lambda t: abs(t[0] - r["pos"]))
                (eq_lat if eje == "lat" else eq_lon).append((px, py, -val))
                detalle.append({"lado": lado, "rotulo": r["txt"], "valor": round(-val, 5), "x": round(px, 1), "y": round(py, 1)})
    # quitar duplicados (mismo rótulo repetido sobre la misma marca)
    eq_lon = list({(round(x, 1), round(y, 1)): (x, y, v) for x, y, v in eq_lon}.values())
    eq_lat = list({(round(x, 1), round(y, 1)): (x, y, v) for x, y, v in eq_lat}.values())
    # Con 2 puntos en un eje el ajuste es exacto y no mide error: se aceptan solo si el otro eje tiene 3 o más
    # y la escala de ambos ejes coincide dentro del 3 % (más abajo); un rótulo mal leído rompe esa igualdad.
    if len(eq_lon) < 2 or len(eq_lat) < 2 or len(eq_lon) + len(eq_lat) < 5:
        return {"error": f"pocas marcas con rótulo legible (lon {len(eq_lon)}, lat {len(eq_lat)})", "detalle": detalle}
    cuatro = all(any(d["lado"] == s for d in detalle) for s in "LRTB")
    orden = 2 if cuatro and len(eq_lon) >= 5 and len(eq_lat) >= 5 else 1
    try:
        mod = Modelo(eq_lon, eq_lat, orden)
    except ValueError as e:
        return {"error": str(e), "detalle": detalle}
    # error: residuo de cada marca en metros, en su propio eje
    lat0 = sum(v for _, _, v in eq_lat) / len(eq_lat)
    mx, my = m_por_grado(lat0)
    res = [abs(mod.lonlat(x, y)[0] - v) * mx for x, y, v in eq_lon] + [abs(mod.lonlat(x, y)[1] - v) * my for x, y, v in eq_lat]
    # coherencia de escala: una carta conforme tiene la misma escala en ambos ejes (±15 %)
    (lo_a, la_a), (lo_b, la_b), (lo_c, la_c) = mod.lonlat(fr.x0, fr.y0), mod.lonlat(fr.x1, fr.y0), mod.lonlat(fr.x0, fr.y1)
    ex = distancia_m(lo_a, la_a, lo_b, la_b) / fr.width
    ey = distancia_m(lo_a, la_a, lo_c, la_c) / fr.height
    # 5 %: un rótulo mal leído en un intervalo de 5' cambia la escala un 20 % o más
    if not 0.95 < ex / ey < 1.05:
        return {"error": f"escalas distintas en x e y ({ex:.1f} y {ey:.1f} m/pt): algún rótulo mal leído", "detalle": detalle}
    return {"modelo": mod, "n": len(eq_lon) + len(eq_lat), "error_m": sum(res) / len(res), "error_max_m": max(res),
            "fuente": "automática", "orden": orden, "detalle": detalle, "escala_m_pt": (ex + ey) / 2}


def centro_pista(page, fr, oaci):
    """Centro de la pista dibujada cerca del rótulo OACI del aeródromo (o None)."""
    ws = [w for w in page.get_text("words") if w[4].strip(" .,()") == oaci and fr.contains(pymupdf.Point((w[0] + w[2]) / 2, (w[1] + w[3]) / 2))]
    if not ws:
        return None
    lx, ly = (ws[0][0] + ws[0][2]) / 2, (ws[0][1] + ws[0][3]) / 2
    mejor = None
    for d in page.get_drawings():
        r = d["rect"]
        largo, ancho = max(r.width, r.height), min(r.width, r.height)
        pts = [it[1] for it in d["items"] if it[0] == "l"] + [it[2] for it in d["items"] if it[0] == "l"]
        if d["items"] and d["items"][0][0] == "re":
            pts = [r.tl, r.br]
        if not pts or len(d["items"]) > 6:
            continue
        # largo real del rectángulo (puede estar girado): mayor distancia entre vértices
        diag = max(math.hypot(p.x - q.x, p.y - q.y) for p in pts for q in pts)
        if not 6 <= diag <= 70 or (largo < 3 and ancho < 3):
            continue
        cx, cy = (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2
        area_bb = r.width * r.height
        if d.get("fill") is None and not oscuro(d.get("color")):
            continue
        # forma alargada: área del rectángulo envolvente pequeña respecto de diag² (pista girada) o razón de aspecto alta
        if area_bb > 0.55 * diag * diag and largo / max(ancho, 0.1) < 3:
            continue
        dist = math.hypot(cx - lx, cy - ly)
        if dist > 22 or not 8 <= diag <= 40:   # la pista se rotula a su lado
            continue
        if mejor is None or dist < mejor[0]:
            mejor = (dist, cx, cy)
    return (mejor[1], mejor[2]) if mejor else None


# ---------------------------------------------------------------- imagen y GDAL

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"{cmd[0]} falló: {r.stderr.strip()[:400]}")
    return r.stdout


def reproyectar(page, fr, mod, destino_webp, tmp):
    """Recorta el marco, georreferencia con GCP sintéticos, reproyecta a EPSG:3857 y exporta WebP RGBA.
    Devuelve bounds [[S, W], [N, E]] en grados."""
    k = DPI / 72.0
    clip = pymupdf.Rect(fr.x0, fr.y0, fr.x1, fr.y1)
    pix = page.get_pixmap(dpi=DPI, clip=clip, alpha=False)
    png = Path(tmp) / "carta.png"
    pix.save(png)
    # puntos de control: grilla 5×5 dentro del marco (en píxeles del recorte)
    gcps = []
    for i in range(5):
        for j in range(5):
            x = fr.x0 + fr.width * i / 4; y = fr.y0 + fr.height * j / 4
            lo, la = mod.lonlat(x, y)
            gcps += ["-gcp", f"{(x - fr.x0) * k:.2f}", f"{(y - fr.y0) * k:.2f}", f"{lo:.8f}", f"{la:.8f}"]
    gcp_tif = Path(tmp) / "gcp.tif"; war = Path(tmp) / "warp.tif"
    run(["gdal_translate", "-q", "-of", "GTiff", "-a_srs", "EPSG:4326", *gcps, str(png), str(gcp_tif)])
    warp = ["gdalwarp", "-q", "-overwrite", "-s_srs", "EPSG:4326", "-t_srs", "EPSG:3857", "-r", "bilinear", "-dstalpha",
            "-order", str(mod.orden if mod.orden in (1, 2) else 1)]
    # tope de tamaño: el lado mayor no supera LADO_MAX_PX
    w, h = pix.width, pix.height
    if max(w, h) > LADO_MAX_PX:
        f = LADO_MAX_PX / max(w, h); warp += ["-ts", str(int(w * f)), "0"]
    run(warp + [str(gcp_tif), str(war)])
    run(["gdal_translate", "-q", "-of", "WEBP", "-co", "QUALITY=82", str(war), str(destino_webp)])
    info = json.loads(run(["gdalinfo", "-json", str(war)]))
    ext = info["cornerCoordinates"]
    xs = [ext[c][0] for c in ("upperLeft", "lowerRight")]; ys = [ext[c][1] for c in ("upperLeft", "lowerRight")]
    to_ll = lambda x, y: (math.degrees(math.atan(math.sinh(y / 6378137.0))), math.degrees(x / 6378137.0))
    s, w_ = to_ll(min(xs), min(ys)); n, e = to_ll(max(xs), max(ys))
    return [[round(s, 6), round(w_, 6)], [round(n, 6), round(e, 6)]]


def vista_previa(webp, bounds, destino):
    """Carta al 65 % sobre teselas de OpenStreetMap (para revisión humana)."""
    from PIL import Image
    (s, w), (n, e) = bounds
    z = 13
    while z > 8:
        n_t = (lambda la, lo: ((lo + 180) / 360 * 2 ** z, (1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * 2 ** z))
        x0, y0 = n_t(n, w); x1, y1 = n_t(s, e)
        if (x1 - x0) * (y1 - y0) <= 30:
            break
        z -= 1
    tx0, ty0, tx1, ty1 = int(x0), int(y0), int(x1), int(y1)
    base = Image.new("RGB", ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256), "white")
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            try:
                img = Image.open(io.BytesIO(descargar(f"https://tile.openstreetmap.org/{z}/{tx}/{ty}.png"))).convert("RGB")
                base.paste(img, ((tx - tx0) * 256, (ty - ty0) * 256))
            except Exception:
                pass
    carta = Image.open(webp).convert("RGBA")
    px0, py0 = (x0 - tx0) * 256, (y0 - ty0) * 256
    pw, ph = int((x1 - x0) * 256), int((y1 - y0) * 256)
    carta = carta.resize((max(1, pw), max(1, ph)))
    a = carta.getchannel("A").point(lambda v: int(v * 0.65)); carta.putalpha(a)
    base = base.convert("RGBA"); base.alpha_composite(carta, (int(px0), int(py0)))
    base = base.crop((int(px0) - 40, int(py0) - 40, int(px0) + pw + 40, int(py0) + ph + 40)).convert("RGB")
    base.thumbnail((1600, 1600)); base.save(destino, quality=85)


# ---------------------------------------------------------------- principal

def paginas_carta(doc):
    """Índices de las páginas que son carta (marco grande con marcas de coordenadas)."""
    out = []
    for i, p in enumerate(doc):
        if len(p.get_drawings()) < 80:
            continue
        fr = marco(p)
        if fr is None:
            continue
        mk = marcas(p, fr)
        if sum(len(v) for v in mk.values()) >= 3 or p.get_text().count("VAC") or i == 0:
            out.append(i)
    return out


def meta_pagina(page):
    t = page.get_text()
    f = re.findall(r"\b(\d{2} (?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) \d{4})\b", t)
    a = re.search(r"AMDT\s*(?:NR)?\s*(\d+)", t)
    h = re.search(r"ENR\s*7\.(\d+)", t)
    return (f[0] if f else ""), (a.group(1) if a else ""), (h.group(1) if h else None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="carpeta de salida (contenido de la rama 'cartas')")
    ap.add_argument("--preview", help="carpeta para vistas previas sobre OSM")
    ap.add_argument("--solo", help="procesar solo estas claves (coma)")
    ap.add_argument("--sin-gdal", action="store_true", help="solo detección y validación (pruebas sin GDAL)")
    ap.add_argument("--cache-pdf", help="carpeta con PDFs ya descargados (<clave>.pdf) para pruebas")
    a = ap.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True); (out / "img").mkdir(exist_ok=True)
    if a.preview:
        Path(a.preview).mkdir(parents=True, exist_ok=True)
    man_path = out / "manifest.json"
    manifest = json.loads(man_path.read_text(encoding="utf-8")) if man_path.exists() else {}
    previas = {c["id"]: c for c in json.loads((out / "cartas.json").read_text(encoding="utf-8"))["cartas"]} if (out / "cartas.json").exists() else {}
    manual = json.loads((ROOT / "tools" / "cartas_gcp.json").read_text(encoding="utf-8")) if (ROOT / "tools" / "cartas_gcp.json").exists() else {}
    error_manual = manual.get("_error_m", {})   # residuo de las marcas leídas a mano (los puntos son una grilla ajustada)
    manual = {k: v for k, v in manual.items() if not k.startswith("_")}
    ads = aerodromos()
    solo = set(a.solo.split(",")) if a.solo else None

    publicadas, reporte, nuevo_manifest = [], [], {}
    for c in lista_cartas():
        if solo and c["key"] not in solo:
            continue
        try:
            if a.cache_pdf and (Path(a.cache_pdf) / (c["key"].replace("ENR7.", "ENR7_7.") + ".pdf")).exists():
                pdf = (Path(a.cache_pdf) / (c["key"].replace("ENR7.", "ENR7_7.") + ".pdf")).read_bytes()
            else:
                pdf = descargar(c["url"])
        except Exception as e:
            reporte.append({"id": c["key"], "estado": "error", "motivo": f"descarga: {e}"})
            # se mantienen las versiones publicadas anteriores de esta carta
            publicadas += [p for k, p in previas.items() if k == c["key"] or k.startswith(c["key"] + "-")]
            nuevo_manifest[c["key"]] = manifest.get(c["key"], {})
            continue
        sha = hashlib.sha256(pdf).hexdigest()
        man_manual = hashlib.sha256(json.dumps({k: v for k, v in manual.items() if k == c["key"] or k.startswith(c["key"] + "-")}, sort_keys=True).encode()).hexdigest()[:12]
        prev = manifest.get(c["key"], {})
        if prev.get("sha256") == sha and prev.get("manual") == man_manual and not a.sin_gdal:
            ids = prev.get("ids", [])
            reus = [previas[i] for i in ids if i in previas and (out / previas[i]["imagen"]).exists()]
            if len(reus) == len(ids):
                publicadas += reus; nuevo_manifest[c["key"]] = prev
                reporte += [{"id": r["id"], "estado": "sin cambios", "error_m": r["error_m"], "arp_m": r.get("arp_m")} for r in reus]
                reporte += [r for r in prev.get("rechazadas", [])]
                continue
        doc = pymupdf.open(stream=pdf, filetype="pdf")
        pags = paginas_carta(doc)
        if not pags:
            reporte.append({"id": c["key"], "estado": "sin carta", "motivo": "el PDF no tiene una página de carta (solo texto)"})
            nuevo_manifest[c["key"]] = {"sha256": sha, "manual": man_manual, "ids": [], "rechazadas": [reporte[-1]]}
            continue
        ids_ok, rechazadas = [], []
        for n, i in enumerate(pags):
            page = doc[i]
            fecha, amdt, enr = meta_pagina(page)
            cid = (f"ENR7.{enr}" if c["tipo"] == "ENR7" and enr else c["key"]) + ("" if c["tipo"] == "ENR7" or n == 0 else f"-{n + 1}")
            fr = marco(page)
            ad0 = ads.get(c.get("oaci") or "", {})
            g = georreferenciar(page, fr, manual.get(cid), (ad0["lo"], ad0["la"]) if ad0.get("la") is not None else None)
            if "error" in g:
                r = {"id": cid, "estado": "revisión manual", "motivo": g["error"], "pagina": i + 1}
                reporte.append(r); rechazadas.append(r); continue
            if g["fuente"] == "manual" and cid in error_manual:
                g["error_m"] = max(g["error_m"], float(error_manual[cid]))
            item = {"id": cid, "tipo": c["tipo"], "nombre": "", "fecha": fecha, "amdt": amdt, "url_pdf": c["url"], "pagina": i + 1,
                    "error_m": round(g["error_m"], 1), "puntos": g["n"], "fuente_gcp": g["fuente"]}
            motivo = None
            if c["tipo"] == "VAC":
                ad = ads.get(c["oaci"], {})
                item["oaci"] = c["oaci"]; item["nombre"] = f"VAC {c['oaci']} · {ad.get('n', '')}".strip(" ·")
                cp = centro_pista(page, fr, c["oaci"])
                if cp and ad.get("la") is not None:
                    lo, la = g["modelo"].lonlat(*cp)
                    item["arp_m"] = round(distancia_m(lo, la, ad["lo"], ad["la"]))
                    if item["arp_m"] > ARP_MAX:
                        motivo = f"la pista dibujada queda a {item['arp_m']} m del punto de referencia del aeródromo"
                elif ad.get("la") is not None:
                    # sin pista detectada: el punto de referencia al menos debe caer dentro de la carta
                    lo0, la0 = g["modelo"].lonlat(fr.x0, fr.y0); lo1, la1 = g["modelo"].lonlat(fr.x1, fr.y1)
                    if not (min(lo0, lo1) <= ad["lo"] <= max(lo0, lo1) and min(la0, la1) <= ad["la"] <= max(la0, la1)):
                        motivo = "el punto de referencia del aeródromo queda fuera de la carta"
            else:
                tit = c.get("titulo", c["key"])
                m = re.search(rf"7\.{enr}\s+(VRC\s*\d+)", tit) if enr else None
                resto = re.sub(r"^ENR\s*7\.\d+\s*(?:al\s*(?:ENR\s*)?7\.\d+)?\s*", "", tit).strip()
                item["nombre"] = f"ENR 7.{enr} · " + (m.group(1) if m else resto) if enr else tit
            if g["error_m"] > ERROR_MAX:
                motivo = f"error medio de los puntos de control {g['error_m']:.0f} m"
            if motivo:
                r = {"id": cid, "estado": "revisión manual", "motivo": motivo, "error_m": item["error_m"], "arp_m": item.get("arp_m"), "pagina": i + 1}
                reporte.append(r); rechazadas.append(r); continue
            if a.sin_gdal:
                reporte.append({"id": cid, "estado": "válida (sin GDAL)", "error_m": item["error_m"], "arp_m": item.get("arp_m"), "puntos": g["n"], "orden": g.get("orden")})
                continue
            nombre_img = "img/" + re.sub(r"[^A-Za-z0-9.-]", "_", cid) + ".webp"
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    item["bounds"] = reproyectar(page, fr, g["modelo"], out / nombre_img, tmp)
            except Exception as e:
                r = {"id": cid, "estado": "error", "motivo": str(e)[:300]}
                reporte.append(r); rechazadas.append(r); continue
            item["imagen"] = nombre_img
            publicadas.append(item); ids_ok.append(cid)
            reporte.append({"id": cid, "estado": "publicada", "error_m": item["error_m"], "arp_m": item.get("arp_m"), "puntos": g["n"]})
            if a.preview:
                try:
                    vista_previa(out / nombre_img, item["bounds"], Path(a.preview) / (re.sub(r"[^A-Za-z0-9.-]", "_", cid) + ".jpg"))
                except Exception as e:
                    print(f"Aviso: vista previa de {cid}: {e}", file=sys.stderr)
        nuevo_manifest[c["key"]] = {"sha256": sha, "manual": man_manual, "ids": ids_ok, "rechazadas": rechazadas}

    if a.sin_gdal:
        escribir_reporte(reporte, out); return
    # imágenes que ya no corresponden a ninguna carta publicada
    vigentes = {p["imagen"] for p in publicadas}
    for f in (out / "img").glob("*.webp"):
        if "img/" + f.name not in vigentes:
            f.unlink()
    (out / "cartas.json").write_text(json.dumps({"generado": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                                 "fuente": "AIP Chile (DGAC)", "cartas": sorted(publicadas, key=lambda p: p["id"])},
                                                ensure_ascii=False, indent=1), encoding="utf-8")
    man_path.write_text(json.dumps(nuevo_manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "README.md").write_text(
        "# Cartas VAC y ENR 7 georreferenciadas (VFR Chile)\n\n"
        "Generadas por `tools/update_cartas.py` desde los PDF del AIP Chile (DGAC). Esta rama se reemplaza en cada "
        "ejecución (un solo commit). `cartas.json` lista cada carta con su caja `bounds` [[S, W], [N, E]] y la "
        "imagen WebP ya reproyectada a Web Mercator (EPSG:3857). `reporte.md` es el reporte de validación.\n\n"
        "Superposición aproximada: verifica siempre la carta vigente del AIP.\n", encoding="utf-8")
    escribir_reporte(reporte, out)


def escribir_reporte(reporte, out):
    pub = [r for r in reporte if r["estado"] in ("publicada", "sin cambios", "válida (sin GDAL)")]
    rev = [r for r in reporte if r["estado"] in ("revisión manual", "error")]
    otras = [r for r in reporte if r not in pub and r not in rev]
    L = ["# Cartas VAC y ENR 7 georreferenciadas", "",
         f"**{len(pub)} publicadas**, {len(rev)} para revisión manual, {len(otras)} sin carta.", "",
         "| Carta | Estado | Error medio GCP (m) | Pista vs ARP (m) | Puntos |", "|---|---|---|---|---|"]
    for r in pub:
        L.append(f"| {r['id']} | {r['estado']} | {r.get('error_m', '')} | {r.get('arp_m') if r.get('arp_m') is not None else 'no detectada'} | {r.get('puntos', '')} |")
    if rev:
        L += ["", "## No publicadas: necesitan revisión o puntos manuales (tools/cartas_gcp.json)", "", "| Carta | Motivo |", "|---|---|"]
        L += [f"| {r['id']} | {r.get('motivo', '')} |" for r in rev]
    if otras:
        L += ["", "## Sin carta (solo texto)", ""] + [f"- {r['id']}: {r.get('motivo', '')}" for r in otras]
    txt = "\n".join(L) + "\n"
    (out / "reporte.md").write_text(txt, encoding="utf-8")
    print(txt)


if __name__ == "__main__":
    main()
