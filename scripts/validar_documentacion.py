"""Validaciones por script del paquete. Sale con código 1 si alguna falla.

Uso (desde la raíz):  python scripts/validar_documentacion.py
"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import generar_documentacion as g
from docgen import comun, integracion
from docgen.config import IMAGENES

errores = []
mods = g.cargar_roles()

# 1. capturas: toda clave tiene archivo y todo archivo tiene clave
usadas = set()
for m in mods:
    nombres_f = {f["nombre"] for f in m.ROL["funcionalidades"]}
    for func, png in getattr(m, "CAPTURAS", {}).items():
        usadas.add(png)
        if func not in nombres_f:
            errores.append(f"CAPTURAS de {m.ROL['clave']}: «{func}» no es una funcionalidad")
        if not (IMAGENES / f"{png}.png").exists():
            errores.append(f"CAPTURAS de {m.ROL['clave']}: falta {png}.png")
    # 3. toda clave de CAMPOS es una funcionalidad
    for func in getattr(m, "CAMPOS", {}):
        if func not in nombres_f:
            errores.append(f"CAMPOS de {m.ROL['clave']}: «{func}» no es una funcionalidad (no se imprimiría)")
    # 2. toda funcionalidad de traz existe
    for c in m.CASOS:
        if c["traz"][1] not in nombres_f:
            errores.append(f"{c['id']}: traz apunta a «{c['traz'][1]}», que no es funcionalidad del rol")
usadas |= set(integracion.CAPTURAS_SIN_FUNCIONALIDAD)
for png in IMAGENES.glob("*.png"):
    if png.stem not in usadas:
        errores.append(f"captura sin clave: {png.name}")

# 4. reglas citadas definidas; ids únicos
reglas = g.reglas_todas(mods)
ids_reglas = [r[0] for r in reglas]
dup = {x for x in ids_reglas if ids_reglas.count(x) > 1}
if dup:
    errores.append(f"reglas duplicadas: {sorted(dup)}")
for m in mods:
    for c in m.CASOS:
        for rn in c["rn"]:
            if rn not in ids_reglas:
                errores.append(f"{c['id']} cita {rn}, que no está definida")
ids_casos = [c["id"] for m in mods for c in m.CASOS]
dup = {x for x in ids_casos if ids_casos.count(x) > 1}
if dup:
    errores.append(f"casos duplicados: {sorted(dup)}")
ids_h = [x[0] for x in integracion.HALLAZGOS + integracion.HALLAZGOS_CAPTURAS]
if len(ids_h) != len(set(ids_h)):
    errores.append("hallazgos con id duplicado")

# 5. referencias genéricas sin resolver
texto = repr([m.ROL for m in mods] + [m.CASOS for m in mods] + [comun.REGLAS_COMUNES])
for patron in (r"\[HALLAZGO:", r"ver hallazgo propuesto"):
    if re.search(patron, texto):
        errores.append(f"queda una referencia sin resolver: {patron}")

for e in errores:
    print("ERROR:", e)
print("validación:", "OK" if not errores else f"{len(errores)} errores")
sys.exit(1 if errores else 0)
