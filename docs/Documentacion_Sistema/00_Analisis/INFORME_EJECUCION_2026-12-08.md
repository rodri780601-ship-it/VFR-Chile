# Informe de ejecución · Documentacion_Sistema v1 · 2026-12-08

Repositorio VFR-Chile, commit 05b3167. Los cambios sin commit en `android/` son solo de fin de línea
(`git diff --numstat` vacío). No había paquete anterior: esta es la versión 1, creada con el método del
apéndice C del prompt v4. El repo no tiene `docs/prompt-documentacion-sistema.md`.

## Cifras

| | v1 (esta) |
|---|---|
| Roles documentados | 3 |
| Funcionalidades | 57 (Piloto web 26 · Piloto Android 28 · Seguidor 3) |
| Casos de uso = fichas de QA | 74 (35 · 28 · 11) |
| Cobertura calculada | 57 de 57 funcionalidades con caso |
| Reglas de negocio | 59 (RN-01..19 comunes, 20..39 web, 40..49 Android, 50..59 Seguidor) |
| Hallazgos | 22 (H-01..H-19 del código y de las sondas, H-20..H-22 de las capturas) |
| Capturas | 20 |
| Páginas PDF | 172 (Análisis 15, manuales 38 + 33 + 11, casos 21 + 18 + 9, QA 27) |
| Problemas en 05_Problema_PlanMejora | 34 abiertos |

## Decisiones de 5 bis (tomadas por el dueño el 2026-12-08)

La app no tiene cuentas ni roles en el servidor. Los roles son perfiles de uso:

- **Piloto (web):** la PWA en el navegador.
- **Piloto (app Android):** la app Capacitor, como rol aparte.
- **Seguidor del vuelo:** el visor `seguir.html`.

No se documentan:

- **Mantenedor de datos:** GitHub Actions y `tools/`; no tiene pantalla.
- **Administrador del Worker:** lo propuso un agente; [POR VALIDAR].

Funcionalidades: el coordinador fijó la lista antes de lanzar los agentes. Los agentes propusieron:

- **Piloto (web)**, agregar:
  - «Calcular altura mínima», que hoy va dentro del navlog.
  - Los «Ejemplos para el simulador».
  - «Borrar todos los datos guardados».
- **Piloto (app Android)**:
  - Confirmó que existen «Simular el vuelo», «Registrar el vuelo con la pantalla apagada» y «Usar el mapa sin conexión».
  - «Instalar la app Android» existe solo fuera de la app (APK o tienda).

No se agregó ninguna: queda para decisión del dueño.

## Sondas (6 bis)

Las sondas se corrieron en local: la app con `python -m http.server` y Chrome headless sin red externa; el Worker con `npx wrangler dev`. La tabla completa está en la sección 8 del análisis y en la hoja «Sondas». Lo principal que se observó:

| Sonda | Piloto (web) | Piloto (app Android) | Seguidor / Worker |
|---|---|---|---|
| Borrarse a sí mismo | no aplica | no aplica | DELETE con su token 204; ajeno 404 |
| Datos solapados | plan reemplazado sin preguntar; origen = destino aceptado | igual que la web (leído) | t repetido ignorado (leído, no ejecutado) |
| Inicio posterior al fin | hora 25:99 rechazada; salida en 2020 aceptada | no aplica | salida fuera de −24 h..+48 h: 400 |
| Dígito verificador | no aplica | no aplica | no aplica |
| Fuera de ámbito | no aplica (token local) | no aplica | leer ajena 200 (pública por diseño); escribir, PATCH o DELETE sin token o con uno ajeno: 404 |
| Valor falso | reserva −45, combustible −50 y TAS 0 aceptados | no aplica | coordenadas fuera de rango descartadas (200); NaN 400; lote de 201: 413 |
| Datos personales por la API | solo matrícula, tipo, ruta y horas (leído) | `data: {}` al IFIS (leído) | sin nombre, teléfono, correo, IP ni token (observado) |

## Qué verifiqué yo (coordinador) y cómo

- **Afirmaciones fuertes, leyendo la línea:**
  - H-01: el Origin solo se mira en OPTIONS (`worker/src/index.js:464`).
  - H-02: Leaflet sin SRI (`seguir.html:19, 98`).
  - H-03: la reserva sin tope (`js/app.js:407-408`).
  - H-14: `catch {}` vacío al pedir el permiso de notificaciones (`js/app.js:1484`).
  - H-20: la regla `.dt-row` (`css/styles.css:263`).

  Las cinco son ciertas. El agente del plan corrigió dos citas de línea (H-03 y H-05); ya están corregidas.
- **Validación por script** (`scripts/validar_documentacion.py`): revisa capturas ↔ claves, claves de CAMPOS, que cada `traz` apunte a una funcionalidad, que las reglas citadas existan y que no haya ids duplicados. Para verla fallar, retiré `04b-pweb-cercanos.png`: dio 2 errores. Al restaurarla volvió a OK.
- **Estructura de los 8 PDF:**
  - 0 «Actualizar campo»: el índice está calculado.
  - 0 marcadores de captura faltante.
  - 0 palabras con dos tildes.
  - El pie «Página X de Y» está presente.
- **Páginas que miré rasterizadas:**
  - del análisis: el índice, la matriz de permisos y los estados en apaisado, y la tabla de hallazgos;
  - una página del manual web con la captura del Plan;
  - una página del checklist de QA, donde las listas reinician en 1 en cada ficha.
- **Captura:** abrí `06b-seg-sin-senal.png` y muestra el estado «Sin señal». Las 20 las miró el agente de capturas.

## Defectos de la aplicación, por gravedad

- **Verificados por mí en el código:**
  - H-02 (media).
  - H-03 (media, también observado).
  - H-20 (media, también observado).
  - H-14 (baja).
  - H-01 (riesgo aceptado, también observado).
- **Observados por agentes:**
  - H-05, H-06, H-07, H-08, H-09, H-10 y H-11 (bajas).
  - H-17 (riesgo aceptado).
  - H-19, H-21 y H-22 (bajas).
- **Solo leídos por un agente:**
  - H-04 (media).
  - H-12, H-13, H-15, H-16 y H-18 (bajas).

## Lo que no comprobé

- Nada se probó contra el Worker publicado, el IFIS, meteochile ni Open-Meteo.
- Que el proyecto Android compile, la instalación en un teléfono, y el GPS o el segundo plano reales: no lo comprobé.
- Las capturas del Piloto (app Android) son las de la web: no hay emulador.
- La expiración por alarma del Worker y los límites de 20 000 posiciones y 500 sesiones por día: no lo comprobé.
- La ventana «Seguimiento en vivo» que aparece después de crear el enlace: no está capturada.
- Las capturas usan teselas lisas, así que no se ve el fondo cartográfico.

## Defectos de mi propio trabajo y del generador

- Los subtítulos «5.x» y el índice que se listaba a sí mismo: los vi en el PDF y los corregí.
- El rótulo «Pasos:» podía quedar solo al pie de página; ahora va con keep-with-next.
- Este Word es Office 2007 y no exporta a PDF. `exportar_pdf.py` usa Word para el índice y LibreOffice para el PDF.
- Una primera exportación falló sin mostrar el error, porque un filtro grep lo ocultó. Se repitió y se verificó el texto del PDF.
- La cobertura «el flujo la nombra» es una heurística por raíz de 5 letras (P-034).

## Archivos

- **Nuevos:**
  - `scripts/generar_documentacion.py`, `scripts/exportar_pdf.py` y `scripts/validar_documentacion.py`;
  - `scripts/docgen/` (`config`, `docx_util`, `comun`, `integracion`, `roles/*`);
  - `docs/Documentacion_Sistema/` completo.
- **Sin tocar:** el código de la app.
- **Sin commit.**
- **Efectos laterales:** un agente corrió `npm install` en `worker/`. `node_modules` está ignorado y restauró `worker/package-lock.json` con git.
- **Fuera del repo:** los scripts de capturas y de sondas quedaron en el scratchpad de la sesión: `C:\Users\limc_\AppData\Local\Temp\claude\s\951049251372\scratchpad\`.
