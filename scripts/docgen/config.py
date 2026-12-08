"""Configuración única del paquete documental. Todos los scripts usan RAIZ_DOC."""
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
VERSION = 1
FECHA = "2026-12-08"          # salida de `date` el día de la generación
RAIZ_DOC = REPO / "docs" / "Documentacion_Sistema"
IMAGENES = RAIZ_DOC / "_imagenes"
PDF = RAIZ_DOC / "_pdf"

# Orden fijo de los roles (decisión del dueño, 2026-12-08)
ROLES = ["piloto_web", "piloto_android", "seguidor"]

CONTROL_CAMBIOS = [
    ["1", FECHA, "Versión inicial, generada desde el código del repositorio (commit 05b3167 más cambios sin commit en android/)."],
]
