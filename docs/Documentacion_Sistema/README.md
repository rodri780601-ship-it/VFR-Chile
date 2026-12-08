# Documentacion_Sistema · VFR Chile (versión 1, 2026-12-08)

Paquete documental generado desde el código: manuales por rol, casos de uso, checklist de QA,
matriz de trazabilidad, capturas y PDF. Las cifras de abajo las escribe `scripts/exportar_pdf.py`;
no se editan a mano.

## Cifras

| | |
|---|---|
| Roles documentados | <!--ROLES-->3<!--/ROLES--> |
| Funcionalidades | <!--FUNCIONALIDADES-->57<!--/FUNCIONALIDADES--> |
| Casos de uso (y fichas de QA) | <!--CASOS-->74<!--/CASOS--> |
| Funcionalidades con caso | <!--COBERTURA-->57 de 57<!--/COBERTURA--> |
| Reglas de negocio | <!--REGLAS-->59<!--/REGLAS--> |
| Hallazgos | <!--HALLAZGOS-->22<!--/HALLAZGOS--> |
| Capturas | <!--CAPTURAS-->20<!--/CAPTURAS--> |
| Páginas (PDF) | <!--PAGINAS-->172<!--/PAGINAS--> |

<!--PAGINAS_TABLA-->
| Documento | Páginas |
|---|---|
| Analisis_Sistema | 15 |
| Casos_de_Uso_Piloto_Android | 18 |
| Casos_de_Uso_Piloto_Web | 21 |
| Casos_de_Uso_Seguidor | 9 |
| Checklist_QA | 27 |
| Manual_Rol_Piloto_Android | 33 |
| Manual_Rol_Piloto_Web | 38 |
| Manual_Rol_Seguidor | 11 |
<!--/PAGINAS_TABLA-->

## Qué leer primero

1. `00_Analisis/Analisis_Sistema.docx`: el sistema, roles, permisos, reglas, hallazgos y cobertura.
2. El manual del rol que interesa, en `01_Manuales/`.
3. `03_QA/Checklist_QA.docx` para probar; `04_Trazabilidad/Matriz_Trazabilidad.xlsx` para cruzar.
4. `05_Problema_PlanMejora/` para los problemas abiertos y su plan.

## Estructura

```
00_Analisis/            análisis + INFORME_EJECUCION_<fecha>.md
01_Manuales/            Manual_Rol_Piloto_Web, Manual_Rol_Piloto_Android, Manual_Rol_Seguidor
02_Casos_de_Uso/        un documento por rol
03_QA/                  checklist imprimible, una ficha por caso (todas en NOT TESTED)
04_Trazabilidad/        planilla con trazabilidad, checklist, permisos, reglas, hallazgos, endpoints, sondas, cobertura
05_Problema_PlanMejora/ PROBLEMAS.md y PLAN_MEJORA.md
_imagenes/              capturas (Chrome headless, sin red, datos ficticios)
_pdf/                   copia en PDF con el índice calculado por Word
```

## Regenerar

Desde la raíz del repositorio (Windows con Word instalado para el PDF):

```
python scripts/generar_documentacion.py   # DOCX + XLSX
python scripts/validar_documentacion.py   # validaciones por script
python scripts/exportar_pdf.py            # índices, PDF y cifras de este README
```

El contenido vive en `scripts/docgen/` (`comun.py`, `roles/*.py`, `integracion.py`); la raíz de salida
es `RAIZ_DOC` en `scripts/docgen/config.py`.
