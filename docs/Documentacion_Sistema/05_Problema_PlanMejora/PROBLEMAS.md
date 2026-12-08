# VFR-Chile · Registro de problemas

Fecha: 2026-12-08 · Base: commit 05b3167.
Fuente: listas `HALLAZGOS` (H-01..H-19), `HALLAZGOS_CAPTURAS` (H-20..H-22) y `NO_COMPROBADO` de `scripts/docgen/integracion.py`, más dos defectos del propio generador de documentación. P-001..P-022 corresponden a H-01..H-22 en el mismo orden.

## Criterio de gravedad

| Gravedad | Criterio |
|---|---|
| Crítica | Puede inducir una decisión de vuelo insegura sin aviso, o expone datos de ubicación de pilotos a terceros fuera del diseño. Bloquea la publicación. |
| Alta | Rompe una función principal (planificación, seguimiento en vivo, NOTAM) para un grupo de usuarios o permite escribir datos ajenos. |
| Media | Resultado incorrecto o riesgo de seguridad acotado, con mitigación o con aviso parcial al usuario. |
| Baja | Incomodidad, mensaje engañoso o validación ausente que el piloto puede detectar a simple vista; o pendiente de cobertura documental. |
| Riesgo aceptado | Comportamiento conocido y asumido por diseño (así figura en `integracion.py`). Se conserva tal cual; el plan solo propone revisarlo. |

La certeza se copia de `integracion.py`: «verificado en el código» (el coordinador leyó la línea), «observado» (un agente lo ejecutó en local y vio la salida), «leído por un agente» (sin ejecutar ni releer por el coordinador). P-023 en adelante son pendientes de cobertura: lo que no se comprobó.

Ninguna gravedad de esta tabla se calculó a partir de mediciones de impacto (frecuencia, usuarios afectados): no lo comprobé.

## Problemas abiertos

| Id | Título | Gravedad | Rol o módulo | Evidencia (archivo:línea) | Certeza | Estado |
|---|---|---|---|---|---|---|
| P-001 | (H-01) El Worker no exige el Origin: el filtro es solo CORS; curl o un script crean sesiones y leen | Riesgo aceptado | Worker | worker/src/index.js:38-40, 464-469; worker/README.md:43 | observado (sonda local) y verificado en el código | Abierto |
| P-002 | (H-02) seguir.html carga Leaflet desde unpkg.com sin integrity (SRI) | Media | Seguidor del vuelo | seguir.html:19, 98 | verificado en el código | Abierto |
| P-003 | (H-03) Reserva negativa da combustible requerido negativo | Media | Piloto (web) y (app Android) | js/app.js:406-407 | observado y verificado en el código | Abierto |
| P-004 | (H-04) Android consulta el IFIS directo, sin respaldo por el Worker | Media | Piloto (app Android) | js/app.js:1981, 2025-2031 | leído por un agente | Abierto |
| P-005 | (H-05) Se acepta combustible a bordo negativo, sin validación de mínimos | Baja | Piloto (web) | js/app.js:328, 353 | observado | Abierto |
| P-006 | (H-06) Con TAS 0 siguen en verde «Margen…: — L» y «Ocaso en …: —» | Baja | Piloto (web) | js/app.js:460-473 | observado | Abierto |
| P-007 | (H-07) Se acepta origen igual a destino y el plan se guarda | Baja | Piloto (web) | js/app.js:124, 586-589 | observado | Abierto |
| P-008 | (H-08) Guardar plan con nombre existente lo reemplaza sin preguntar | Baja | Piloto (web) | js/app.js:589 | observado | Abierto |
| P-009 | (H-09) Misma matrícula con otro tipo se guarda dos veces; aviso en minúsculas | Baja | Piloto (web) | js/app.js:330-331 | observado | Abierto |
| P-010 | (H-10) Se acepta fecha de salida en el pasado sin aviso | Baja | Piloto (web) | js/app.js:359 | observado | Abierto |
| P-011 | (H-11) Hora inválida solo pone el campo en rojo, sin texto | Baja | Piloto (web) | js/app.js:360 | observado | Abierto |
| P-012 | (H-12) «Invertir ruta» con ruta vacía muestra «Ruta invertida» | Baja | Piloto (web) | js/app.js:584 | leído por un agente | Abierto |
| P-013 | (H-13) Texto de ayuda nombra «Carta visual VAC», el botón real se llama distinto | Baja | Piloto (web) | js/app.js:1436 frente a 233-234 | leído por un agente | Abierto |
| P-014 | (H-14) Permiso de notificaciones negado se ignora (catch vacío) | Baja | Piloto (app Android) | js/app.js:1484 | verificado en el código | Abierto |
| P-015 | (H-15) NOTAM solo se refrescan con la app a la vista | Baja | Piloto (app Android) | js/app.js:2077-2079 | leído por un agente | Abierto |
| P-016 | (H-16) Falla de KeepAwake se ignora sin aviso | Baja | Piloto (app Android) | js/app.js:1515 | leído por un agente | Abierto |
| P-017 | (H-17) Lectura de una sesión pública por diseño (matrícula, ruta, posiciones) | Riesgo aceptado | Worker / Seguidor | worker/src/index.js:27-29, 186-190, 444-447 | observado (sonda local) | Abierto |
| P-018 | (H-18) Espera de 5 s entre lotes solo en memoria (ultLote) | Baja | Worker | worker/src/index.js:161, 209 | leído por un agente | Abierto |
| P-019 | (H-19) Tipo de aeronave saneado quitando solo < y >: «bC172/b» | Baja | Worker | worker/src/index.js:112 | observado (sonda local) | Abierto |
| P-020 | (H-20) A 412 px el campo de hora de salida se sale por la derecha («11:4») y hay desplazamiento horizontal | Media | Piloto (web) · captura 02-pweb-plan.png | css/styles.css:263; index.html:88 | observado (getBoundingClientRect) y regla verificada en el código | Abierto |
| P-021 | (H-21) La ficha de algunos aeródromos (p. ej. SCTB) muestra nombre, correos y celulares de una persona tomados del AIP | Baja | Piloto (web) · captura 05b-pweb-ficha.png | data/aerodromos.js; js/app.js:222 | observado (captura descartada) | Abierto |
| P-022 | (H-22) En seguir.html la atribución tapa la etiqueta del origen y en «aterrizado» el avión tapa la del destino | Baja | Seguidor del vuelo · capturas 06-seg-visor.png, 06c-seg-aterrizado.png | seguir.html:123-124 | observado | Abierto |
| P-023 | Crear/detener seguimiento contra el Worker publicado no se probó (solo local) | Media | Worker / Piloto | scripts/docgen/integracion.py:120 | no comprobado | Abierto |
| P-024 | NOTAM, METAR/TAF, viento pronosticado y relieve con datos reales no se probaron | Media | Piloto (web) y (app Android) | scripts/docgen/integracion.py:121 | no comprobado | Abierto |
| P-025 | Instalación de la PWA y de la app Android, y compilación Android, no se probaron | Media | Piloto (app Android) | scripts/docgen/integracion.py:122 | no comprobado | Abierto |
| P-026 | GPS real, «Directo a», «Más cercanos» y SOS con posición real no se probaron | Media | Piloto (app Android) | scripts/docgen/integracion.py:123 | no comprobado | Abierto |
| P-027 | Expiración real por alarma (12 h / 2 h) del Worker no se vio, solo el campo expira | Baja | Worker | scripts/docgen/integracion.py:124 | no comprobado | Abierto |
| P-028 | Límites de 20 000 posiciones y 500 sesiones globales por día no se probaron | Baja | Worker | scripts/docgen/integracion.py:125 | no comprobado | Abierto |
| P-029 | [POR VALIDAR] URL pública de la app web y canal de distribución Android | Baja | Documentación | scripts/docgen/integracion.py:126 | no comprobado | Abierto |
| P-030 | [POR VALIDAR] Capturas en un teléfono Android real | Baja | Documentación | scripts/docgen/integracion.py:127 | no comprobado | Abierto |
| P-031 | [POR VALIDAR] Quién publica y administra el Worker | Baja | Worker / Documentación | scripts/docgen/integracion.py:128 | no comprobado | Abierto |
| P-032 | [POR VALIDAR] Pasos de instalación en iOS/Safari | Baja | Documentación | scripts/docgen/integracion.py:129 | no comprobado | Abierto |
| P-033 | Generador: las capturas del Piloto (app Android) son las de la web, no de un teléfono | Baja | Generador de documentación | scripts/docgen/roles/piloto_android.py:197-200 | verificado en el código | Abierto |
| P-034 | Generador: la cobertura «el flujo nombra la funcionalidad» es una heurística por raíz de 5 letras | Baja | Generador de documentación | scripts/generar_documentacion.py:53-55, 66-67 | verificado en el código | Abierto |

Nota: P-030 (pendiente de validar con un teléfono) y P-033 (defecto del generador que lo causa) describen el mismo vacío desde dos lados; se cierran juntos.

## Cerrados

| Id | Título | Fecha de cierre | Evidencia del cierre |
|---|---|---|---|
