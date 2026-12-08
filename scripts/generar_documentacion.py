"""Genera el paquete Documentacion_Sistema (DOCX + XLSX) desde los módulos de scripts/docgen.

Uso (desde la raíz del repo):  python scripts/generar_documentacion.py
Después:                        python scripts/exportar_pdf.py   (índices, PDF y cifras del README)
"""
import importlib
import re
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

from docgen import comun, integracion
from docgen.config import CONTROL_CAMBIOS, FECHA, IMAGENES, RAIZ_DOC, ROLES, VERSION
from docgen.docx_util import apaisada, ficha, h, imagen, numerada, nuevo, par, tabla, vinetas

CLAVES_CASO = ["id", "nombre", "objetivo", "descripcion", "permisos", "precondiciones", "entradas", "flujo",
               "resultado", "fa", "fe", "rn", "validaciones", "datos", "traz", "verifica"]
CLAVES_FUNC = ["nombre", "objetivo", "quien", "precondiciones", "pasos", "resultado", "validaciones", "errores",
               "consideraciones", "restricciones", "alternativos"]


def sin_tildes(s):
    return "".join(c for c in unicodedata.normalize("NFD", str(s).lower()) if unicodedata.category(c) != "Mn")


def cargar_roles():
    mods = []
    for clave in ROLES:
        m = importlib.import_module(f"docgen.roles.{clave}")
        mods.append(m)
    return mods


def reglas_todas(mods):
    reglas = list(comun.REGLAS_COMUNES)
    for m in mods:
        reglas += list(getattr(m, "REGLAS_NUEVAS", []))
    return reglas


# ---------------------------------------------------------------- cobertura (calculada, no afirmada)
_VACIAS = {"consultar", "gestionar", "usar", "abrir", "la", "las", "los", "el", "en", "de", "del", "a", "un", "una",
           "y", "o", "app", "boton"}
_ERROR = ("error", "rechaz", "falla", "fallo", "sin conexion", "invalid", "no disponible", "deneg", "sin senal",
          "vacio", "inexistente", "expirad", "no permitid", "caido", "sin permiso", "negad", "sin datos", "fuera de")


def _raices(nombre):
    pal = re.findall(r"[a-z0-9]+", sin_tildes(nombre))
    return [p[:5] for p in pal if p not in _VACIAS and len(p) > 2]


def cobertura(mods):
    filas, sin_caso, solo_error, sin_mencion = [], [], [], []
    for m in mods:
        for f in m.ROL["funcionalidades"]:
            casos = [c for c in m.CASOS if c["traz"][1] == f["nombre"]]
            ids = [c["id"] for c in casos]
            err = [c for c in casos if any(k in sin_tildes(c["nombre"]) for k in _ERROR)]
            raices = _raices(f["nombre"])
            mencion = [c for c in casos if raices and any(
                r in sin_tildes(" ".join(map(str, c["flujo"])) + " " + c["nombre"]) for r in raices)]
            if not casos:
                sin_caso.append((m.ROL["nombre"], f["nombre"]))
            elif len(err) == len(casos):
                solo_error.append((m.ROL["nombre"], f["nombre"]))
            if casos and not mencion:
                sin_mencion.append((m.ROL["nombre"], f["nombre"]))
            filas.append([m.ROL["nombre"], f["nombre"], len(casos), ", ".join(ids) or "SIN CASO",
                          "Sí" if mencion else ("—" if not casos else "No")])
    total = len(filas)
    cubiertas = total - len(sin_caso)
    return {"filas": filas, "total": total, "cubiertas": cubiertas, "sin_caso": sin_caso,
            "solo_error": solo_error, "sin_mencion": sin_mencion}


# ---------------------------------------------------------------- análisis
def analisis(mods, cob):
    d = nuevo("Análisis del sistema", "Roles, permisos, reglas, hallazgos y cobertura", VERSION, FECHA)
    h(d, "Control de cambios")
    tabla(d, ["Versión", "Fecha", "Cambio"], CONTROL_CAMBIOS, [2, 3, 12])

    S = comun.SISTEMA
    h(d, "1. El sistema")
    par(d, S["descripcion"])
    h(d, "1.1 Arquitectura", 2)
    vinetas(d, S["arquitectura"])
    h(d, "1.2 Componentes", 2)
    tabla(d, ["Componente", "Archivo", "Para qué"], S["componentes"], [4, 5, 8])
    h(d, "1.3 Fuentes de datos", 2)
    tabla(d, ["Fuente", "Servicio", "Qué entrega", "Cómo se actualiza"], S["fuentes_datos"], [3.5, 4.5, 4.5, 4.5])
    h(d, "1.4 Cómo se armó este paquete", 2)
    vinetas(d, integracion.METODO)

    h(d, "2. Roles")
    par(d, "La aplicación no tiene cuentas ni inicio de sesión. Los roles de este paquete son perfiles de uso "
           "definidos por el dueño del repositorio el " + FECHA + "; el servidor (Worker) no los distingue: solo "
           "filtra por la cabecera Origin y, para escribir en un seguimiento, por su token.")
    tabla(d, ["Rol", "Clave", "Cómo accede", "Resumen", "Funcionalidades", "Casos"],
          [[m.ROL["nombre"], m.ROL["clave"], m.ROL["acceso"], m.ROL["resumen"], len(m.ROL["funcionalidades"]),
            len(m.CASOS)] for m in mods], [3, 2.6, 4, 5, 1.6, 1.2])
    h(d, "2.1 Roles que NO se documentan", 2)
    tabla(d, ["Rol", "Motivo"], comun.ROLES_NO_DOCUMENTADOS, [4, 13])

    apaisada(d)
    h(d, "3. Matriz de permisos por acción")
    par(d, "Lo que decide el servidor (Worker) y lo que solo existe en el cliente se distingue en la columna de "
           "la acción.")
    tabla(d, ["Acción", "Piloto (web)", "Piloto (app Android)", "Seguidor del vuelo"], comun.PERMISOS,
          [10, 4.5, 4.5, 4.5])

    h(d, "4. Estados del seguimiento en vivo")
    tabla(d, ["Estado", "Cómo se llega", "Qué ve el seguidor"], comun.ESTADOS_SEGUIMIENTO, [4, 9.5, 9.5])

    h(d, "5. Interfaces (endpoints)")
    h(d, "5.1 Worker de seguimiento y proxy del IFIS", 2)
    tabla(d, ["Método", "Ruta", "Para qué", "Quién puede", "Respuestas"], comun.ENDPOINTS_WORKER,
          [1.6, 4, 6, 4.5, 7])
    n = 1
    for m in mods:
        if getattr(m, "ENDPOINTS", None):
            n += 1
            h(d, f"5.{n} Servicios que usa: {m.ROL['nombre']}", 2)
            tabla(d, ["Método", "Ruta / servicio", "Para qué", "Quién"], m.ENDPOINTS, [1.6, 8, 8, 5.5])

    h(d, "6. Reglas de negocio")
    tabla(d, ["Id", "Nombre", "Descripción", "Dónde vive"], reglas_todas(mods), [1.4, 4.5, 11, 6])

    h(d, "7. Hallazgos")
    par(d, "Severidad: Alta (pierde datos, expone datos o deja al piloto con información equivocada), Media "
           "(falla una función o una validación), Baja (forma, texto o caso raro), Riesgo aceptado (documentado así "
           "en el repositorio). Origen de la evidencia: «verificado en el código» (lo leyó el coordinador con la "
           "línea), «observado» (un agente lo ejecutó y vio la salida) o «leído por un agente».")
    tabla(d, ["Id", "Hallazgo", "Severidad", "Rol / módulo", "Evidencia", "Estado y evidencia"],
          integracion.HALLAZGOS, [1.4, 8, 2, 3, 5, 4])
    h(d, "7 bis. Hallazgos encontrados al capturar las pantallas")
    if integracion.HALLAZGOS_CAPTURAS:
        tabla(d, ["Id", "Hallazgo", "Severidad", "Captura", "Estado y evidencia"], integracion.HALLAZGOS_CAPTURAS,
              [1.4, 10, 2, 4, 6])
    else:
        par(d, "Ninguno.")

    h(d, "8. Pruebas negativas fijas (sondas)")
    par(d, "Ejecutadas en local (Worker con `wrangler dev`, app servida en localhost), nunca contra producción.")
    tabla(d, ["Sonda", "Piloto (web)", "Piloto (app Android)", "Seguidor del vuelo / Worker"], integracion.SONDAS,
          [4.5, 6, 6, 6.5])

    d.add_section()
    s = d.sections[-1]
    s.orientation = 0
    s.page_width, s.page_height = s.page_height, s.page_width
    h(d, "9. Cobertura de funcionalidades por casos de uso")
    par(d, f"Calculada por el generador: {cob['cubiertas']} de {cob['total']} funcionalidades tienen al menos un "
           f"caso ({100 * cob['cubiertas'] // max(cob['total'], 1)} %). Como cada caso declara su funcionalidad, ese "
           "cruce no basta; la columna «El flujo la nombra» comprueba además que el flujo del caso mencione la "
           "funcionalidad (comparación sin tildes, por raíz de 5 letras).")
    tabla(d, ["Rol", "Funcionalidad", "Casos", "Ids", "El flujo la nombra"], cob["filas"], [3, 5.5, 1.3, 5, 2])
    par(d, "Funcionalidades sin caso: " + ("; ".join(f"{a} · {b}" for a, b in cob["sin_caso"]) or "ninguna") + ".")
    par(d, "Funcionalidades cuyo único caso es de error: " +
        ("; ".join(f"{a} · {b}" for a, b in cob["solo_error"]) or "ninguna") + ".")
    par(d, "Funcionalidades cuyo flujo no las nombra: " +
        ("; ".join(f"{a} · {b}" for a, b in cob["sin_mencion"]) or "ninguna") + ".")

    h(d, "10. Pendientes [POR VALIDAR] y lo que no se comprobó")
    vinetas(d, integracion.NO_COMPROBADO)
    return d


# ---------------------------------------------------------------- manuales
def manual(m):
    R = m.ROL
    d = nuevo(f"Manual de usuario · {R['nombre']}", R["resumen"], VERSION, FECHA)
    h(d, "Control de cambios")
    tabla(d, ["Versión", "Fecha", "Cambio"], CONTROL_CAMBIOS, [2, 3, 12])
    h(d, "1. Introducción")
    par(d, R["objetivo"])
    par(d, R["acceso"], "Cómo se accede: ")
    h(d, "2. Alcance")
    h(d, "Lo que puede hacer", 2); vinetas(d, R["alcance"])
    h(d, "Lo que no puede hacer", 2); vinetas(d, R["fuera_alcance"])
    h(d, "3. Requisitos")
    vinetas(d, R["requisitos"])
    h(d, "4. Inicio de sesión")
    par(d, "La aplicación no tiene cuentas: no se ingresa usuario ni contraseña. Así se empieza a usar:")
    numerada(d, R["funcionalidades"][0]["pasos"])
    par(d, "No hay cierre de sesión: basta con cerrar la pestaña o la app. Los datos guardados quedan en el "
           "dispositivo.")
    h(d, "5. La interfaz")
    tabla(d, ["Elemento", "Descripción"], R["interfaz"], [4.5, 12.5])
    h(d, "6. Funcionalidades")
    capt = getattr(m, "CAPTURAS", {})
    campos = getattr(m, "CAMPOS", {})
    for i, f in enumerate(R["funcionalidades"], 1):
        h(d, f"6.{i} {f['nombre']}", 2)
        par(d, f["objetivo"], "Objetivo: ")
        par(d, f["quien"], "Quién: ")
        if f["precondiciones"]:
            par(d, "", "Antes de empezar:"); vinetas(d, f["precondiciones"])
        par(d, "", "Pasos:"); numerada(d, f["pasos"])
        par(d, f["resultado"], "Resultado: ")
        if f["nombre"] in campos:
            par(d, "", "Campos:")
            tabla(d, ["Campo", "Obligatorio", "Regla", "Notas"], campos[f["nombre"]], [3.5, 2, 6, 5.5])
        for clave, rot in (("validaciones", "Validaciones"), ("errores", "Mensajes de error"),
                           ("consideraciones", "Consideraciones"), ("restricciones", "Restricciones"),
                           ("alternativos", "Caminos alternativos")):
            if f.get(clave):
                par(d, "", rot + ":"); vinetas(d, f[clave])
        if f["nombre"] in capt:
            nom = capt[f["nombre"]]
            imagen(d, IMAGENES / f"{nom}.png", f"Figura: {f['nombre']} ({nom}.png)")
    h(d, "7. Errores frecuentes"); vinetas(d, R["errores_frecuentes"])
    h(d, "8. Buenas prácticas"); vinetas(d, R["buenas_practicas"])
    h(d, "9. Preguntas frecuentes")
    for q, a in R["faq"]:
        par(d, "", q); par(d, a)
    return d


# ---------------------------------------------------------------- casos de uso
def casos(m):
    R = m.ROL
    d = nuevo(f"Casos de uso · {R['nombre']}", None, VERSION, FECHA)
    h(d, "Control de cambios")
    tabla(d, ["Versión", "Fecha", "Cambio"], CONTROL_CAMBIOS, [2, 3, 12])
    h(d, "1. Lista de casos")
    tabla(d, ["Id", "Caso", "Funcionalidad"], [[c["id"], c["nombre"], c["traz"][1]] for c in m.CASOS], [2.5, 8, 6.5])
    h(d, "2. Casos")
    for c in m.CASOS:
        h(d, f"{c['id']} · {c['nombre']}", 2)
        ficha(d, [("Objetivo", c["objetivo"]), ("Descripción", c["descripcion"]), ("Permisos", c["permisos"]),
                  ("Precondiciones", c["precondiciones"]), ("Entradas", c["entradas"])])
        par(d, "", "Flujo principal:"); numerada(d, c["flujo"])
        ficha(d, [("Resultado esperado", c["resultado"]), ("Flujos alternativos", c["fa"]),
                  ("Flujos de excepción", c["fe"]), ("Reglas", ", ".join(c["rn"]) or "—"),
                  ("Validaciones", c["validaciones"]), ("Datos de prueba", c["datos"]),
                  ("Trazabilidad", [f"Módulo: {c['traz'][0]}", f"Funcionalidad: {c['traz'][1]}",
                                    f"Pantalla: {c['traz'][2]}", f"Servicio: {c['traz'][3]}",
                                    f"Almacenamiento: {c['traz'][4]}"]),
                  ("Cómo se verifica", c["verifica"])])
    return d


# ---------------------------------------------------------------- QA
def qa(mods):
    d = nuevo("Checklist de QA", "Una ficha por caso de uso, más pruebas negativas", VERSION, FECHA)
    h(d, "Control de cambios")
    tabla(d, ["Versión", "Fecha", "Cambio"], CONTROL_CAMBIOS, [2, 3, 12])
    h(d, "Cómo usar este checklist")
    vinetas(d, ["Cada ficha parte en NOT TESTED. Anote OK, FALLA o BLOQUEADO, la fecha, el dispositivo y su nombre.",
                "Pruebe contra un Worker local o de pruebas, nunca con datos de vuelos reales de terceros.",
                "Si el resultado difiere del esperado, describa lo que vio y adjunte captura."])
    for m in mods:
        h(d, m.ROL["nombre"])
        for c in m.CASOS:
            h(d, f"{c['id']} · {c['nombre']}", 2)
            par(d, "", "Pasos:"); numerada(d, c["flujo"])
            ficha(d, [("Resultado esperado", c["resultado"]), ("Comprobar", c["verifica"]),
                      ("Datos", c["datos"]), ("Resultado", "NOT TESTED  ☐ OK  ☐ FALLA  ☐ BLOQUEADO"),
                      ("Fecha / dispositivo / probador", ""), ("Observaciones", "")])
    h(d, "Pruebas negativas (sondas)")
    tabla(d, ["Sonda", "Piloto (web)", "Piloto (app Android)", "Seguidor / Worker"], integracion.SONDAS,
          [3.5, 4.5, 4.5, 4.5])
    h(d, "Pruebas de concurrencia y de conectividad")
    vinetas(d, integracion.PRUEBAS_EXTRA)
    return d


# ---------------------------------------------------------------- planilla
def planilla(mods, cob):
    wb = Workbook()
    azul = PatternFill("solid", fgColor="1F3A5F")

    def hoja(nombre, enc, filas, anchos):
        ws = wb.create_sheet(nombre)
        ws.append(enc)
        for f in filas:
            ws.append(["\n".join(map(str, x)) if isinstance(x, (list, tuple)) else x for x in f])
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF"); c.fill = azul
        for i, a in enumerate(anchos):
            ws.column_dimensions[chr(65 + i)].width = a
        for row in ws.iter_rows(min_row=2):
            for c in row:
                c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.freeze_panes = "B2"
        ws.auto_filter.ref = ws.dimensions

    wb.remove(wb.active)
    hoja("Trazabilidad", ["Caso", "Rol", "Nombre", "Módulo", "Funcionalidad", "Pantalla", "Servicio", "Almacenamiento",
                          "Reglas"],
         [[c["id"], m.ROL["nombre"], c["nombre"], *c["traz"], ", ".join(c["rn"])] for m in mods for c in m.CASOS],
         [14, 16, 40, 22, 30, 22, 30, 22, 14])
    hoja("Checklist", ["Caso", "Rol", "Nombre", "Resultado", "Fecha", "Dispositivo", "Probador", "Observaciones"],
         [[c["id"], m.ROL["nombre"], c["nombre"], "NOT TESTED", "", "", "", ""] for m in mods for c in m.CASOS],
         [14, 16, 45, 14, 12, 16, 16, 40])
    hoja("Permisos", ["Acción", "Piloto (web)", "Piloto (app Android)", "Seguidor del vuelo"], comun.PERMISOS,
         [50, 22, 22, 22])
    hoja("Reglas", ["Id", "Nombre", "Descripción", "Dónde vive"], reglas_todas(mods), [8, 30, 70, 35])
    hoja("Hallazgos", ["Id", "Hallazgo", "Severidad", "Rol / módulo", "Evidencia", "Estado y evidencia"],
         integracion.HALLAZGOS + integracion.HALLAZGOS_CAPTURAS, [8, 70, 12, 18, 35, 30])
    hoja("Endpoints", ["Método", "Ruta", "Para qué", "Quién puede", "Respuestas"], comun.ENDPOINTS_WORKER,
         [9, 30, 45, 30, 50])
    hoja("Sondas", ["Sonda", "Piloto (web)", "Piloto (app Android)", "Seguidor / Worker"], integracion.SONDAS,
         [24, 45, 45, 45])
    hoja("Cobertura", ["Rol", "Funcionalidad", "Casos", "Ids", "El flujo la nombra"], cob["filas"], [18, 40, 8, 40, 16])
    return wb


def main():
    mods = cargar_roles()
    for m in mods:  # forma mínima: falla fuerte si falta una clave
        for f in m.ROL["funcionalidades"]:
            falt = [k for k in CLAVES_FUNC if k not in f]
            assert not falt, f"{m.ROL['clave']} · {f.get('nombre')}: faltan {falt}"
        for c in m.CASOS:
            falt = [k for k in CLAVES_CASO if k not in c]
            assert not falt, f"{c.get('id')}: faltan {falt}"
    cob = cobertura(mods)
    for sub in ("00_Analisis", "01_Manuales", "02_Casos_de_Uso", "03_QA", "04_Trazabilidad"):
        (RAIZ_DOC / sub).mkdir(parents=True, exist_ok=True)
    analisis(mods, cob).save(RAIZ_DOC / "00_Analisis" / "Analisis_Sistema.docx")
    for m in mods:
        manual(m).save(RAIZ_DOC / "01_Manuales" / m.ROL["archivo"])
        casos(m).save(RAIZ_DOC / "02_Casos_de_Uso" / f"Casos_de_Uso_{m.ROL['clave']}.docx")
    qa(mods).save(RAIZ_DOC / "03_QA" / "Checklist_QA.docx")
    planilla(mods, cob).save(RAIZ_DOC / "04_Trazabilidad" / "Matriz_Trazabilidad.xlsx")
    print(f"ok: {len(mods)} roles, {sum(len(m.ROL['funcionalidades']) for m in mods)} funcionalidades, "
          f"{sum(len(m.CASOS) for m in mods)} casos, cobertura {cob['cubiertas']}/{cob['total']}")


if __name__ == "__main__":
    main()
