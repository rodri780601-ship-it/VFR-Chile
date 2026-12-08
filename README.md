# Cartas VAC y ENR 7 georreferenciadas (VFR Chile)

Generadas por `tools/update_cartas.py` desde los PDF del AIP Chile (DGAC). Esta rama se reemplaza en cada ejecución (un solo commit). `cartas.json` lista cada carta con su caja `bounds` [[S, W], [N, E]] y la imagen WebP ya reproyectada a Web Mercator (EPSG:3857). `reporte.md` es el reporte de validación.

Superposición aproximada: verifica siempre la carta vigente del AIP.
