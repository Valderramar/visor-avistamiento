# Visor de avistamiento — guía para Claude Code

App web (PWA) para Android que estima la ubicación de una columna de humo: el usuario apunta con la cámara a la base del humo y la app proyecta la línea de vista (rumbo + ángulo vertical + altura del observador) sobre un modelo de elevación. Hecha para la coordinación de incendios forestales de CONAF, Región de Los Lagos. Usuario: Rodrigo Valderrama (Puerto Montt). Idioma de la interfaz y de los textos: español de Chile.

- Producción: https://valderramar.github.io/visor-avistamiento/ (GitHub Pages, rama `main`, carpeta raíz).
- Sin build ni framework: HTML, CSS y JS planos. Leaflet 1.9.4 va copiado en el repo.
- Idea a futuro: integrarlo como módulo de terreno de Coigue-1 (React + Vite + Supabase + Cloudflare Pages) para que los jefes de brigada reporten avistamientos y se crucen rumbos automáticamente.

## Archivos

| Archivo | Qué hace |
|---|---|
| `index.html` | Estructura y CSS (HUD, retícula SVG, dock, hojas deslizables: resultado, calibrar, ocho, bitácora, ajustes). |
| `app.js` | Toda la lógica de interfaz, sensores, terreno, referencias, bitácora y actualización. Un solo bloque `{ 'use strict' … }`. Expone `window.__visor` para pruebas. |
| `geo.js` | Geometría pura, sin DOM (también se carga en Node): destino/rumbo/distancia, UTM (Snyder), GMS, declinación, cámara desde Euler o cuaternión, perfil e intersección rayo-terreno, cruce de rumbos, teselas. |
| `decl.js` | Grilla de declinación magnética WMM2025 para Chile continental (1°, épocas 2026.0 y 2029.0). Generada con `pygeomag`. |
| `sw.js` | Service worker: app de red primero con `cache: 'no-cache'`; teselas DEM, de mapa y celdas viales con caché primero. |
| `version.json` | Versión publicada; la app la compara para autoactualizarse. |
| `desvio.js` | Curva de desvío de la brújula (armónicos 1 y 2) medida con una vuelta de ida y otra de regreso contra el giroscopio; se descuenta en `rawOf()`. Vale 2 h y 500 m (`LIM`); el término constante lo pone el hito. |
| `sol.js` | Azimut y altura del sol y la luna sin red (Meeus), para calibrar: se apunta al astro y la brújula se mide al bajar el teléfono al horizonte, con el giroscopio de puente. |
| `refer.js` | Elige y redacta la referencia de un punto (lugar, relieve, río, acceso, agua, alertas) sin red ni DOM, con la precisión de la zona. |
| `data/ref/` | Base de referencias sin señal: `pack.json` (lugares, cruces, puentes y ríos por celda), `admin.json`, `agua.json`, `areas.json`, `index.json` (versión, fuentes, cobertura). |
| `data/vial/` | Red Vial de Vialidad (MOP) para Los Lagos y Los Ríos en celdas de 0,1° (`c/<lat10>_<lon10>.json`) + `index.json`. La genera la Action. |
| `tools/build-vial.mjs` | Descarga la Red Vial por región desde ArcGIS Online y la divide en celdas. `MOCK=` y `OUT=` para pruebas sin red. |
| `.github/workflows/red-vial.yml` | Action «Descargar red vial» (manual con regiones, o al cambiar el script). Hace commit de `data/vial`. |
| `tests/` | Pruebas en Chrome sin interfaz (puppeteer-core) con sensores, GPS, terreno y servicios simulados. |

## Cómo calcula

1. **Orientación** (tres fuentes en `S.buf`): `q` = `AbsoluteOrientationSensor` (cuaternión), `e` = evento `deviceorientationabsolute`, `g` = giroscopio relativo (`RelativeOrientationSensor` o `deviceorientation` no absoluto). La cámara trasera es el eje −Z del equipo; el vector se pasa a marco Este-Norte-Arriba (`camFromQuat` / `camFromEuler`, verificados entre sí).
2. **Correcciones** (en orden): inclinación por visuales recíprocas (`S.tilt.b`, de la marca A a la B y de vuelta; sobre una mesa no sirve, porque lo inclinado del apoyo queda como error del sensor) en `rawOf()`; luego, en `correct()`:
   - modo brújula: calibración con hito o punto conocido (`S.cal.dAz/dEl`, guarda la fuente usada) o, si no hay, la declinación WMM;
   - modo vehículo: ancla del giroscopio (`S.anchor`), con un hito o con el rumbo GPS del vehículo en un tramo recto. Sin ancla no se puede fijar: el botón principal pasa a «Anclar». El ancla vence a los 5 min y se borra al salir de la app o si el giroscopio se corta; pasado el minuto avisa y ensancha el rumbo con 1°/min (supuesto, falta medirlo).
3. **Altura del observador**: cota del DEM en la posición (o cota manual) + altura de ojos + altura extra (torre). No se usa la altitud GPS salvo como último recurso.
4. **Rayo**: perfil cada 15 m con teselas Terrarium z12 (AWS, ~30 m); respaldo Open-Meteo (Copernicus 90 m); sin señal usa lo guardado hasta el primer hueco (`cover`). Curvatura y refracción con k = 0,13. Primer cruce = punto estimado. El cruce se busca desde los 60 m; si ahí la visual ya va bajo el terreno no hay punto (`sueloCerca`): se dice a cuántos metros está el suelo y cuál es el siguiente cruce.
5. **Zona**: 8 rayos con ±error de rumbo y de ángulo, agrandada con el error del GPS. Los bordes sin cruce se cortan en el horizonte de cada rumbo. `avisosDe()` junta los motivos para no confiar (GPS malo o viejo, ancla antigua, cruce a menos de 300 m, punto en mar o lago) y van en la hoja, el reporte («OJO:») y la bitácora. Los límites están en `LIM`.
6. **Horizonte**: si la mira pasa sobre el terreno, se entrega el horizonte visible (mayor ángulo del DEM) como punto de referencia (`hit.kind = 'horizonte'`), con la zona posible detrás hasta el último terreno.
7. **Referencias** del punto: dentro de la cobertura de `data/ref` las arma `refer.js` en el teléfono, sin consultar a nadie; fuera de ella, sector (Nominatim), localidades cercanas (Overpass), ruta con km oficial, costado y pista/calzada hacia qué localidad (Red Vial de Vialidad: primero celdas locales, luego consulta en línea, luego OpenStreetMap).

## Consumo

El teléfono se calienta con lo que queda encendido: la cámara (720p) se apaga con una hoja abierta, en segundo plano o en pausa (`camara()`); `ajustaSensores()` enciende solo los sensores que se usan; a los 2 min sin tocar ni mover entra en pausa (`miraPausa()`); la pantalla se escribe solo si cambió (`put`, `chip`). Nada puede reintentarse en cada lectura del GPS: `autoPrefetch` espera 5 min tras un fallo.

## Convenciones

- Puntos cardinales con **W** (WNW, SW, NNW…), también en GMS, para que la O no se confunda con cero por radio.
- Coordenadas: GMS primero, luego decimales, luego UTM (huso automático o forzado 18S/19S).
- Números con `nf()` (coma decimal, signo «−»); coordenadas decimales con punto.
- Todo texto que venga de servicios externos pasa por `esc()` o `textContent` antes de entrar al HTML.
- Textos en español claro y directo; nada de ventanas `alert/confirm`. Avisos con `toast()` y cajas `.warnbox`.
- No forzar pantalla completa: Chrome muestra un aviso imposible de ocultar (el usuario lo pidió quitar). Para pantalla completa, instalar como app.

## Publicar una versión

1. Subir la versión en los **tres** lugares, iguales: `VERSION` en `app.js`, `V` en `sw.js` (`visor-vX.Y.Z`) y `version.json`.
2. Commit y push a `main`. GitHub Pages publica en ~1 minuto.
3. La app se actualiza sola: en la pantalla de inicio se recarga; en uso muestra el aviso «Actualizar» (comprueba al abrir, al volver a la app y cada 10 min). `sessionStorage['visor.upd']` evita bucles si `version.json` y `VERSION` no coinciden.

## Pruebas

```bash
cd tests
npm install
npm test            # geo + e2e + offline + ocho + update
npm run e2e         # flujo completo con capturas en tests/shots/
```

- Usan Chrome instalado (`tests/_chrome.js`; se puede fijar `CHROME_PATH`). En Windows: `C:\Program Files\Google\Chrome\Application\chrome.exe`.
- `e2e.js`: terreno sintético (cerro gaussiano), orientación por eventos sintéticos, mocks de Nominatim, Overpass y Vialidad, red vial de prueba construida con `tools/build-vial.mjs` desde `fixtures/mock-vial.json`. Comprueba la intersección contra un cálculo independiente, el cruce de rumbos, la calibración (sesgo de brújula), el modo vehículo (ancla con hito, con el camino y de un toque), el horizonte, comparar y calibrar con un punto real, la inclinación por visuales recíprocas y el ángulo de clinómetro externo.
- `offline.js`: precarga automática y cálculo con terreno parcial. `ocho.js`: calibración del 8 y prueba de vuelta completa. `update.js`: autoactualización. `vial-real.js`: consulta las celdas viales reales del repo.
- Los resultados se imprimen por consola (no son aserciones): revisar las líneas `EXPECTED`, `CROSS`, `AFTER CAL`, `TILT`, `HORIZON` y `ERRORS []`.

## Red vial

- Fuente: servicio `Red_Vial` de Vialidad (MOP) en ArcGIS Online (Esri Chile), campos `ROL`, `NOMBRE_CAMINO`, `CALZADA` (D/I/Única), `KM_I`, `KM_F` y M por vértice (metros). Datos actualizados a noviembre de 2021.
- Calzada D lleva el tránsito en el sentido de km creciente; I, el contrario; en calzada única se usa la pista del lado del punto (tránsito por la derecha).
- Para agregar regiones: GitHub → Actions → «Descargar red vial» → Run workflow, con las regiones separadas por coma.

## Pendientes e ideas

- Validar en terreno la precisión con puntos conocidos (el casino de Valdivia fue la primera prueba) y ajustar los errores por defecto (±2° rumbo, ±0,5° ángulo).
- Integración con Coigue-1: tabla de avistamientos en Supabase, cruce automático de rumbos entre brigadas, validación desde la central.
- Capa oficial de hitos kilométricos si existe una más reciente que la Red Vial 2021.
