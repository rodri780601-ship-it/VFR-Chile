#!/usr/bin/env python3
"""
Extrae del AIP Chile (DGAC) las pistas de cada aeródromo (cabeceras, largo, ancho, superficie)
y genera data/pistas.js. Fuentes:
  - AD 3 "Relación AD": un PDF por región con la tabla de aeródromos terrestres.
  - AD 2 de los 8 aeropuertos principales (sección AD 2.12).
Uso:  python tools/update_pistas.py [--out data/pistas.js] [--debug]
Requiere: pip install pymupdf

Si el formato cambia y se leen muy pocas pistas, falla sin tocar los datos existentes.
"""
import argparse, hashlib, json, re, sys, urllib.parse, urllib.request
from pathlib import Path

import pymupdf

SITE = "https://aipchile.dgac.gob.cl"
UA = {"User-Agent": "VFR-Chile-updater/1.0"}
ROOT = Path(__file__).resolve().parent.parent


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def quote(path):
    return SITE + urllib.parse.quote(path, safe="/(),-_.~")


def aerodromos_conocidos():
    t = (ROOT / "data" / "aerodromos.js").read_text(encoding="utf-8")
    s = t[t.index("window.AERODROMOS=") + len("window.AERODROMOS="):]
    return {a["i"] for a in json.loads(s[:s.rindex("];") + 1])}


def indice_pdfs():
    html = fetch(f"{SITE}/aip/vol1/seccion/ad").decode("utf-8", "replace")
    return [h.replace("&amp;", "&") for h in re.findall(r'href="([^"]+\.pdf)"', html)]


def lineas(words, tol=3.5):
    """Agrupa palabras en líneas por coordenada y: [(y, texto)]"""
    rows = []
    for w in sorted(words, key=lambda w: ((w[1] + w[3]) / 2, w[0])):
        yc = (w[1] + w[3]) / 2
        if rows and abs(rows[-1][0] - yc) < tol:
            rows[-1][1].append(w)
        else:
            rows.append([yc, [w]])
    return [(y, " ".join(x[4] for x in sorted(ws, key=lambda w: w[0]))) for y, ws in rows]


DESIG = re.compile(r"^(0[1-9]|[12]\d|3[0-6])[LRC]?$")
DIM = re.compile(r"(\d[\d.]*)\s*[xX×]\s*(\d+)")


SUPERF = [("ASPH", "Asfalto"), ("ASFALT", "Asfalto"), ("CONC", "Concreto"), ("HORMIG", "Concreto"), ("PAVIM", "Pavimento"),
          ("TIERRA", "Tierra"), ("PASTO", "Pasto"), ("CESPED", "Césped"), ("CÉSPED", "Césped"), ("RIPIO", "Ripio"), ("MAICILLO", "Maicillo"),
          ("GRAVA", "Grava"), ("GRAVILLA", "Grava"), ("ARENA", "Arena"), ("TOSCA", "Tosca"), ("COMPACT", "Tierra compactada")]


def superficie(txt):
    t = (txt or "").upper()
    for k, v in SUPERF:
        if t.startswith(k):
            return v
    return ""


def pareja_valida(c):
    return len(c) == 2 and abs(int(c[0][:2]) - int(c[1][:2])) == 18 and c[0][:2] != c[1][:2]


def num_m(s):
    return int(s.replace(".", ""))


def parse_regional(doc, conocidos, debug=False):
    out = {}
    for page in doc:
        ws = page.get_text("words")
        lw = [w for w in ws if w[4] == "LEN/WID" and w[1] < 110]
        if not lw:
            continue
        xl = min(w[0] for w in lw)
        rw = [w for w in ws if w[4] == "RWY" and w[1] < 110 and w[0] < xl]
        xr = max(w[0] for w in rw) if rw else xl - 24
        swy = [w for w in ws if w[4] == "SWY" and w[1] < 110 and w[0] > xl]
        xs = min(w[0] for w in swy) if swy else xl + 34
        sfc = [w for w in ws if w[4] == "SFC" and w[1] < 110]
        rst = [w for w in ws if w[4] == "RSTG" and w[1] < 110]
        xsf = min(w[0] for w in sfc) if sfc else None
        xrs = min(w[0] for w in rst) if rst else (xsf + 36 if xsf else None)
        co = [w for w in ws if w[4] == "COORD" and w[1] < 110]
        xc = min(w[0] for w in co) if co else 150
        body = [w for w in ws if w[1] > 100]
        icaos = sorted(((w[1] + w[3]) / 2, w[4]) for w in body if w[0] < xc - 5 and w[4] in conocidos)
        if not icaos:
            continue
        bands = {
            "d": [w for w in body if xr - 8 <= w[0] < xl - 4],
            "l": [w for w in body if xl - 4 <= w[0] < xs - 3],
            "s": [w for w in body if xsf is not None and xsf - 10 <= w[0] < xrs - 4],
        }
        grupos = {k: {} for k in bands}
        for k, lst in bands.items():
            for w in lst:
                yc = (w[1] + w[3]) / 2
                y0, ic = min(icaos, key=lambda t: abs(t[0] - yc))
                if -45 <= yc - y0 <= 70:
                    grupos[k].setdefault(ic, []).append(w)
        for _, ic in icaos:
            des = [t for _, t in lineas(grupos["d"].get(ic, [])) for t in t.split() if DESIG.match(t)]
            ltxt = " ".join(t for _, t in lineas(grupos["l"].get(ic, [])))
            dims = [(num_m(a), int(b)) for a, b in DIM.findall(ltxt)]
            surf = [t for _, t in lineas(grupos["s"].get(ic, []), 4)]
            runways = []
            for i, (L, W) in enumerate(dims):
                par = des[2 * i:2 * i + 2] if len(des) >= 2 * len(dims) else (des[:2] if i == 0 else [])
                r = {"c": par if pareja_valida(par) else [], "l": L, "w": W}
                sf = superficie(surf[i]) if i < len(surf) else ""
                if sf:
                    r["s"] = sf
                if 150 <= L <= 6000 and 5 <= W <= 150:
                    runways.append(r)
            if runways:
                out[ic] = runways
            elif debug:
                print("sin pista:", ic, des, ltxt[:40])
    return out


def parse_aeropuerto(doc, icao):
    """Sección AD 2.12 de los PDF individuales de aeropuertos."""
    txt = "\n".join(p.get_text() for p in doc)
    m = re.search(r"AD 2\.12(.*?)AD 2\.13", txt, re.S)
    if not m:
        return []
    bloque = m.group(1)
    rx = re.compile(r"(\d{2}[LRC]?)\s*\n\s*(\d{3})\s*[°º]\s*GEO\s*\n\s*(\d{3})\s*[°º]\s*MAG\s*\n\s*([\d.]+)\s*x\s*(\d+)[^\n]*\n[^\n]*\n\s*([A-Za-z]{3,6})")
    cab = [(d, int(mag), num_m(L), int(W), superficie(s)) for d, _, mag, L, W, s in rx.findall(bloque)]
    runways, usadas = [], set()
    for i, (d, mag, L, W, s) in enumerate(cab):
        if i in usadas:
            continue
        for j in range(i + 1, len(cab)):
            if j not in usadas and cab[j][2:4] == (L, W) and abs(int(re.sub(r"\D", "", cab[j][0])) - int(re.sub(r"\D", "", d))) == 18:
                usadas.update({i, j})
                runways.append({"c": [d, cab[j][0]], "l": L, "w": W, "b": [mag, cab[j][1]], **({"s": s} if s else {})})
                break
        else:
            runways.append({"c": [d], "l": L, "w": W, "b": [mag], **({"s": s} if s else {})})
    return runways


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "data" / "pistas.js"))
    ap.add_argument("--debug", action="store_true")
    a = ap.parse_args()
    out = Path(a.out)
    conocidos = aerodromos_conocidos()

    pdfs = indice_pdfs()
    pistas = {}
    for p in pdfs:
        if "/AD 3 Relacion AD/" in p:
            try:
                d = pymupdf.open(stream=fetch(quote(p)), filetype="pdf")
                pistas.update(parse_regional(d, conocidos, a.debug))
            except Exception as e:
                print(f"Aviso: {p}: {e}", file=sys.stderr)
                raise
        m = re.search(r"/AD 2a Aeropuertos/.*AD 2 (SC[A-Z0-9]{2})\.pdf", p)
        if m:
            try:
                d = pymupdf.open(stream=fetch(quote(p)), filetype="pdf")
                r = parse_aeropuerto(d, m.group(1))
                if r:
                    pistas[m.group(1)] = r
            except Exception as e:
                print(f"Aviso: {p}: {e}", file=sys.stderr)
    if len(pistas) < 150:
        sys.exit(f"Solo se leyeron pistas de {len(pistas)} aeródromos: el formato del AIP pudo cambiar. No se actualiza nada.")

    contenido = {"ad": dict(sorted(pistas.items()))}
    contenido["hash"] = hashlib.sha256(json.dumps(contenido, sort_keys=True).encode()).hexdigest()[:12]
    js = ("/* Pistas de AIP Chile (DGAC, AD 2 / AD 3) extraídas por tools/update_pistas.py. No editar a mano. */\n"
          "window.PISTAS=" + json.dumps(contenido, ensure_ascii=False, separators=(",", ":")) + ";\n")
    if out.exists() and out.read_text(encoding="utf-8") == js:
        print("Sin cambios.")
        return
    out.write_text(js, encoding="utf-8")
    print(f"{len(pistas)} aeródromos con pistas · hash {contenido['hash']}")


if __name__ == "__main__":
    main()
