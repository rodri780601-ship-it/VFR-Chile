"""Actualiza índices y campos con Word (COM), exporta a PDF y recalcula las cifras del README.

Uso (desde la raíz del repo, en Windows con Word):  python scripts/exportar_pdf.py
Se detiene si un patrón del README deja de calzar, para no dejar una cifra vieja.
"""
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fitz  # PyMuPDF
import win32com.client

from docgen.config import PDF, RAIZ_DOC

WD_PDF = 17
SOFFICE = r"C:\Program Files\LibreOffice\program\soffice.exe"


def exportar():
    PDF.mkdir(parents=True, exist_ok=True)
    word = win32com.client.DispatchEx("Word.Application")
    word.Visible = False
    word.DisplayAlerts = 0
    paginas, pendientes = {}, []
    try:
        for docx in sorted(RAIZ_DOC.glob("0*/*.docx")):
            doc = word.Documents.Open(str(docx))
            for i in range(1, doc.TablesOfContents.Count + 1):
                doc.TablesOfContents(i).Update()
            doc.Fields.Update()
            doc.Save()
            destino = PDF / (docx.stem + ".pdf")
            try:
                doc.ExportAsFixedFormat(str(destino), WD_PDF)
            except Exception:  # Word 2007 sin el complemento PDF: el índice ya quedó guardado en el .docx
                pendientes.append(docx)
            doc.Close(False)
    finally:
        word.Quit()
    for docx in pendientes:  # convierte con LibreOffice el .docx que Word ya actualizó
        subprocess.run([SOFFICE, "--headless", "--convert-to", "pdf", "--outdir", str(PDF), str(docx)],
                       check=True, capture_output=True)
    for docx in sorted(RAIZ_DOC.glob("0*/*.docx")):
        with fitz.open(PDF / (docx.stem + ".pdf")) as p:
            paginas[docx.stem] = p.page_count
        print(f"{docx.stem}: {paginas[docx.stem]} páginas")
    return paginas


def cifras_readme(paginas):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import generar_documentacion as g
    from docgen import integracion
    mods = g.cargar_roles()
    cob = g.cobertura(mods)
    valores = {
        "ROLES": len(mods),
        "FUNCIONALIDADES": sum(len(m.ROL["funcionalidades"]) for m in mods),
        "CASOS": sum(len(m.CASOS) for m in mods),
        "REGLAS": len(g.reglas_todas(mods)),
        "HALLAZGOS": len(integracion.HALLAZGOS) + len(integracion.HALLAZGOS_CAPTURAS),
        "CAPTURAS": len(list((RAIZ_DOC / "_imagenes").glob("*.png"))),
        "COBERTURA": f"{cob['cubiertas']} de {cob['total']}",
        "PAGINAS": sum(paginas.values()),
    }
    readme = RAIZ_DOC / "README.md"
    s = readme.read_text(encoding="utf-8")
    for k, v in valores.items():
        patron = re.compile(r"(<!--%s-->)(.*?)(<!--/%s-->)" % (k, k))
        if not patron.search(s):
            raise SystemExit(f"README: el patrón {k} ya no calza; no se actualizan las cifras.")
        s = patron.sub(lambda mm: f"{mm.group(1)}{v}{mm.group(3)}", s)
    tabla = "\n".join(f"| {n} | {p} |" for n, p in sorted(paginas.items()))
    patron = re.compile(r"(<!--PAGINAS_TABLA-->)(.*?)(<!--/PAGINAS_TABLA-->)", re.S)
    if not patron.search(s):
        raise SystemExit("README: el patrón PAGINAS_TABLA ya no calza.")
    s = patron.sub(lambda mm: f"{mm.group(1)}\n| Documento | Páginas |\n|---|---|\n{tabla}\n{mm.group(3)}", s)
    readme.write_text(s, encoding="utf-8")
    print("README actualizado:", valores)


if __name__ == "__main__":
    cifras_readme(exportar())
