# Visor de avistamiento

App web (PWA) para Android que estima dónde está una columna de humo. Apuntas con la cámara a la base del humo, y el visor proyecta tu línea de vista sobre un modelo de elevación del terreno, con la curvatura terrestre y la refracción incluidas.

## Qué hace

- Lee la cámara trasera, la orientación (brújula e inclinación) y el GPS del teléfono.
- Corrige el rumbo magnético a norte verdadero con la declinación del modelo WMM2025 (grilla de Chile continental incluida). También se puede calibrar con un hito visible.
- Traza el rayo sobre el terreno (teselas Terrarium de AWS, ~30 m, con Open-Meteo/Copernicus 90 m como respaldo) y busca el primer cruce.
- Entrega las coordenadas WGS84 (decimal y GMS), las UTM (huso automático o forzado 18S/19S), la distancia con su margen, la cota y el desnivel.
- Dibuja una zona de incertidumbre según el error de rumbo y de ángulo que configures.
- Busca el sector (Nominatim) y las localidades más cercanas (Overpass) para el reporte por radio: "A 3,2 km al NE de …".
- Referencia vial con el kilometraje oficial de la Red Vial de Vialidad (MOP): rol, km, costado y calzada por sentido. La red de Los Lagos y Los Ríos va descargada en `data/vial` (celdas de 0,1°), así que esa consulta es instantánea y funciona sin señal; fuera de esas regiones se consulta en línea, y si no responde se usan los caminos y los hitos de OpenStreetMap. Para agregar regiones: pestaña Actions → «Descargar red vial» → Run workflow.
- Calibra con volcanes y cerros cercanos (OpenStreetMap) o con un punto propio marcado en el mapa.
- Guarda una bitácora en el teléfono y cruza dos rumbos tomados desde lugares distintos. Exporta a KML y CSV.
- Funciona sin señal una vez instalada, si antes descargaste el terreno de la zona (Ajustes → Sin señal).

## Uso

1. Abre el enlace en Chrome para Android y toca **Iniciar visor**. Acepta los permisos de cámara y ubicación.
2. (Recomendado) **Calibrar**: elige un volcán o cerro visible, pon la mira en su cumbre y toca **Calibrar**.
3. Pon la mira en la **base** de la columna, no en la punta del humo, y toca **Fijar**.
4. Revisa el punto, el perfil y la zona. Toca **Copiar reporte** o **Compartir**, y **Guardar** para la bitácora.
5. Para instalarla, usa el menú de Chrome → *Agregar a la pantalla principal*.

## Limitaciones

- La brújula del teléfono puede errar varios grados cerca de vehículos, radios o estructuras metálicas. Calibra en cada sesión.
- En terreno plano, o mirando casi horizontal, un error chico de ángulo mueve mucho la distancia. Ahí conviene el cruce de dos rumbos.
- El modelo de terreno no incluye la altura de los árboles.
- Es una herramienta de apoyo: el punto estimado se valida antes de despachar recursos.

## Fuentes y atribuciones

- Elevación: Terrain Tiles en AWS (Mapzen/Tilezen; SRTM, GMTED, ETOPO1 y otros) y Open-Meteo Elevation API (Copernicus DEM GLO-90).
- Mapas: © OpenStreetMap contributors, © OpenTopoMap (CC-BY-SA), imágenes Esri World Imagery.
- Geocodificación: Nominatim y Overpass API (datos © OpenStreetMap, ODbL).
- Red vial y kilometraje: Dirección de Vialidad, MOP (servicio Red_Vial publicado en ArcGIS Online por Esri Chile, actualización a noviembre de 2021).
- Referencias sin señal (Los Lagos y Los Ríos, `data/ref`): © OpenStreetMap contributors (ODbL), INE, Dirección de Vialidad MOP y las demás fuentes citadas en `data/ref/index.json`.
- Declinación magnética: World Magnetic Model 2025 (NOAA/BGS).
- Mapa interactivo: Leaflet 1.9.4.
