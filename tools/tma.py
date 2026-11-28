"""
Áreas terminales (TMA) del AIP Chile, ENR 2.1, convertidas a polígonos.

El AIP describe cada TMA en texto: puntos ("directo a 334300S 695200W"), arcos centrados en
radioayudas ("siguiendo arco 60 DME MON VOR/DME hasta ...") y tramos por el límite político
internacional (LPI). Este módulo:
  - toma las coordenadas de las radioayudas de ENR 4.1 (o del propio texto, si vienen entre paréntesis);
  - genera los arcos y elige su sentido probando ambas opciones (polígono simple, que contenga el
    aeropuerto de la TMA y con la menor área);
  - aproxima los tramos por el límite internacional con líneas rectas y lo marca ("aprox").
Lo que no se puede interpretar queda con geometría nula: nunca se inventa una forma.
"""
import itertools, math, re

R_NM = 3440.065
EAST = -60.0   # longitud de desvío dentro de Argentina/Bolivia para los tramos por el límite internacional

# aeropuerto principal de cada TMA (para elegir el sentido de los arcos)
AEROP = {"ARICA": "SCAR", "IQUIQUE": "SCDA", "CALAMA": "SCCF", "ANTOFAGASTA": "SCFA", "ISLA DE PASCUA": "SCIP",
         "ATACAMA": "SCAT", "LA SERENA": "SCSE", "SANTIAGO": "SCEL", "CONCEPCIÓN": "SCIE", "CONCEPCION": "SCIE",
         "TEMUCO": "SCQP", "PUERTO MONTT": "SCTE", "BALMACEDA": "SCBA", "PUNTA ARENAS": "SCCI",
         "PUERTO WILLIAMS": "SCGZ", "ISLA REY JORGE": "SCRM"}

C6 = r"(\d{6}(?:[.,]\d+)?)\s*S\s*/?\s*(\d{6,7}(?:[.,]\d+)?)\s*W"


def dms6(txt, neg=True):
    ip, _, fp = txt.replace(",", ".").partition(".")
    v = int(ip[:-4]) + int(ip[-4:-2]) / 60 + float(ip[-2:] + ("." + fp if fp else "")) / 3600
    return -v if neg else v


def norm_txt(t):
    t = re.sub(r"\s+", " ", t)
    # "109 24 21 W" -> "1092421W";  "33 06 00 S" -> "330600S"
    t = re.sub(r"\b(\d{1,3}) (\d{2}) (\d{2}(?:[.,]\d+)?) ?([NSEW])\b", lambda m: m.group(1).zfill(2 if m.group(4) in "NS" else 3) + m.group(2) + m.group(3) + m.group(4), t)
    return t


# ---------------------------------------------------------------- radioayudas (ENR 4.1)
def navaids(text):
    t = norm_txt(text)
    nav = {}
    pats = [
        r"(?:D?VOR\s*/?\s*DME|DVOR|VOR)\s+([A-Z]{3})\s+(\d{3}[.,]\d{1,2})\s?MHz.{0,40}?" + C6,
        r"\b([A-Z]{3})\s+D?VOR\s*/?\s*DME\b.{0,40}?(\d{3}[.,]\d{1,2})\s?MHz.{0,40}?" + C6,
    ]
    for p in pats:
        for m in re.finditer(p, t):
            nav.setdefault(m.group(1), (dms6(m.group(3)), dms6(m.group(4))))
    return nav


# ---------------------------------------------------------------- geometría
def dist(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R_NM * math.asin(min(1, math.sqrt(h)))


def brg(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return math.degrees(math.atan2(y, x)) % 360


def dest(c, r, b):
    la1, lo1, d, t = math.radians(c[0]), math.radians(c[1]), r / R_NM, math.radians(b)
    la2 = math.asin(math.sin(la1) * math.cos(d) + math.cos(la1) * math.sin(d) * math.cos(t))
    lo2 = lo1 + math.atan2(math.sin(t) * math.sin(d) * math.cos(la1), math.cos(d) - math.sin(la1) * math.sin(la2))
    return (math.degrees(la2), math.degrees(lo2))


def arc_pts(c, r, a, b, cw):
    """Puntos del arco de centro c y radio r desde el rumbo de a hasta el de b (cw = horario)."""
    b1, b2 = brg(c, a), brg(c, b)
    span = (b2 - b1) % 360 if cw else (b1 - b2) % 360
    if span < 1e-6:
        span = 360
    n = max(2, int(span / 3))
    return [dest(c, r, (b1 + (span * i / n if cw else -span * i / n)) % 360) for i in range(1, n)]


def circle(c, r, n=72):
    return [dest(c, r, 360 * i / n) for i in range(n)]


def on_circle_at_lat(c, r, lat, east=True):
    """Punto del círculo (c, r) a la latitud dada, del lado este u oeste."""
    pts = [dest(c, r, i / 10) for i in range(3600)]
    cerca = [p for p in pts if abs(p[0] - lat) < 0.004]
    if not cerca:   # la latitud no corta el círculo: el punto más cercano
        return min(pts, key=lambda p: abs(p[0] - lat))
    return max(cerca, key=lambda p: p[1]) if east else min(cerca, key=lambda p: p[1])


def on_circle_near(c, r, p):
    """Punto del círculo más cercano a p (proyección radial)."""
    return dest(c, r, brg(c, p))


def on_circle_same_lon(c, r, p):
    """Punto del círculo con la misma longitud que p, el más cercano a p (para tramos por un límite N-S)."""
    cands = [dest(c, r, i / 4) for i in range(1440)]
    cands = [q for q in cands if abs(q[1] - p[1]) < 0.02]
    return min(cands, key=lambda q: abs(q[0] - p[0])) if cands else on_circle_near(c, r, p)


def self_cross(ring):
    n = len(ring)

    def cr(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            p1, p2, p3, p4 = ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n]
            if cr(p3, p4, p1) * cr(p3, p4, p2) < 0 and cr(p1, p2, p3) * cr(p1, p2, p4) < 0:
                return True
    return False


def inside(p, ring):
    c, j = False, len(ring) - 1
    for i in range(len(ring)):
        yi, xi = ring[i]
        yj, xj = ring[j]
        if (xi > p[1]) != (xj > p[1]) and p[0] < (yj - yi) * (p[1] - xi) / (xj - xi) + yi:
            c = not c
        j = i
    return c


def area(ring):
    s = 0
    for i in range(len(ring)):
        a, b = ring[i], ring[(i + 1) % len(ring)]
        s += a[1] * b[0] - b[1] * a[0]
    return abs(s) / 2


# ---------------------------------------------------------------- interpretación del texto
ARC1 = re.compile(r"(?:semic[ií]rculo|c[ií]rculo|arco)\s+(?:de\s+)?(?:DME\s+)?D?(\d+)\s*(?:NM|DME)?\s*[NS]?\b(?:\s+de\s+radio)?(?:\s+centrado\s+en)?(?:\s+de)?"
                  r"\s+(?:(?:D?VOR/DME|WPT)\s+)?([A-Z]{3,5})\b(?:\s+D?VOR/DME)?(?:\s*\(\s*" + C6 + r"\s*\))?", re.I)
ARC2 = re.compile(r"siguiendo\s+D(\d+)\s+([A-Z]{3})\s+(?:D?VOR/DME)?(?:\s*\(\s*" + C6 + r"\s*\))?")
PT = re.compile(r"(?<![\d(])" + C6)
BORDER_END = re.compile(r"hasta\s+(?:el\s+)?(?:L[íi]mite\s+Pol[íi]tico\s+Internacional|LPI|l[íi]mite\b[^,.]*?(?=,|\.|para|$))", re.I)
BORDER_FOLLOW = re.compile(r"(?:continuando|siguiendo|continuar)\s+por\s+(?:el\s+|dicho\s+)?(?:LPI|l[íi]mite)", re.I)
LAT_ONLY = re.compile(r"(?:latitud\s+)?(\d{6})S(?!\s*/?\s*\d{6,7}\s*W)")
START_BORDER = re.compile(r"desde\s+(?:el\s+)?l[íi]mite", re.I)


def events(txt, nav):
    """Lista ordenada de eventos: ('pt', p) ('arc', c, r, hint) ('border',) ('lat', lat)."""
    ev, used = [], []
    for rx in (ARC1, ARC2):
        for m in rx.finditer(txt):
            ident, r = m.group(2).upper(), float(m.group(1))
            if m.group(3):
                nav[ident] = (dms6(m.group(3)), dms6(m.group(4)))
            if ident not in nav:
                raise ValueError(f"radioayuda {ident} sin coordenadas")
            tail = txt[m.end():m.end() + 25]
            hint = "E" if re.match(r"\s*hacia el Este", tail, re.I) else "W" if re.match(r"\s*hacia el (?:W|Oeste)", tail, re.I) else None
            ev.append((m.start(), "arc", nav[ident], r, hint))
            used.append((m.start(), m.end()))
    for m in PT.finditer(txt):
        if any(a <= m.start() < b for a, b in used):
            continue
        ev.append((m.start(), "pt", (dms6(m.group(1)), dms6(m.group(2)))))
        used.append((m.start(), m.end()))
    for m in LAT_ONLY.finditer(txt):
        if any(a <= m.start() < b for a, b in used):
            continue
        ev.append((m.start(), "lat", dms6(m.group(1))))
    for m in BORDER_END.finditer(txt):
        ev.append((m.start(), "border"))
    for m in BORDER_FOLLOW.finditer(txt):
        ev.append((m.start(), "follow"))
    if START_BORDER.search(txt[:60]):
        ev.append((0, "startborder"))
    ev.sort(key=lambda e: e[0])
    # dos arcos iguales seguidos (p. ej. "hasta arco DME 80S de AMB, siguiendo arco DME 80S AMB") = uno solo
    out = []
    for e in ev:
        if out and e[1] == "arc" and out[-1][1] == "arc" and out[-1][2] == e[2] and out[-1][3] == e[3]:
            out[-1] = out[-1][:4] + (e[4] or out[-1][4],)
            continue
        out.append(e)
    return out


def build(txt, nav, aerop=None):
    """Devuelve (anillo [(lat, lon)...], aprox: bool) o lanza ValueError."""
    txt = norm_txt(txt)
    # TMA circulares
    if not re.search(r"\bdesde\b", txt, re.I):
        m = re.search(r"(?:semic[ií]rculo|c[ií]rculo)\s+de\s+(\d+)\s*NM", txt, re.I)
        if m:
            idm = re.search(r"centrado\s+en\s+(?:VOR/DME\s+)?([A-Z]{3})?\s*:?\s*(?:" + C6 + ")?", txt[m.end():])
            c = None
            if idm and idm.group(2):
                c = (dms6(idm.group(2)), dms6(idm.group(3)))
            elif idm and idm.group(1) in nav:
                c = nav[idm.group(1)]
            if not c:
                raise ValueError("círculo sin centro")
            aprox = bool(re.search(r"semic[ií]rculo|l[íi]mite pol", txt, re.I))
            return circle(c, float(m.group(1))), aprox
    ev = events(txt, nav)
    if not ev:
        raise ValueError("sin elementos")

    # Recorre los eventos y arma "tramos": puntos fijos y arcos. Los tramos por el límite internacional se
    # trazan con un desvío hacia el país vecino (longitud EAST); luego parse_doc recorta el polígono con los
    # territorios de Argentina, Bolivia y Perú, de modo que el borde queda sobre la frontera real.
    segs, aprox = [], False   # segs: ('p', punto) | ('a', centro, radio, hint)
    pending_lat, follow, arc_to_border = None, False, False

    def last_pt():
        for s in reversed(segs):
            if s[0] == "p":
                return s[1]
        return None

    def detour(a, b):
        """Tramo por el límite internacional de a a b: sigue la frontera si hay datos; si no, desvío al este."""
        tr = trace(a, b) if BORDE else None
        if tr:
            segs.extend(("p", q) for q in tr)
        else:
            segs.append(("p", (a[0], EAST)))
            segs.append(("p", (b[0], EAST)))

    for e in ev:
        k = e[1]
        if k == "pt":
            p = e[2]
            if arc_to_border and segs and segs[-1][0] == "a":
                # el arco sigue (dentro del país vecino) hasta la latitud del punto siguiente, y de ahí recto a él
                segs.append(("p", on_circle_at_lat(segs[-1][1], segs[-1][2], p[0], east=True)))
            elif follow and last_pt():
                detour(last_pt(), p)
            segs.append(("p", p))
            follow = arc_to_border = False
        elif k == "arc":
            if segs and segs[-1][0] == "a" and segs[-1][1:3] == (e[2], e[3]):
                arc_to_border = False       # mismo arco, solo cruzaba el límite (TMA Calama)
                continue
            if follow:
                lp = last_pt()
                if pending_lat is not None:
                    start = on_circle_at_lat(e[2], e[3], pending_lat, east=True)
                    if lp:
                        detour(lp, start)
                else:
                    # desde el último punto, recto al este (país vecino) hasta cortar el círculo
                    start = on_circle_at_lat(e[2], e[3], lp[0], east=True) if lp else dest(e[2], e[3], 90)
                segs.append(("p", start))
                follow, pending_lat = False, None
            elif pending_lat is not None:
                segs.append(("p", on_circle_at_lat(e[2], e[3], pending_lat, east=True)))
                pending_lat = None
            segs.append(("a", e[2], e[3], e[4]))
            arc_to_border = False
        elif k == "lat":
            aprox = True
            if segs and segs[-1][0] == "a":
                segs.append(("p", on_circle_at_lat(segs[-1][1], segs[-1][2], e[2], east=True)))
            elif not segs:
                segs.append(("p", border_at_lat(e[2]) or (e[2], EAST)))   # "desde latitud X con límite"
            else:
                pending_lat = e[2]
        elif k == "border":
            aprox = True
            if segs and segs[-1][0] == "a":
                arc_to_border = True
        elif k == "follow":
            aprox, follow = True, True
        elif k == "startborder":
            aprox = True
    if segs and segs[-1][0] == "a" and segs[0][0] == "a" and segs[0][1:3] == segs[-1][1:3]:
        segs = segs[:-1]  # el recorrido empieza y termina en el mismo arco (p. ej. TMA Arica)
    if segs[0][0] == "a":
        segs = segs[1:] + segs[:1]  # que empiece en un punto
    if sum(1 for s in segs if s[0] == "p") < 2:
        raise ValueError("muy pocos puntos")

    arcs = [i for i, s in enumerate(segs) if s[0] == "a"]
    best = None
    for combo in itertools.product([True, False], repeat=len(arcs)):
        ring, ok = [], True
        cw = dict(zip(arcs, combo))
        for i, s in enumerate(segs):
            if s[0] == "p":
                ring.append(s[1])
                continue
            prev = ring[-1] if ring else None
            nxt = next((segs[j % len(segs)][1] for j in range(i + 1, i + len(segs)) if segs[j % len(segs)][0] == "p"), None)
            if prev is None or nxt is None:
                ok = False
                break
            ring.extend(arc_pts(s[1], s[2], prev, nxt, cw[i]))
        if not ok or len(ring) < 3 or self_cross(ring):
            continue
        if aerop and not inside(aerop, ring):
            continue
        a = area(ring)
        if best is None or a < best[0]:
            best = (a, ring)
    if not best:
        raise ValueError("no se encontró un polígono válido")
    return best[1], aprox


# ---------------------------------------------------------------- límite internacional (Natural Earth)
BORDE = []   # polilíneas [(lat, lon)] del límite terrestre de Chile; las fija parse_doc


def _nearest(p):
    best = None
    for li, line in enumerate(BORDE):
        for vi, q in enumerate(line):
            d = (q[0] - p[0]) ** 2 + ((q[1] - p[1]) * math.cos(math.radians(p[0]))) ** 2
            if best is None or d < best[0]:
                best = (d, li, vi)
    return best


def border_at_lat(lat):
    """Punto del límite internacional a esa latitud (el más al este si lo cruza varias veces)."""
    cands = []
    for line in BORDE:
        for a, b in zip(line, line[1:]):
            if (a[0] - lat) * (b[0] - lat) <= 0 and a[0] != b[0]:
                f = (lat - a[0]) / (b[0] - a[0])
                cands.append((lat, a[1] + (b[1] - a[1]) * f))
    return max(cands, key=lambda q: q[1]) if cands else None


def trace(a, b):
    """Puntos del límite internacional entre a y b (sin incluirlos). None si no están cerca del límite."""
    na, nb = _nearest(a), _nearest(b)
    if not na or not nb or na[0] > 0.25 ** 2 or nb[0] > 0.25 ** 2:
        return None
    (_, la, va), (_, lb, vb) = na, nb
    if la == lb:
        line = BORDE[la]
        return line[va:vb + 1] if va <= vb else line[vb:va + 1][::-1]
    # tramos distintos: se unen por sus extremos más cercanos (p. ej. continente y Tierra del Fuego)
    import heapq
    ends = {}
    for i, line in enumerate(BORDE):
        ends[(i, 0)], ends[(i, 1)] = line[0], line[-1]
    def dd(p, q):
        return math.hypot(p[0] - q[0], (p[1] - q[1]) * math.cos(math.radians(p[0])))
    # Dijkstra sobre tramos: nodo = (tramo, extremo por el que se sale)
    best_path = None
    for exit_a in (0, 1):
        start_seg = BORDE[la][va::-1] if exit_a == 0 else BORDE[la][va:]
        q = [(0.0, la, exit_a, [start_seg])]
        seen = set()
        while q:
            cost, li, ex, path = heapq.heappop(q)
            if (li, ex) in seen:
                continue
            seen.add((li, ex))
            here = ends[(li, ex)]
            for (lj, ej), pt in ends.items():
                if lj == li or dd(here, pt) > 0.6:
                    continue
                line = BORDE[lj]
                if lj == lb:
                    seg = line[:vb + 1] if ej == 0 else line[vb:][::-1]
                    tot = cost + dd(here, pt)
                    if best_path is None or tot < best_path[0]:
                        best_path = (tot, path + [seg])
                    continue
                seg = line if ej == 0 else line[::-1]
                heapq.heappush(q, (cost + dd(here, pt), lj, 1 - ej, path + [seg]))
    if not best_path:
        return None
    return [pt for seg in best_path[1] for pt in seg]


def set_borde(geojson_lines):
    """Carga las líneas de límite terrestre de Chile desde Natural Earth (admin_0_boundary_lines_land)."""
    BORDE.clear()
    for f in geojson_lines["features"]:
        pr = f["properties"]
        if "Chile" not in ((pr.get("ADM0_LEFT") or "") + (pr.get("ADM0_RIGHT") or "")):
            continue
        g = f["geometry"]
        parts = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
        for part in parts:
            BORDE.append([(c[1], c[0]) for c in part])


def recortar(ring, vecinos, aerop=None):
    """Quita del polígono el territorio de los países vecinos (shapely). Devuelve lista de anillos [(lat, lon)]."""
    from shapely.geometry import Polygon, Point
    pg = Polygon([(p[1], p[0]) for p in ring]).buffer(0)
    pg = pg.difference(vecinos)
    partes = list(pg.geoms) if hasattr(pg, "geoms") else [pg]
    partes = [g for g in partes if g.area > 0.002]          # descarta astillas (< ~25 km²)
    if aerop:
        conA = [g for g in partes if g.contains(Point(aerop[1], aerop[0]))]
        # una TMA es una sola área: se conserva la parte que contiene su aeropuerto (o la mayor)
        partes = conA[:1] or sorted(partes, key=lambda g: -g.area)[:1]
    out = []
    for g in partes:
        g = g.simplify(0.003)
        out.append([(y, x) for x, y in g.exterior.coords][:-1])
    return out


def parse_doc(full_text, nav, aerodromos, vecinos=None):
    """full_text: texto de ENR 2.1 TMA. aerodromos: {ICAO: (lat, lon)}. vecinos: geometría shapely de
    Argentina, Bolivia y Perú (para recortar). Devuelve lista de TMA."""
    t = re.sub(r"\s+", " ", full_text)
    heads = list(re.finditer(r"\bTMA ((?:[A-ZÁÉÍÓÚÑ]{2,}\s?){1,3}?)(?=\s+(?:Espacio|En el|C[ií]rculo|Semic[ií]rculo|ACC|APP|RDR))", t))
    out, seen = [], set()
    for i, h in enumerate(heads):
        name = h.group(1).strip()
        if name in seen:
            continue
        body = t[h.end():heads[i + 1].start() if i + 1 < len(heads) else len(t)]
        m = re.search(r"(Espacio\s+A[ée]reo\s+delimitado.*?|En el Espacio.*?|C[ií]rculo de.*?|Semic[ií]rculo de.*?)"
                      r"(?=\.\s+(?:FL ?\d|L[íi]mites?|Espacio a[ée]reo Clase|GND/|TMA:)|\s+L[íi]mites verticales|$)", body, re.I | re.S)
        if not m:
            continue
        seen.add(name)
        lateral = m.group(1).strip()
        resto = body[m.end():m.end() + 900]
        z = {"id": "TMA " + name.title(), "n": name.title(), "k": "T", "g": None, "lat": lateral[:900]}
        vm = re.search(r"(\d[\d.]*\s?FT\s?AGL|GND)\s*/\s*(FL\s?\d+|\d[\d.]*\s?FT)", resto) or re.search(r"(FL\s?\d{3})\s+(\d[\d.]*\s?FT\s?AGL)", resto)
        if vm:
            a, b = vm.group(1), vm.group(2)
            if a.upper().startswith("FL"):
                a, b = b, a
            z["lim"] = [re.sub(r"\s+", " ", b).upper(), re.sub(r"\s+", " ", a).upper()]
        fr = re.findall(r"\d{3}[.,]\d{1,3}\s?MHz", resto)
        if fr:
            z["fr"] = list(dict.fromkeys(f.replace(" ", "") for f in fr))[:4]
        z["obs"] = re.sub(r"\s+", " ", resto)[:420]
        icao = AEROP.get(name.upper())
        try:
            ap = aerodromos.get(icao) if icao else None
            ring, aprox = build(lateral, dict(nav), ap)
            rings = recortar(ring, vecinos, ap) if vecinos is not None else [ring]
            if not rings:
                raise ValueError("vacía tras recortar")
            z["g"] = [[[round(p[0], 4), round(p[1], 4)] for p in r] + [[round(r[0][0], 4), round(r[0][1], 4)]] for r in rings]
            if aprox:
                z["aprox"] = 1
        except Exception as e:
            z["err"] = str(e)[:80]
        out.append(z)
    return out
