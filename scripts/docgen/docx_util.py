"""Ayudas de python-docx: estilos, tablas, listas que reinician y campos (índice, páginas)."""
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor, Cm

AZUL = RGBColor(0x1F, 0x3A, 0x5F)


def nuevo(titulo, subtitulo, version, fecha):
    d = Document()
    st = d.styles["Normal"]
    st.font.name = "Calibri"
    st.font.size = Pt(10.5)
    for n, sz in (("Heading 1", 16), ("Heading 2", 13), ("Heading 3", 11.5)):
        d.styles[n].font.color.rgb = AZUL
        d.styles[n].font.size = Pt(sz)
    s = d.sections[0]
    s.page_width, s.page_height = Cm(21.59), Cm(27.94)
    for m in ("left_margin", "right_margin"):
        setattr(s, m, Cm(2.2))
    s.top_margin = s.bottom_margin = Cm(2)
    _pie(s, titulo)
    # portada
    for _ in range(6):
        d.add_paragraph()
    p = d.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("VFR Chile · Planificador de vuelo")
    r.font.size = Pt(14)
    r.font.color.rgb = AZUL
    p = d.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(titulo)
    r.bold = True
    r.font.size = Pt(24)
    r.font.color.rgb = AZUL
    if subtitulo:
        p = d.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.add_run(subtitulo).font.size = Pt(13)
    p = d.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run(f"Versión {version} · {fecha}").font.size = Pt(11)
    d.add_page_break()
    pi = d.add_paragraph(); ri = pi.add_run("Índice"); ri.bold = True; ri.font.size = Pt(16); ri.font.color.rgb = AZUL
    _campo(d.add_paragraph(), 'TOC \\o "1-2" \\h \\z \\u', "Actualizar campo (F9)")
    d.add_page_break()
    return d


def _campo(p, instr, texto=""):
    r = p.add_run()
    a = OxmlElement("w:fldChar"); a.set(qn("w:fldCharType"), "begin"); r._r.append(a)
    r = p.add_run()
    i = OxmlElement("w:instrText"); i.set(qn("xml:space"), "preserve"); i.text = f" {instr} "; r._r.append(i)
    r = p.add_run()
    s = OxmlElement("w:fldChar"); s.set(qn("w:fldCharType"), "separate"); r._r.append(s)
    p.add_run(texto)
    r = p.add_run()
    e = OxmlElement("w:fldChar"); e.set(qn("w:fldCharType"), "end"); r._r.append(e)


def _pie(seccion, titulo):
    p = seccion.footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run(f"VFR Chile · {titulo} · Página ").font.size = Pt(8)
    _campo(p, "PAGE", "1")
    p.add_run(" de ").font.size = Pt(8)
    _campo(p, "NUMPAGES", "1")


def h(d, texto, nivel=1):
    return d.add_heading(texto, nivel)


def par(d, texto, negrita=None):
    p = d.add_paragraph()
    if negrita:
        p.add_run(negrita).bold = True
    p.add_run(texto or "")
    if negrita and not texto:  # rótulo («Pasos:»): que no quede solo al pie de página
        p.paragraph_format.keep_with_next = True
    return p


def vinetas(d, items):
    for it in items or []:
        d.add_paragraph(str(it), style="List Bullet")


_num_abstract = None


def numerada(d, items):
    """Lista numerada que reinicia en 1: una instancia w:num nueva con startOverride."""
    global _num_abstract
    items = list(items or [])
    if not items:
        return
    numbering = d.part.numbering_part.element
    estilo = d.styles["List Number"]
    numpr = estilo.element.pPr.numPr if estilo.element.pPr is not None else None
    base_num = int(numpr.numId.val)
    abs_id = None
    for n in numbering.findall(qn("w:num")):
        if int(n.get(qn("w:numId"))) == base_num:
            abs_id = n.find(qn("w:abstractNumId")).get(qn("w:val"))
    nuevo_id = max(int(n.get(qn("w:numId"))) for n in numbering.findall(qn("w:num"))) + 1
    num = OxmlElement("w:num"); num.set(qn("w:numId"), str(nuevo_id))
    an = OxmlElement("w:abstractNumId"); an.set(qn("w:val"), abs_id); num.append(an)
    ov = OxmlElement("w:lvlOverride"); ov.set(qn("w:ilvl"), "0")
    so = OxmlElement("w:startOverride"); so.set(qn("w:val"), "1"); ov.append(so); num.append(ov)
    numbering.append(num)
    for it in items:
        p = d.add_paragraph(str(it), style="List Number")
        pPr = p._p.get_or_add_pPr()
        np_ = OxmlElement("w:numPr")
        il = OxmlElement("w:ilvl"); il.set(qn("w:val"), "0"); np_.append(il)
        ni = OxmlElement("w:numId"); ni.set(qn("w:val"), str(nuevo_id)); np_.append(ni)
        pPr.append(np_)


def _sombra(celda, color):
    tcPr = celda._tc.get_or_add_tcPr()
    sh = OxmlElement("w:shd"); sh.set(qn("w:val"), "clear"); sh.set(qn("w:color"), "auto"); sh.set(qn("w:fill"), color)
    tcPr.append(sh)


def tabla(d, encabezado, filas, anchos=None, tam=8.5):
    t = d.add_table(rows=1, cols=len(encabezado))
    t.style = "Table Grid"
    for i, txt in enumerate(encabezado):
        c = t.rows[0].cells[i]
        c.text = ""
        r = c.paragraphs[0].add_run(str(txt)); r.bold = True; r.font.size = Pt(tam)
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
        _sombra(c, "1F3A5F")
    # repetir encabezado en cada página
    trPr = t.rows[0]._tr.get_or_add_trPr()
    th = OxmlElement("w:tblHeader"); th.set(qn("w:val"), "true"); trPr.append(th)
    for f in filas:
        cells = t.add_row().cells
        for i in range(len(encabezado)):
            v = f[i] if i < len(f) else ""
            if isinstance(v, (list, tuple)):
                v = "\n".join(f"• {x}" for x in v)
            cells[i].text = ""
            cells[i].paragraphs[0].add_run(str(v)).font.size = Pt(tam)
    if anchos:
        for row in t.rows:
            for i, w in enumerate(anchos):
                row.cells[i].width = Cm(w)
    d.add_paragraph()
    return t


def ficha(d, pares):
    """Tabla de dos columnas campo → valor."""
    t = d.add_table(rows=0, cols=2)
    t.style = "Table Grid"
    for k, v in pares:
        c = t.add_row().cells
        c[0].text = ""
        r = c[0].paragraphs[0].add_run(k); r.bold = True; r.font.size = Pt(9)
        _sombra(c[0], "E8EEF5")
        if isinstance(v, (list, tuple)):
            v = "\n".join(f"• {x}" for x in v) if v else "—"
        c[1].text = ""
        c[1].paragraphs[0].add_run(str(v) if v not in (None, "") else "—").font.size = Pt(9)
        c[0].width, c[1].width = Cm(4), Cm(13)
    d.add_paragraph()


def imagen(d, ruta, pie, ancho_cm=7.5):
    if not ruta.exists():
        par(d, f"[FALTA CAPTURA: {ruta.name}]")
        return False
    d.add_picture(str(ruta), width=Cm(ancho_cm))
    d.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
    p = d.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(pie); r.italic = True; r.font.size = Pt(8.5)
    return True


def apaisada(d):
    s = d.add_section()
    s.orientation = WD_ORIENT.LANDSCAPE
    s.page_width, s.page_height = s.page_height, s.page_width
    return s
