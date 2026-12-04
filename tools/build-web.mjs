/* Copia la app web a www/ para empaquetarla con Capacitor (Android).
   La web de GitHub Pages se sirve desde la raíz del repo y NO usa este script.
   En www/ Leaflet se toma de node_modules (www/vendor/leaflet/) en vez de unpkg, para que la app funcione sin conexión. */
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const www = join(root, 'www');
const LEAFLET_CDN = 'https://unpkg.com/leaflet@1.9.4/dist/';

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
for (const f of ['index.html', 'manifest.webmanifest', 'css', 'js', 'data', 'icons'])
  cpSync(join(root, f), join(www, f), { recursive: true });

const leaflet = join(root, 'node_modules', 'leaflet', 'dist');
if (!existsSync(leaflet)) { console.error('Falta Leaflet en node_modules: ejecuta "npm install".'); process.exit(1); }
cpSync(leaflet, join(www, 'vendor', 'leaflet'), { recursive: true });

/* Runtime de Capacitor para <script> (registerPlugin): la app no usa bundler, y el puente nativo
   solo inyecta los encabezados de los plugins. La web no lo carga: allí window.Capacitor no existe. */
cpSync(join(root, 'node_modules', '@capacitor', 'core', 'dist', 'capacitor.js'), join(www, 'vendor', 'capacitor.js'));

const idx = join(www, 'index.html');
let html = readFileSync(idx, 'utf8');
const APP = '<script src="js/app.js"></script>';
if (!html.includes(LEAFLET_CDN) || !html.includes(APP)) { console.error('index.html cambió (Leaflet de unpkg o js/app.js): actualiza tools/build-web.mjs.'); process.exit(1); }
html = html.replace(/(<(?:link|script)[^>]*?)\s+crossorigin="anonymous"/g, (m, a) => a.includes(LEAFLET_CDN) ? a : m)
  .split(LEAFLET_CDN).join('vendor/leaflet/')
  .replace(APP, '<script src="vendor/capacitor.js"></script>\n  ' + APP);
writeFileSync(idx, html);
console.log('www/ listo (Leaflet y Capacitor locales en www/vendor/).');
