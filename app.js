/* Visor de avistamiento: interfaz, sensores, terreno, mapa y bitácora. */
{
'use strict';
const VERSION = '1.15.2';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseNum = s => parseFloat(String(s ?? '').trim().replace('−', '-').replace(',', '.'));
const nf = (v, d = 1) => (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = (v, d = 1) => (v > 0 ? '+' : '') + nf(v, d);
const km = m => m >= 1000 ? nf(m / 1000, 1) + ' km' : Math.round(m) + ' m';
const ll = (lat, lon) => lat.toFixed(5) + ', ' + lon.toFixed(5);
const fmtT = t => new Date(t).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const signed = a => ((a % 360) + 540) % 360 - 180;
const PLACE = { city: 'ciudad', town: 'pueblo', village: 'localidad', hamlet: 'caserío', locality: 'paraje', isolated_dwelling: 'vivienda aislada' };

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
};
const DEF = { eye: 1.6, extra: 0, range: 30, sigAz: 2, sigEl: 0.5, k: 0.13, zone: 'auto', manH: false, hMan: '', fixed: false, fLat: '', fLon: '', calEl: true, base: 'topo', src: 'auto', rumbo: 'brujula', autoDl: true };
/* Límites: metros, segundos o grados según el nombre. Fuera de ellos el dato se rechaza o se avisa. */
const LIM = { gpsAcc: 40, gpsEdad: 60, cerca: 300, errDem: 5, agua: 0.3, anclaAviso: 60, anclaMax: 300, giroDeriva: 1, sesgo: 30, incl: 3, tilt: 2, hito: 1, curvaMax: 7200, curvaDist: 500, curvaAmp: 20 };
const S = {
  set: Object.assign({}, DEF, store.get('visor.set', {})), cal: store.get('visor.cal', null), curva: store.get('visor.curva', null), log: store.get('visor.log', []), tilt: store.get('visor.tilt', null),
  pos: null, buf: { q: [], e: [], g: [] }, lastT: { q: 0, e: 0, g: 0 }, anchor: null, track: [], src: '', evOn: false, qOn: false, mode: 'fix', target: null, ground: null, groundAt: null,
  last: null, demSrc: '—', camErr: null, gpsErr: null, started: false
};
/* Al quitar la corrección de inclinación, un hito calibrado con ella puesta conserva su ángulo total. */
function clearTilt() {
  const t = S.tilt; S.tilt = null; store.set('visor.tilt', null);
  if (!t) return;
  if (S.cal && S.cal.dEl && S.cal.t > t.t) { S.cal.dEl -= t.b; store.set('visor.cal', S.cal); }
  if (S.anchor && S.anchor.dEl && S.anchor.t > t.t) S.anchor.dEl -= t.b;
}
if (S.tilt && S.tilt.m !== 'reciproca') { clearTilt(); S.avisoInicio = 'Se borró la corrección de inclinación hecha sobre una mesa: podía sumar error. Repítela con dos marcas en Ajustes.'; }
if (S.cal && (Math.abs(signed(S.cal.dAz - S.cal.dec)) > LIM.sesgo || Math.abs(S.cal.dEl || 0) > LIM.incl)) { S.cal = null; store.set('visor.cal', null); S.avisoInicio = 'Se borró una calibración guardada que estaba fuera de rango. Calibra de nuevo con un hito.'; }
const num = k => { const v = parseNum(S.set[k]); return isFinite(v) ? v : DEF[k]; };
const saveSet = () => store.set('visor.set', S.set);
const saveLog = () => store.set('visor.log', S.log);
const espera = ms => new Promise(r => setTimeout(r, ms));
/* Con mala señal la red no falla: se queda colgada. Todo pedido tiene un límite. */
const ft = (u, ms, o) => fetch(u, Object.assign({ signal: AbortSignal.timeout(ms) }, o));
const getJson = (u, ms = 30000, o) => ft(u, ms, o).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });

let toastT;
function toast(msg, ms = 2800) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }

/* ---------- Hojas con botón atrás de Android ---------- */
let openId = null;
function ochoAnima() { try { const a = $('#ochoArt'); openId === 'sh-ocho' && !matchMedia('(prefers-reduced-motion: reduce)').matches ? a.unpauseAnimations() : a.pauseAnimations(); } catch (e) { } }
function openSheet(id) {
  if (openId === id) return;
  if (openId) $('#' + openId).classList.remove('open'); else history.pushState({ sheet: id }, '');
  openId = id; $('#' + id).classList.add('open');
  ochoAnima(); camara();
}
function closeSheet(fromPop) {
  if (!openId) return;
  $('#' + openId).classList.remove('open'); openId = null;
  ochoAnima(); camara();
  if (!fromPop) history.back();
}
addEventListener('popstate', () => { if (openId) closeSheet(true); });
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => closeSheet()));

/* ---------- Terreno ---------- */
const DEM = {
  z: 12, tiles: new Map(), ready: new Map(),
  url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  load(x, y) {
    const key = x + '/' + y;
    if (!this.tiles.has(key)) this.tiles.set(key, this.fetchTile(this.z, x, y).then(f => { this.ready.set(key, f); if (!f) this.tiles.delete(key); return f; }));
    return this.tiles.get(key);
  },
  async fetchTile(z, x, y) {
    try {
      const r = await ft(this.url(z, x, y), 15000, { mode: 'cors' });
      if (!r.ok) throw new Error(r.status);
      const bmp = await createImageBitmap(await r.blob());
      const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, 256, 256).data, f = new Float32Array(65536);
      for (let i = 0; i < 65536; i++) f[i] = Math.max(0, Geo.terrarium(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]));
      return f;
    } catch (e) { return null; }
  },
  keysFor(points) {
    const keys = new Set();
    for (const [lat, lon] of points) {
      const [tx, ty] = Geo.tileXY(lat, lon, this.z), gx = tx * 256, gy = ty * 256;
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) keys.add(Math.floor((gx + dx) / 256) + '/' + Math.floor((gy + dy) / 256));
    }
    return [...keys];
  },
  async ensure(points) { await Promise.all(this.keysFor(points).map(k => { const [x, y] = k.split('/').map(Number); return this.load(x, y); })); },
  pix(gx, gy) {
    const tx = Math.floor(gx / 256), ty = Math.floor(gy / 256), f = this.ready.get(tx + '/' + ty);
    return f ? f[(gy - ty * 256) * 256 + (gx - tx * 256)] : NaN;
  },
  at(lat, lon) {
    const [tx, ty] = Geo.tileXY(lat, lon, this.z), gx = tx * 256 - 0.5, gy = ty * 256 - 0.5;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    const a = this.pix(x0, y0), b = this.pix(x0 + 1, y0), c = this.pix(x0, y0 + 1), d = this.pix(x0 + 1, y0 + 1);
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
  },
  async heights(points) { await this.ensure(points); return points.map(([la, lo]) => this.at(la, lo)); }
};
const OM = {
  async heights(points) {
    const out = [];
    for (let i = 0; i < points.length; i += 100) {
      const c = points.slice(i, i + 100);
      const u = 'https://api.open-meteo.com/v1/elevation?latitude=' + c.map(p => p[0].toFixed(5)).join(',') + '&longitude=' + c.map(p => p[1].toFixed(5)).join(',');
      const r = await ft(u, 8000);
      if (!r.ok) throw new Error('Servicio de elevación no disponible (' + r.status + ')');
      const j = await r.json();
      out.push(...j.elevation.map(h => h == null ? NaN : Math.max(0, h)));
    }
    return out;
  }
};
/* Guarda teselas en el teléfono (service worker) sin decodificarlas, para usarlas sin señal. */
DEM.warm = function (x, y) { return ft(this.url(this.z, x, y), 30000, { mode: 'cors' }).then(r => r.ok).catch(() => false); };
function demTilesAround(lat, lon, r) {
  const n1 = Geo.destination(lat, lon, 0, r), s1 = Geo.destination(lat, lon, 180, r), e1 = Geo.destination(lat, lon, 90, r), w1 = Geo.destination(lat, lon, 270, r);
  const [x0, y0] = Geo.tileXY(n1[0], w1[1], DEM.z), [x1, y1] = Geo.tileXY(s1[0], e1[1], DEM.z), list = [];
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) for (let y = Math.floor(y0); y <= Math.floor(y1); y++) list.push([x, y]);
  return list;
}
async function warmAll(list, onStep) {
  let done = 0, fail = 0; const faltan = [], total = list.length, q = list.slice();
  const worker = async () => { while (q.length) { const [x, y] = q.shift(); if (!(await DEM.warm(x, y))) { fail++; faltan.push([x, y]); } done++; if (onStep) onStep(done, total); } };
  await Promise.all([1, 2, 3, 4].map(worker));
  return { total, fail, faltan };
}
/* Precarga automática: con señal, guarda el terreno y la red vial alrededor (radio = alcance) cada vez que te mueves 5 km. */
let preAt = null, preBusy = false, preNo = 0, preFalta = null;
async function autoPrefetch() {
  if (!S.set.autoDl || preBusy || S.pausa || navigator.onLine === false || Date.now() < preNo) return;
  const o = observer(); if (!o) return;
  if (preAt && Geo.distance(o.lat, o.lon, preAt.lat, preAt.lon) < 5000) return;
  preBusy = true;
  try {
    const r = Math.min(40, Math.max(10, num('range'))) * 1000;
    const sigue = preFalta && Geo.distance(o.lat, o.lon, preFalta.lat, preFalta.lon) < 5000;
    const { fail, faltan } = await warmAll(sigue ? preFalta.list : demTilesAround(o.lat, o.lon, r));
    await refLoad().catch(() => { });
    /* Lo que falló se reintenta solo, y recién en 5 minutos: insistir en cada lectura del GPS calienta el teléfono. */
    preFalta = fail ? { lat: o.lat, lon: o.lon, list: faltan } : null;
    if (fail) preNo = Date.now() + 300000;
    else { preAt = { lat: o.lat, lon: o.lon, t: Date.now(), r }; S.preAt = preAt; }
  } finally { preBusy = false; }
}
addEventListener('online', () => { preNo = Math.min(preNo, Date.now() + 15000); });
async function elevAt(lat, lon) {
  const [h] = await DEM.heights([[lat, lon]]);
  if (isFinite(h)) return { h, src: 'DEM' };
  try { const [h2] = await OM.heights([[lat, lon]]); if (isFinite(h2)) return { h: h2, src: 'DEM 90 m' }; } catch (e) { /* sin red */ }
  return { h: NaN, src: '—' };
}
async function castRay(o, h0, az, el, maxD, k) {
  let pts = Geo.profilePoints(o.lat, o.lon, az, maxD, 15);
  let H = await DEM.heights(pts.map(p => p.p)), src = 'Terrarium ~30 m';
  let cover = maxD;
  if (H.filter(h => !isFinite(h)).length > H.length * 0.02) {
    const pts2 = Geo.profilePoints(o.lat, o.lon, az, maxD, 90);
    try { H = await OM.heights(pts2.map(p => p.p)); pts = pts2; src = 'Copernicus 90 m (Open-Meteo)'; }
    catch (e) {
      /* Sin señal: se usa el terreno guardado hasta donde alcance (sin huecos) y se avisa. */
      const gap = H.findIndex((h, i) => !isFinite(h) && pts[i].d > 0);
      if (gap <= 1) throw new Error('Sin señal y sin terreno guardado en esa dirección. Con señal, la app lo guarda sola; también puedes descargarlo en Ajustes → Sin señal.');
      pts = pts.slice(0, gap); H = H.slice(0, gap); cover = pts[pts.length - 1].d; src = 'Terrarium ~30 m (guardado, hasta ' + km(cover) + ')';
    }
  }
  S.demSrc = src;
  return { pts, H, src, cover, hit: Geo.intersectProfile(pts, H, h0, el, k, 60) };
}

/* ---------- Sensores ---------- */
/* Dos fuentes: q = AbsoluteOrientationSensor (cuaternión), e = evento deviceorientationabsolute. */
function pushVec(v, k) {
  const t = performance.now(), b = S.buf[k];
  if (k === 'g' && S.lastT.g && t - S.lastT.g > 3000 && (S.gq || !S.lastM || S.cutM > S.lastT.g)) dropAnchor();
  b.push({ t, v }); S.lastT[k] = t;
  while (b.length && t - b[0].t > 2500) b.shift();
}
/* El giroscopio es relativo: si se corta, su cero puede cambiar y el ancla deja de valer. */
function dropAnchor() {
  if (!S.anchor) return;
  S.anchor = null;
  if (vehicle()) toast('Ancla borrada: el giroscopio se interrumpió. Vuelve a anclar antes de medir.', 4200);
}
const anchorOk = () => S.anchor && Date.now() - S.anchor.t < LIM.anclaMax * 1000;
const fresh = k => {
  const n = performance.now(), d = n - S.lastT[k];
  return d < 900 || (S.lastT[k] > 0 && k !== 'q' && !(k === 'g' && S.gq) && d < 60000 && S.lastM > 0 && n - S.lastM < 500);
};
/* Lectura del disparo: crece hacia atrás desde antes del toque mientras la mira estuvo quieta. */
function shot(ms) {
  const k = activeSrc(), n = performance.now();
  if (!fresh(k)) return null;
  return Geo.ventana(S.buf[k], S.tap && n - S.tap < 1500 ? S.tap : n) || meanVec(ms);
}
/* Ángulos del eje de la cámara, con el error del sensor de inclinación descontado (calibración tipo clinómetro). */
function rawOf(m) { const r = Geo.vecToAngles(m.v); if (S.curva && !vehicle()) r.az = Desvio.quita(S.curva, r.az); if (S.tilt && isFinite(S.tilt.b)) r.el -= S.tilt.b; return r; }
const vehicle = () => S.set.rumbo === 'vehiculo';
function activeSrc() {
  if (vehicle()) return 'g';
  if (S.set.src === 'sensor') return 'q';
  if (S.set.src === 'evento') return 'e';
  return fresh('q') ? 'q' : 'e';
}
const SRC_NAME = { q: 'sensor de orientación', e: 'eventos del navegador', g: 'giroscopio (modo vehículo)' };
function meanVec(ms, k) {
  k = k || activeSrc();
  const now = performance.now();
  if (!fresh(k)) return null;
  let xs = S.buf[k].filter(s => now - s.t <= ms);
  if (!xs.length) xs = S.buf[k].slice(-1);
  if (!xs.length) return null;
  let x = 0, y = 0, z = 0;
  for (const s of xs) { x += s.v[0]; y += s.v[1]; z += s.v[2]; }
  const n = Math.hypot(x, y, z) || 1, m = [x / n, y / n, z / n];
  let sp = 0;
  for (const s of xs) sp += Math.acos(Math.min(1, s.v[0] * m[0] + s.v[1] * m[1] + s.v[2] * m[2]));
  return { v: m, spread: sp / xs.length * Geo.R2D, n: xs.length };
}
/* Solo se escucha lo que se usa: cada sensor encendido calienta el teléfono.
   El absoluto llega por sensor o por evento (es el mismo dato); el giroscopio, solo para vehículo, sol y prueba de brújula. */
const SENS = { q: null, g: null, qOn: false, gOn: false, e: false, r: false, m: false, t0: 0 };
const EV_ABS = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
const onAbs = e => {
  if (EV_ABS === 'deviceorientation' && !e.absolute && e.webkitCompassHeading == null) { S.relative = true; return; }
  if (e.alpha == null && e.webkitCompassHeading == null) return;
  pushVec(Geo.camFromEuler(e.webkitCompassHeading != null ? 360 - e.webkitCompassHeading : e.alpha, e.beta, e.gamma), 'e');
};
const onRel = e => { if (!e.absolute && e.alpha != null && !S.gq) pushVec(Geo.camFromEuler(e.alpha, e.beta, e.gamma), 'g'); };
/* Chrome no manda eventos de orientación mientras el giro sea menor a 0,1° (teléfono apoyado): si el acelerómetro sigue llegando, la última lectura vale. */
const onMot = e => { const g = e.accelerationIncludingGravity; if (!g || g.x == null) return; const t = performance.now(); if (S.lastM && t - S.lastM > 3000) S.cutM = t; S.lastM = t; };
function oye(k, quiere, ev, fn) { if (SENS[k] === quiere) return; SENS[k] = quiere; (quiere ? addEventListener : removeEventListener)(ev, fn); }
function sensor(k, quiere) {
  const s = SENS[k], f = k + 'On';
  if (!s || SENS[f] === quiere) return;
  SENS[f] = quiere;
  try { quiere ? s.start() : s.stop(); } catch (e) { }
  if (!quiere) { S.lastT[k] = 0; S.buf[k] = []; }
}
function ajustaSensores() {
  if (!S.started) return;
  const ancla = vehicle() && anchorOk(), act = !S.pausa || ancla, abs = act && !S.pausa && !vehicle();
  const gir = act && (vehicle() || !!(S.target && S.target.astro) || openId === 'sh-ocho' || openId === 'sh-set');
  sensor('q', abs && S.set.src !== 'evento');
  sensor('g', gir);
  const e = abs && (S.set.src === 'evento' || !(S.qOn && fresh('q'))), r = gir && !S.gq;
  if (SENS.r && !r) { if (!S.gq) { S.lastT.g = 0; S.buf.g = []; } }
  oye('e', e, EV_ABS, onAbs); oye('r', r, 'deviceorientation', onRel); oye('m', e || r, 'devicemotion', onMot);
}
function startOrientation() {
  S.evOn = EV_ABS;
  if ('RelativeOrientationSensor' in window) {
    try {
      const r = SENS.g = new RelativeOrientationSensor({ frequency: 30, referenceFrame: 'device' });
      r.addEventListener('reading', () => { if (!S.gq) { S.gq = true; S.buf.g = []; dropAnchor(); } pushVec(Geo.camFromQuat(r.quaternion), 'g'); });
      r.addEventListener('error', () => { SENS.g = null; });
    } catch (e) { /* sin sensor relativo */ }
  }
  if ('AbsoluteOrientationSensor' in window) {
    try {
      const s = SENS.q = new AbsoluteOrientationSensor({ frequency: 30, referenceFrame: 'device' });
      s.addEventListener('reading', () => { S.qOn = true; pushVec(Geo.camFromQuat(s.quaternion), 'q'); });
      s.addEventListener('error', ev => { S.qErr = (ev.error && ev.error.name) || 'error'; SENS.q = null; });
    } catch (e) { S.qErr = e.name || 'no disponible'; }
  } else S.qErr = 'no disponible';
  ajustaSensores();
}
/* La cámara es lo que más calienta: 720p y solo mientras se ve la mira. */
let camT = 0, camPide = false;
function camara() {
  clearTimeout(camT);
  const quiere = S.started && !S.pausa && !document.hidden && !openId;
  if (quiere) startCamera(); else camT = setTimeout(stopCamera, openId && !document.hidden && !S.pausa ? 2500 : 0);
}
function stopCamera() { if (!S.cam) return; S.cam.getTracks().forEach(t => t.stop()); S.cam = null; $('#cam').srcObject = null; }
async function startCamera() {
  if (S.cam || camPide) return;
  camPide = true;
  try {
    const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } }, audio: false });
    camPide = false;
    S.cam = st; S.camErr = null;
    const v = $('#cam'); v.srcObject = st; v.classList.remove('hidden'); $('#nocam').classList.add('hidden'); await v.play().catch(() => { });
    if (S.pausa || document.hidden || openId) camara();
    const tr = st.getVideoTracks()[0], cap = tr.getCapabilities ? tr.getCapabilities() : {};
    if (cap.zoom && cap.zoom.max > cap.zoom.min) {
      const z = $('#zoom'), pone = () => tr.applyConstraints({ advanced: [{ zoom: +z.value }] }).catch(() => { });
      z.min = cap.zoom.min; z.max = Math.min(cap.zoom.max, 10); z.step = cap.zoom.step || 0.1;
      if (S.zoom) { z.value = S.zoom; pone(); } else z.value = tr.getSettings().zoom || cap.zoom.min;
      $('#zoomwrap').classList.remove('hidden');
      z.oninput = () => { S.zoom = z.value; pone(); };
    }
  } catch (e) {
    camPide = false;
    if (S.camErr === null) { S.camErr = e.name || 'error'; camT = setTimeout(camara, 1500); return; }
    S.camErr = e.name || 'error';
    $('#cam').classList.add('hidden'); $('#nocam').classList.remove('hidden');
  }
}
function startGPS() {
  if (!navigator.geolocation) { S.gpsErr = 'Sin GPS en este navegador'; return; }
  const onPos = p => {
    const c = p.coords;
    S.pos = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, t: Date.now() }; S.gpsErr = null;
    S.track.push({ t: Date.now(), lat: c.latitude, lon: c.longitude, hd: c.heading, sp: c.speed });
    while (S.track.length && Date.now() - S.track[0].t > 8000) S.track.shift();
    updGround();
    autoPrefetch();
  };
  const onErr = e => { S.gpsErr = e.code === 1 ? 'Permiso de ubicación denegado' : 'Sin señal GPS'; };
  S.gps = quiere => {
    if (quiere && S.gpsW == null) S.gpsW = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
    if (!quiere && S.gpsW != null) { navigator.geolocation.clearWatch(S.gpsW); S.gpsW = null; }
  };
  S.gps(true);
  /* Si el teléfono está quieto y no llegan lecturas, se pide una para que la antigüedad sea real. */
  setInterval(() => { if (!document.hidden && !S.pausa && S.pos && gpsAge(S.pos) > 20) navigator.geolocation.getCurrentPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }); }, 20000);
}
/* Pausa: 2 minutos sin tocar ni mover el teléfono (5 si hay ancla de vehículo). */
let ultUso = Date.now(), refUso = null;
for (const ev of ['pointerdown', 'scroll', 'keydown']) addEventListener(ev, () => { ultUso = Date.now(); }, { capture: true, passive: true });
function usoPorGiro(r) { if (!refUso || Math.abs(signed(r.az - refUso.az)) > 8 || Math.abs(r.el - refUso.el) > 8) { refUso = { az: r.az, el: r.el }; ultUso = Date.now(); } }
function miraPausa() {
  if (!S.started || S.pausa || document.hidden || S.astro || OCHO.on || OCHO.test) return;
  if (Date.now() - ultUso > (vehicle() && anchorOk() ? 300000 : 120000)) pausar(true);
}
function pausar(si) {
  if (S.pausa === si) return;
  S.pausa = si; ultUso = Date.now();
  $('#pausa').classList.toggle('hidden', !si);
  if (S.gps) S.gps(!si);
  if (si) { if (S.wl) { S.wl.release().catch(() => { }); S.wl = null; } } else wake();
  if (si && !(vehicle() && anchorOk())) S.anchor = null;
  ajustaSensores(); camara();
}
const gpsAge = o => o && !o.fixed && o.t ? (Date.now() - o.t) / 1000 : 0;
function observer() {
  if (S.set.fixed) {
    const la = parseNum(S.set.fLat), lo = parseNum(S.set.fLon);
    if (isFinite(la) && isFinite(lo)) return { lat: la, lon: lo, acc: 0, fixed: true };
  }
  return S.pos ? Object.assign({}, S.pos) : null;
}
async function groundAt(o) {
  if (S.set.manH && isFinite(parseNum(S.set.hMan))) return { h: parseNum(S.set.hMan), src: 'manual' };
  const r = await elevAt(o.lat, o.lon);
  if (isFinite(r.h)) return r;
  if (o.alt != null) return { h: o.alt, src: 'GPS' };
  return r;
}
let groundBusy = false;
async function updGround(force) {
  const o = observer(); if (!o || groundBusy) return;
  if (!force && S.groundAt && Geo.distance(o.lat, o.lon, S.groundAt.lat, S.groundAt.lon) < 25 && S.ground && S.ground.src !== 'manual' && !S.set.manH) return;
  groundBusy = true;
  try { S.ground = await groundAt(o); S.groundAt = { lat: o.lat, lon: o.lon }; } finally { groundBusy = false; }
}
async function wake() { try { if (navigator.wakeLock) S.wl = await navigator.wakeLock.request('screen'); } catch (e) { } }
document.addEventListener('visibilitychange', () => {
  camara();
  if (document.visibilityState !== 'visible') { S.anclaPerdida = S.anclaPerdida || !!S.anchor; S.anchor = null; return; }
  ultUso = Date.now();
  if (S.started && !S.pausa) wake();
  if (S.anclaPerdida) { S.anclaPerdida = false; if (vehicle()) toast('Ancla borrada al salir de la app. Vuelve a anclar antes de medir.', 4200); }
});

const declHere = o => { o = o || observer(); return Geo.declination(window.DECL, o ? o.lat : -41.47, o ? o.lon : -72.94, Geo.decimalYear(new Date())); };
/* La curva vale poco tiempo y cerca de donde se midió: Android puede recalibrar el magnetómetro y el entorno cambia. */
const curvaOk = () => {
  const c = S.curva, o = observer();
  return Date.now() - c.t < LIM.curvaMax * 1000 && !(o && c.lat != null && Geo.distance(o.lat, o.lon, c.lat, c.lon) > LIM.curvaDist);
};
/* Al poner o quitar la curva, la calibración con hito se traduce para que siga dando justo en ese hito. */
function setCurva(n) {
  if (!S.curva && !n) return;
  if (S.cal) {
    if (S.cal.az == null) S.cal = null;
    else {
      let m = Geo.norm360(S.cal.az - S.cal.dAz);
      if (S.curva) m = Desvio.pone(S.curva, m);
      if (n) m = Desvio.quita(n, m);
      S.cal.dAz = signed(S.cal.az - m);
    }
    store.set('visor.cal', S.cal);
  }
  S.curva = n; store.set('visor.curva', n); updStatus();
}
const calOk = () => !vehicle() && S.cal && (!S.cal.src || S.cal.src === activeSrc());
const dur = s => s < 90 ? Math.round(s) + ' s' : Math.round(s / 60) + ' min';
const ago = t => dur((Date.now() - t) / 1000);
function correct(raw, o) {
  if (vehicle()) return anchorOk() ? { az: Geo.norm360(raw.az + S.anchor.dAz), el: raw.el + (S.anchor.dEl || 0), how: 'anchor' } : null;
  if (calOk()) return { az: Geo.norm360(raw.az + S.cal.dAz), el: raw.el + (S.cal.dEl || 0), how: 'cal' };
  const dec = declHere(o);
  return { az: Geo.norm360(raw.az + dec), el: raw.el, how: 'decl', dec };
}
const zoneFor = lon => S.set.zone === 'auto' ? undefined : +S.set.zone;
const utmStr = (lat, lon) => { const u = Geo.toUTM(lat, lon, zoneFor(lon)); return u.zone + u.hemi + ' ' + Math.round(u.e) + ' E ' + Math.round(u.n) + ' N'; };

/* ---------- HUD ---------- */
/* Solo se escribe en pantalla lo que cambió. */
const put = (q, t) => { const el = $(q); if (el.textContent !== t) el.textContent = t; };
function chip(el, cls, text) { const c = 'chip ' + cls; if (el.className !== c) el.className = c; if (el.textContent !== text || !el.firstElementChild) el.innerHTML = '<i></i>' + esc(text); }
let nTick = 0;
function tick() {
  if (document.hidden || S.pausa) return;
  ajustaSensores();
  if (openId && openId !== 'sh-set' && ++nTick % 8) return;
  const m = meanVec(350), o = observer();
  if (m) {
    const raw = rawOf(m), c = correct(raw, o) || { az: NaN, el: raw.el };
    usoPorGiro(raw);
    put('#az', isFinite(c.az) ? nf(c.az, 1) + '°' : '—');
    put('#card', isFinite(c.az) ? Geo.cardinal(c.az) : (vehicle() ? 'ancla' : ''));
    put('#el', sg(c.el, 1) + '°');
    const sp = m.spread;
    chip($('#stab'), sp < 0.35 ? 'ok' : sp < 1 ? 'mid' : 'bad', (sp < 0.35 ? 'Estable ' : sp < 1 ? 'Casi ' : 'Moviendo ') + '±' + nf(sp, 1) + '°');
    if (S.mode === 'cal' && S.target && o && !S.astro) {
      const mt = metaDe(o), tAz = mt.az, dA = signed(tAz - c.az);
      let s = !isFinite(c.az) ? (S.target.astro ? 'Centra la mira' : 'Mira la cumbre') : Math.abs(dA) < 0.4 ? 'Rumbo ✓' : (dA > 0 ? 'Gira → ' : '← Gira ') + nf(Math.abs(dA), 1) + '°';
      if (mt.el != null && (S.target.astro || S.set.calEl)) { const dE = mt.el - c.el; s += Math.abs(dE) < 0.3 ? ' · Altura ✓' : (dE > 0 ? ' · Sube ' : ' · Baja ') + nf(Math.abs(dE), 1) + '°'; }
      put('#gDelta', s);
    }
  } else {
    put('#az', '—'); put('#el', '—'); put('#card', '');
    chip($('#stab'), 'bad', S.relative ? 'Sin brújula' : 'Sin sensor');
  }
  const vUn = vehicle() && !anchorOk() && S.mode !== 'cal';
  if (vUn) {
    put('#bFix', 'Anclar'); $('#bFix').classList.add('cal'); $('#bFix').disabled = !m;
    const c = vehicleCourse();
    $('#guide').classList.remove('hidden');
    put('#gName', S.anchor ? 'El ancla venció: ancla de nuevo' : 'Primero ancla el rumbo');
    $('#gDelta').textContent = c.err ? 'Vehículo detenido' : 'Camino ' + nf(c.az, 0) + '° ' + Geo.cardinal(c.az) + ' · ' + Math.round(c.speed * 3.6) + ' km/h ✓';
    $('#gInfo').textContent = c.err ? 'Avanza recto a más de 15 km/h y apunta al centro del camino, o toca Anclar para usar un hito.' : 'Apunta la mira al centro del camino, lejos, y toca Anclar.';
    S.vUnShown = true;
  } else {
    if (S.vUnShown) { S.vUnShown = false; if (S.mode !== 'cal') { $('#guide').classList.add('hidden'); $('#bFix').textContent = 'Fijar'; $('#bFix').classList.remove('cal'); } }
    $('#bFix').disabled = !(m && o);
  }
  if (S.astro && o) pasoAstro(o);
  if (openId === 'sh-set') liveDiag(o);
}
function liveDiag(o) {
  const row = k => {
    const m = meanVec(400, k);
    if (!m) return SRC_NAME[k] + ': sin datos' + (k === 'q' && S.qErr ? ' (' + S.qErr + ')' : '');
    const r = rawOf(m), az = Geo.norm360(r.az + declHere(o));
    return SRC_NAME[k] + ': ' + nf(az, 1) + '° ' + Geo.cardinal(az) + ' · ' + sg(r.el, 1) + '°' + (k === activeSrc() ? '  ← en uso' : '');
  };
  const g = meanVec(400, 'g');
  $('#liveSrc').textContent = row('q') + '\n' + row('e') + '\n' + 'giroscopio: ' + (g ? (S.anchor ? nf(Geo.norm360(Geo.vecToAngles(g.v).az + S.anchor.dAz), 1) + '° (anclado hace ' + ago(S.anchor.t) + ')' : 'listo, sin anclar') : 'sin datos');
}
function updStatus() {
  const o = observer();
  if (S.curva && !curvaOk()) { setCurva(null); toast('La corrección de la brújula venció. Repite la vuelta de ida y regreso.', 4200); }
  const cor = S.curva ? ' · corregida' : '';
  chip($('#sMode'), vehicle() ? 'ok' : '', vehicle() ? 'Modo vehículo' : 'Modo brújula');
  if (S.set.fixed && o && o.fixed) chip($('#sGps'), 'ok', 'Posición fija');
  else if (S.pos) { const v = gpsAge(S.pos); chip($('#sGps'), v > LIM.gpsEdad || S.pos.acc > LIM.gpsAcc ? 'bad' : S.pos.acc <= 15 ? 'ok' : 'mid', 'GPS ±' + km(S.pos.acc) + (v > LIM.gpsEdad ? ' · hace ' + dur(v) : '')); }
  else chip($('#sGps'), S.gpsErr ? 'bad' : '', S.gpsErr || 'GPS…');
  if (S.ground && isFinite(S.ground.h)) chip($('#sAlt'), S.ground.src === 'GPS' ? 'mid' : 'ok', 'Cota ' + Math.round(S.ground.h) + ' m');
  else chip($('#sAlt'), '', 'Cota…');
  if (vehicle()) {
    const age = S.anchor ? (Date.now() - S.anchor.t) / 1000 : Infinity;
    chip($('#sCal'), age < LIM.anclaAviso ? 'ok' : age < LIM.anclaMax ? 'mid' : 'bad', !S.anchor ? 'Vehículo · sin anclar' : anchorOk() ? 'Vehículo · anclado hace ' + ago(S.anchor.t) : 'Vehículo · ancla vencida');
  }
  else if (S.cal && !calOk()) chip($('#sCal'), 'mid', 'Calibración de otra fuente');
  else if (S.cal) {
    const age = (Date.now() - S.cal.t) / 3.6e6;
    chip($('#sCal'), age < 8 ? 'ok' : 'mid', (age < 8 ? 'Calibrado' : 'Calibración antigua') + cor);
  } else chip($('#sCal'), 'mid', S.curva ? 'Sin hito' + cor : 'Sin calibrar · decl. ' + nf(declHere(o), 1) + '°');
}

/* ---------- Fijar y calcular ---------- */
async function fix(manual) {
  if (!manual && vehicle() && !anchorOk() && S.mode !== 'cal') {
    const c = vehicleCourse();
    if (!c.err) return anchorCourse();
    toast('Detenido: elige un hito visible para anclar, o avanza recto y apunta al camino.', 3600);
    return openCal();
  }
  const o = observer();
  if (!o) return toast('Esperando posición GPS…');
  if (S.mode === 'cal' && !manual) return calibrate(o);
  let c, spread = null;
  if (manual) c = manual.keep ? Object.assign({ az: Geo.norm360(manual.az), el: manual.el }, manual.keep) : { az: Geo.norm360(manual.az), el: manual.el, how: 'manual' };
  else {
    const m = shot(1000);
    if (!m) return toast('Sin datos de orientación');
    c = correct(rawOf(m), o); spread = m.spread;
    if (!c) return toast('Primero ancla el rumbo (botón Anclar)');
    if (navigator.vibrate) navigator.vibrate(40);
  }
  const res = { id: Date.now().toString(36), t: Date.now(), obs: { lat: o.lat, lon: o.lon, acc: o.acc, fixed: !!o.fixed, age: Math.round(gpsAge(o)) }, az: c.az, el: c.el, how: c.how, dec: c.dec ?? null, calName: c.calName !== undefined ? c.calName : c.how === 'cal' ? S.cal.name : c.how === 'anchor' ? S.anchor.name : null, anchorAge: c.anchorAge !== undefined ? c.anchorAge : c.how === 'anchor' ? Date.now() - S.anchor.t : null, spread, clino: !!(manual && manual.keep), elTel: c.elTel ?? null, curva: c.curva !== undefined ? c.curva : !manual && S.curva && !vehicle() ? S.curva.amp : null, calRef: c.calRef !== undefined ? c.calRef : refKey(c.how), tiltB: !manual && S.tilt ? S.tilt.b : null };
  S.last = res;
  $('#resBody').innerHTML = '<p class="note"><span class="spin"></span> Trazando la línea de vista sobre el terreno…</p>';
  openSheet('sh-result');
  try { await compute(res); } catch (e) { res.err = e.message || String(e); }
  if (S.last !== res) return;
  renderResult(res);
  if (res.hit) enrich(res);
}
/* Identifica la calibración con que se midió, para no corregir sobre otra distinta. */
const refKey = how => [how, how === 'cal' && S.cal ? S.cal.t : how === 'anchor' && S.anchor ? S.anchor.t : 0, S.tilt ? S.tilt.t : 0, S.curva ? S.curva.t : 0].join('|');
async function compute(res) {
  const o = res.obs, g = await groundAt(o);
  if (!isFinite(g.h)) throw new Error('No pude obtener la cota de tu posición. Revisa la conexión o usa cota manual en Ajustes.');
  res.ground = g.h; res.gSrc = g.src;
  res.h0 = g.h + num('eye') + num('extra');
  const mala = res.how !== 'anchor' && res.how !== 'manual' && S.vuelta && Date.now() - S.vuelta.t < LIM.curvaMax * 1000 ? S.vuelta.mala : 0;
  const sa = res.how === 'anchor' ? Math.hypot(num('sigAz'), LIM.giroDeriva * (res.anchorAge || 0) / 60000) : Math.max(num('sigAz'), mala), se = num('sigEl'), k = num('k'), maxD = Math.max(1, num('range')) * 1000;
  res.k = k; res.maxD = maxD; res.sigAz = sa; res.sigEl = se;
  const center = await castRay(o, res.h0, res.az, res.el, maxD, k);
  res.demSrc = center.src;
  const cerca = center.hit && sueloCerca(center, res);
  if (cerca) { Object.assign(res, { suelo: cerca, hit: null, poly: null, near: null, far: null, profile: null, cover: maxD, avisos: [] }); return; }
  res.profile = { d: center.pts.map(p => p.d), H: center.H };
  res.cover = center.cover;
  const partial = center.cover < maxD - 1;
  const hz = partial ? null : horizon(center, res.h0, k);
  if (center.hit) { const p = Geo.destination(o.lat, o.lon, res.az, center.hit.d); res.hit = { lat: p[0], lon: p[1], d: center.hit.d, h: center.hit.h }; }
  else if (hz) {
    /* La mira quedó sobre el terreno: se usa como referencia el horizonte (línea de cumbres) en ese rumbo. */
    const p = Geo.destination(o.lat, o.lon, res.az, hz.d);
    res.hit = { lat: p[0], lon: p[1], d: hz.d, h: hz.h, kind: 'horizonte' };
    res.above = res.el - hz.ang;
    res.behind = lastLand(center, hz.d);
  }
  const combos = [[-sa, se], [0, se], [sa, se], [sa, 0], [sa, -se], [0, -se], [-sa, -se], [-sa, 0]];
  const rays = [];
  for (const [da, de] of combos) rays.push(await castRay(o, res.h0, res.az + da, res.el + de, maxD, k));
  const at = (da, d) => { const p = Geo.destination(o.lat, o.lon, res.az + da, d); return [+p[0].toFixed(6), +p[1].toFixed(6)]; };
  const hzOf = r => (horizon(r, res.h0, k) || { d: maxD }).d;
  if (res.hit && res.hit.kind === 'horizonte') {
    const L = rays[7], Rr = rays[3], hL = hzOf(L), hR = hzOf(Rr);
    res.poly = [at(-sa, hL), at(sa, hR), at(sa, lastLand(Rr, hR) || hR + 500), at(-sa, lastLand(L, hL) || hL + 500)];
    res.near = rays[5].hit ? rays[5].hit.d : null;
    res.far = null;
  } else {
    res.poly = rays.map((r, i) => at(combos[i][0], r.hit ? r.hit.d : hzOf(r)));
    res.near = rays[5].hit ? rays[5].hit.d : null;
    res.far = rays[1].hit ? rays[1].hit.d : null;
    if (res.hit && res.far == null) res.farHz = Math.max(hzOf(rays[1]), res.hit.d);
  }
  if (!res.hit && partial) res.poly = null;
  if (res.hit && o.acc > 0) {
    if (res.poly) res.poly = res.poly.map(([la, lo]) => Geo.destination(la, lo, Geo.bearing(res.hit.lat, res.hit.lon, la, lo), o.acc).map(v => +v.toFixed(6)));
    if (res.near != null) res.near = Math.max(0, res.near - o.acc);
    if (res.far != null) res.far += o.acc;
  }
  if (res.hit) { res.cerca = nearCheck(center, res); res.agua = await waterAt(center, res); }
  res.avisos = avisosDe(res);
}
/* El cruce se busca desde los 60 m. Si ahí la visual ya va bajo el terreno, ese borde no es un punto: el choque está antes, y se calcula de verdad. */
function sueloCerca(r, res) {
  const i = r.hit.i, d = r.pts[i].d;
  if (r.hit.d !== d || d > 90) return null;
  const n = Geo.intersectProfile(r.pts, r.H, res.h0, res.el, res.k, 0.5), sig = nextCross(r, res, d);
  const p = sig ? Geo.destination(res.obs.lat, res.obs.lon, res.az, sig) : null;
  return { d: n ? Math.min(n.d, d) : d, firme: Geo.rayHeight(res.h0, res.el, d, res.k) - r.H[i] < -LIM.errDem, next: sig, p };
}
/* Siguiente cruce, a más de 300 m, después de que la visual vuelve a salir del terreno. */
function nextCross(r, res, desde) {
  let out = false;
  for (let i = 0; i < r.pts.length; i++) {
    const d = r.pts[i].d;
    if (d <= desde || !isFinite(r.H[i])) continue;
    if (Geo.rayHeight(res.h0, res.el, d, res.k) > r.H[i]) out = true;
    else if (out) { if (d >= LIM.cerca) return d; out = false; }
  }
  return null;
}
const sueloTxt = s => s.firme ? 'La mira apunta al suelo, a unos ' + km(s.d) + ' de ti. No hay punto que estimar: levanta la mira hasta la base del humo.'
  : 'La visual choca con el suelo a unos ' + km(s.d) + ', y tan cerca el modelo de terreno puede equivocarse. No doy un punto porque sería falso.' + (s.next ? ' Si nada te tapa la vista, el siguiente cruce está a ' + km(s.next) + ': ' + dms(s.p[0], s.p[1]) + '.' : ' Busca un lugar más despejado o levanta la mira.');
/* Cruce pegado al observador. Es firme si sigue ahí con el terreno 5 m más abajo (una loma); si no, lo decide el error del modelo. */
function nearCheck(r, res) {
  if (res.hit.d >= LIM.cerca) return null;
  const low = { pts: r.pts, H: r.H.map(h => h - LIM.errDem) };
  const hit = res.hit.kind === 'horizonte' ? horizon(low, res.h0, res.k) : Geo.intersectProfile(low.pts, low.H, res.h0, res.el, res.k, 60);
  const firme = !!hit && hit.d < LIM.cerca;
  return { firme, next: nextCross(r, res, res.hit.d) };
}
/* Mar y lagos son planos en el modelo; de 4.000 puntos medidos, ninguno en tierra bajó de 0,3 m de rango en 120 m. */
async function waterAt(r, res) {
  const { lat, lon, d } = res.hit, pts = [];
  for (let y = -1; y <= 1; y++) { const a = Geo.destination(lat, lon, 0, y * 60); for (let x = -1; x <= 1; x++) pts.push(Geo.destination(a[0], a[1], 90, x * 60)); }
  const line = r.H.filter((h, i) => Math.abs(r.pts[i].d - d) <= 60), hs = (await DEM.heights(pts)).concat(line).filter(isFinite);
  if (hs.length < 3) return null;
  const lo = Math.min(...hs), hi = Math.max(...hs);
  if (hi - lo > LIM.agua) return null;
  const i = r.pts.findIndex((p, j) => p.d > d && r.H[j] > hi + 2);
  return { mar: hi < 1, shore: i >= 0 ? { d: r.pts[i].d, lat: r.pts[i].p[0], lon: r.pts[i].p[1] } : null };
}
/* Motivos para no confiar en el punto: van en la hoja, en el reporte y en la bitácora. */
function avisosDe(res) {
  const a = [], o = res.obs, add = (corto, largo) => a.push({ corto, largo });
  if (o.acc > LIM.gpsAcc) add('posición GPS con error de ±' + km(o.acc), 'Tu posición GPS tiene un error de ±' + km(o.acc) + ', y el punto se corre lo mismo. La zona ya lo incluye. Espera mejor señal y vuelve a fijar.');
  if (res.sigAz > num('sigAz') && res.how !== 'anchor') add('brújula no confiable en la prueba de vuelta, rumbo ±' + nf(res.sigAz, 1) + '°', 'La última prueba de vuelta dio una brújula no confiable: ensanché la zona a ±' + nf(res.sigAz, 1) + '°. Repite la prueba lejos de metales o usa el modo vehículo con ancla.');
  if (o.age > LIM.gpsEdad) add('posición GPS de hace ' + dur(o.age), 'La última posición GPS es de hace ' + dur(o.age) + '. Si te moviste desde entonces, el punto está mal.');
  if (res.how === 'anchor' && res.anchorAge > LIM.anclaAviso * 1000) add('ancla de hace ' + dur(res.anchorAge / 1000) + ', rumbo ±' + nf(res.sigAz, 1) + '°', 'El ancla es de hace ' + dur(res.anchorAge / 1000) + ' y el giroscopio deriva: ensanché la zona a ±' + nf(res.sigAz, 1) + '°. Ancla de nuevo justo antes de medir.');
  if (res.cerca) {
    const n = res.cerca.next, hz = res.hit.kind === 'horizonte';
    add((hz ? 'horizonte' : 'cruce') + ' a ' + km(res.hit.d) + ', casi encima del observador' + (n ? '; siguiente cruce a ' + km(n) : ''), (hz ? 'El horizonte quedó a ' : 'La visual choca con el terreno a ') + km(res.hit.d) + ', casi encima tuyo. ' + (res.cerca.firme ? 'Según el modelo, una loma te tapa la vista en ese rumbo.' : 'A esa distancia manda el error del modelo (unos ' + LIM.errDem + ' m).') + ' Si ves el humo más lejos, este punto no sirve.' + (n ? ' Si nada te tapa la vista, el siguiente cruce en ese rumbo está a ' + km(n) + '.' : '') + ' Mide desde un punto más despejado, revisa la altura del observador o cruza con otra visual.');
  }
  if (res.agua) {
    const s = res.agua.shore, w = res.agua.mar ? 'el mar' : 'un lago', hz = res.hit.kind === 'horizonte';
    add((hz ? 'el horizonte' : 'el punto') + ' cae en ' + w + (s ? '; primera orilla en ese rumbo a ' + km(s.d) + ' (' + dms(s.lat, s.lon) + ')' : ''), (hz ? 'El horizonte en ese rumbo está sobre ' + w + ', no en tierra.' : 'El punto cae en ' + w + ': el ángulo quedó bajo.') + (s ? ' La primera orilla detrás, en ese rumbo, está a ' + km(s.d) + ': ' + dms(s.lat, s.lon) + '.' : ' No hay otra orilla dentro del alcance en ese rumbo.') + ' Calibra el ángulo con un hito y vuelve a medir, o cruza con otra visual.');
  }
  return a;
}
/* Horizonte visible en un rumbo: el punto del terreno con mayor ángulo de elevación desde el observador. */
function horizon(r, h0, k) {
  let best = null;
  for (let i = 0; i < r.pts.length; i++) {
    const d = r.pts[i].d, H = r.H[i];
    if (d < 60 || !isFinite(H)) continue;
    const a = Geo.expectedElevation(h0, H, d, k);
    if (!best || a > best.ang) best = { d, h: H, ang: a };
  }
  return best;
}
/* Último terreno (sobre el nivel del mar) detrás de una distancia: límite de la zona oculta tras el cordón. */
function lastLand(r, from) {
  let last = null;
  for (let i = 0; i < r.pts.length; i++) if (r.pts[i].d > from && r.H[i] > 2) last = r.pts[i].d;
  return last;
}
async function nominatim(lat, lon) {
  const r = await ft(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1&accept-language=es`, 8000);
  if (!r.ok) throw new Error('nominatim');
  const j = await r.json(), a = j.address || {};
  return {
    loc: a.hamlet || a.village || a.isolated_dwelling || a.farm || a.locality || a.neighbourhood || a.suburb || a.quarter || '',
    comuna: a.municipality || a.city || a.town || '', region: a.state || '', display: j.display_name || ''
  };
}
async function overpass(q) {
  const r = await ft('https://overpass-api.de/api/interpreter', 15000, { method: 'POST', body: new URLSearchParams({ data: q }) });
  if (!r.ok) throw new Error('overpass');
  return (await r.json()).elements || [];
}
/* Puntos cardinales con W (oeste) para no confundir la O con un cero por radio. */
const ROSE8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const vecCard = v => Geo.cardinal(Math.atan2(v[0], v[1]) * Geo.R2D);
/* Extremos del tramo desde el nombre de Vialidad: "Cruce Ruta 5 (Paillaco) - Cruce Ruta 202 (Valdivia)" -> Paillaco, Valdivia. */
function tramoEnds(desc) {
  const t = String(desc || '').replace(/^.*?sector:\s*/i, '');
  const parts = t.split(/\s+[-–]\s+/);
  if (parts.length < 2) return null;
  const clean = p => { p = p.trim(); const m = p.match(/^(.*?)\s*\(([^)]*)\)\s*$/); if (m) return /l[ií]mite|cruce|acceso/i.test(m[2]) || !m[2].trim() ? m[1].trim() : m[2].trim(); return p; };
  const names = parts.map(clean).filter(x => x && !/^(l[ií]mite|cruce|acceso)\b/i.test(x));
  if (names.length < 2) return null;
  return [names[0], names[names.length - 1]];
}
const card8 = b => ROSE8[Math.round(Geo.norm360(b) / 45) % 8];
const ROAD_W = { motorway: 3, trunk: 3, primary: 2, secondary: 1.5, tertiary: 1.2, unclassified: 1 };
const roadName = t => {
  const ref = t.ref ? t.ref.split(';')[0].trim() : '', nm = t.name || '';
  if (nm && ref && nm.replace(/\s/g, '').includes(ref.replace(/\s/g, ''))) return nm;
  if (ref) return 'Ruta ' + ref + (nm ? ' (' + nm + ')' : '');
  return nm;
};
const kmNum = v => { const m = String(v || '').replace(',', '.').match(/\d+(\.\d+)?/); return m ? parseFloat(m[0]) : NaN; };
/* Referencias de OpenStreetMap: localidades, camino más cercano con su costado y sentido, y kilómetro si hay hitos. */
function roadInfo(lat, lon, ways, miles) {
  const c = Math.cos(lat * Geo.D2R), E = (la, lo) => [(lo - lon) * Geo.D2R * Geo.R * c, (la - lat) * Geo.D2R * Geo.R];
  let best = null;
  for (const w of ways) {
    const t = w.tags || {}, g = w.geometry, nm = roadName(t);
    if (!g || g.length < 2 || !nm) continue;
    const wt = ROAD_W[t.highway] || 1;
    for (let i = 0; i < g.length - 1; i++) {
      const A = E(g[i].lat, g[i].lon), B = E(g[i + 1].lat, g[i + 1].lon), ux = B[0] - A[0], uy = B[1] - A[1], L2 = ux * ux + uy * uy;
      if (!L2) continue;
      const tt = Math.max(0, Math.min(1, -(A[0] * ux + A[1] * uy) / L2)), Q = [A[0] + tt * ux, A[1] + tt * uy], d = Math.hypot(Q[0], Q[1]);
      if (!best || d / wt < best.score) best = { score: d / wt, d, Q, u: [ux, uy], t, nm };
    }
  }
  if (!best) return null;
  const { d, Q, t } = best, L = Math.hypot(best.u[0], best.u[1]), u = [best.u[0] / L, best.u[1] / L];
  const r = { name: best.nm, d, src: 'OpenStreetMap' };
  if (d >= 25) r.side = card8(Math.atan2(-Q[0], -Q[1]) * Geo.R2D);
  const oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === '-1' || (t.highway === 'motorway' && t.oneway !== 'no');
  let dir = oneway ? (t.oneway === '-1' ? [-u[0], -u[1]] : u) : ((u[0] * -Q[1] - u[1] * -Q[0]) < 0 ? u : [-u[0], -u[1]]);
  r.dirCard = vecCard(dir); r.doble = oneway;
  /* Kilómetro: hitos a menos de 80 m de un camino con el mismo nombre, proyectados sobre el eje local del camino. */
  const same = ways.filter(w => roadName(w.tags || {}) === best.nm && w.geometry);
  const near = m => { const P = E(m.lat, m.lon); let md = Infinity; for (const w of same) { const g = w.geometry; for (let i = 0; i < g.length - 1; i++) { const A = E(g[i].lat, g[i].lon), B = E(g[i + 1].lat, g[i + 1].lon), ux = B[0] - A[0], uy = B[1] - A[1], L2 = ux * ux + uy * uy || 1; const tt = Math.max(0, Math.min(1, ((P[0] - A[0]) * ux + (P[1] - A[1]) * uy) / L2)); md = Math.min(md, Math.hypot(P[0] - A[0] - tt * ux, P[1] - A[1] - tt * uy)); } } return md; };
  const ms = miles.map(m => ({ k: kmNum(m.tags.distance || m.tags['distance:km'] || m.tags.name), P: E(m.lat, m.lon), m }))
    .filter(x => isFinite(x.k) && near(x.m) < 80).map(x => Object.assign(x, { s: (x.P[0] - Q[0]) * u[0] + (x.P[1] - Q[1]) * u[1] }));
  const back = ms.filter(x => x.s <= 0).sort((a, b) => b.s - a.s)[0], fwd = ms.filter(x => x.s > 0).sort((a, b) => a.s - b.s)[0];
  if (back && fwd && fwd.s - back.s > 50) {
    const rate = (fwd.k - back.k) * 1000 / (fwd.s - back.s);
    if (Math.abs(Math.abs(rate) - 1) < 0.4) r.km = back.k + (0 - back.s) * (fwd.k - back.k) / (fwd.s - back.s);
  }
  if (r.km == null && ms.length) { const m = ms.sort((a, b) => Math.abs(a.s) - Math.abs(b.s))[0]; if (Math.abs(m.s) < 1500) { r.kmNear = m.k; r.kmNearD = Math.abs(m.s); } }
  return r;
}
/* Red Vial de la Dirección de Vialidad (MOP): kilometraje oficial (M por vértice, en metros) y calzada. */
const VIAL_URL = 'https://services.arcgis.com/r7t1P5pnkoOLRdhr/ArcGIS/rest/services/Red_Vial/FeatureServer/0/query';
const rolWeight = r => /^ruta\s*\d/i.test(r) ? 3 : /^[A-Z]-\d{1,2}$/i.test(r) ? 2 : /^[A-Z]-\d{3}$/i.test(r) ? 1.5 : 1;
const rolName = r => /^ruta/i.test(r) ? r.replace(/^ruta/i, 'Ruta') : 'Ruta ' + r;
/* Red vial descargada en el repo (data/vial): celdas de 0,1° que se leen al instante y quedan guardadas sin señal. */
const VL = { idx: undefined, cells: new Map() };
async function vialIndex() {
  if (VL.idx !== undefined) return VL.idx;
  try { VL.idx = await getJson('data/vial/index.json', 8000); } catch (e) { return null; }
  if (VL.idx) VL.idx.set = new Set(VL.idx.cells);
  return VL.idx;
}
const vialCovered = (idx, lat, lon) => idx && idx.regions.some(g => lat >= g.bbox[0] && lat <= g.bbox[2] && lon >= g.bbox[1] && lon <= g.bbox[3]);
function vialKeys(idx, lat, lon, radius) {
  const dLat = radius / 111320, dLon = radius / (111320 * Math.cos(lat * Geo.D2R)), out = [];
  for (let a = Math.floor((lat - dLat) * 10); a <= Math.floor((lat + dLat) * 10); a++)
    for (let b = Math.floor((lon - dLon) * 10); b <= Math.floor((lon + dLon) * 10); b++) { const k = a + '_' + b; if (idx.set.has(k)) out.push(k); }
  return out;
}
async function vialCell(idx, k) {
  if (!VL.cells.has(k)) VL.cells.set(k, ft('data/vial/c/' + k + '.json?v=' + idx.v, 10000).then(r => r.ok ? r.json() : null).then(j => {
    if (!j) { VL.cells.delete(k); return []; }
    return j.l.map(l => { const rd = j.r[l[0]], p = []; for (let i = 1; i < l.length; i += 3) p.push([l[i] / 1e5, l[i + 1] / 1e5, l[i + 2]]); return { attributes: { ROL: rd[0], NOMBRE_CAMINO: rd[1], CALZADA: rd[2] }, geometry: { paths: [p] } }; });
  }).catch(() => { VL.cells.delete(k); throw new Error('celda'); }));
  return VL.cells.get(k);
}
async function vialidad(lat, lon) {
  const idx = await vialIndex();
  if (vialCovered(idx, lat, lon)) {
    try {
      const feats = (await Promise.all(vialKeys(idx, lat, lon, 2500).map(k => vialCell(idx, k)))).flat();
      const r = vialMatch(lat, lon, feats);
      if (r) r.src = 'Vialidad MOP (red descargada)';
      return r;
    } catch (e) { /* sin la celda: se consulta en línea */ }
  }
  const q = { geometry: lon + ',' + lat, geometryType: 'esriGeometryPoint', inSR: 4326, distance: 2500, units: 'esriSRUnit_Meter', outFields: 'ROL,NOMBRE_CAMINO,CALZADA,KM_I,KM_F', returnM: true, outSR: 4326, geometryPrecision: 6, maxAllowableOffset: 0.00005, f: 'json' };
  let j = await (await ft(VIAL_URL + '?' + new URLSearchParams(q), 10000)).json();
  if (j.error) { delete q.maxAllowableOffset; j = await (await ft(VIAL_URL + '?' + new URLSearchParams(q), 10000)).json(); }
  if (j.error || !j.features) throw new Error('vialidad');
  return vialMatch(lat, lon, j.features);
}
function vialMatch(lat, lon, features) {
  const c = Math.cos(lat * Geo.D2R), E = (x, y) => [(x - lon) * Geo.D2R * Geo.R * c, (y - lat) * Geo.D2R * Geo.R];
  let best = null;
  for (const f of features) {
    const a = f.attributes || {}, rol = String(a.ROL || '').trim();
    if (!rol || /^S\/R/i.test(rol) || !f.geometry) continue;
    const w = rolWeight(rol);
    for (const path of f.geometry.paths || []) {
      let acc = 0; const lens = [0];
      for (let i = 0; i < path.length - 1; i++) { acc += Math.hypot(...E(path[i + 1][0], path[i + 1][1]).map((v, k) => v - E(path[i][0], path[i][1])[k])); lens.push(acc); }
      for (let i = 0; i < path.length - 1; i++) {
        const A = E(path[i][0], path[i][1]), B = E(path[i + 1][0], path[i + 1][1]), ux = B[0] - A[0], uy = B[1] - A[1], L2 = ux * ux + uy * uy;
        if (!L2) continue;
        const t = Math.max(0, Math.min(1, -(A[0] * ux + A[1] * uy) / L2)), Q = [A[0] + t * ux, A[1] + t * uy], d = Math.hypot(Q[0], Q[1]);
        if (best && d / w >= best.score) continue;
        const mA = path[i][2], mB = path[i + 1][2];
        let m = (isFinite(mA) && isFinite(mB)) ? mA + t * (mB - mA) : NaN;
        if (!isFinite(m) && acc > 0) m = a.KM_I + (a.KM_F - a.KM_I) * ((lens[i] + t * Math.sqrt(L2)) / acc);
        const inc = (isFinite(mA) && isFinite(mB) && mB !== mA) ? Math.sign(mB - mA) : Math.sign((a.KM_F || 0) - (a.KM_I || 0)) || 1;
        best = { score: d / w, d, Q, v: [ux * inc, uy * inc], m, rol, desc: String(a.NOMBRE_CAMINO || '').replace(/^-$/, ''), cz: String(a.CALZADA || '') };
      }
    }
  }
  if (!best || best.d > 2500) return null;
  const { d, Q } = best, L = Math.hypot(best.v[0], best.v[1]), v = [best.v[0] / L, best.v[1] / L];
  const r = { name: rolName(best.rol), desc: best.desc, d, src: 'Vialidad MOP' };
  if (isFinite(best.m)) r.km = best.m / 1000;
  if (d >= 25) r.side = card8(Math.atan2(-Q[0], -Q[1]) * Geo.R2D);
  const cz = best.cz.toUpperCase();
  const fwd = cz.startsWith('D') ? true : cz.startsWith('I') ? false : (v[0] * -Q[1] - v[1] * -Q[0]) < 0;
  const dir = fwd ? v : [-v[0], -v[1]];
  r.dirCard = vecCard(dir);
  const ends = tramoEnds(best.desc);
  if (ends) r.toward = fwd ? ends[1] : ends[0];
  r.doble = cz.startsWith('D') || cz.startsWith('I');
  return r;
}
async function osmRefs(lat, lon) {
  const els = await overpass(`[out:json][timeout:25];(node(around:25000,${lat},${lon})[place~"^(city|town|village|hamlet|locality|isolated_dwelling)$"][name];node(around:5000,${lat},${lon})[highway=milestone];);out body;way(around:2500,${lat},${lon})[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified)$"];out tags geom;`);
  const xs = els.filter(e => e.type === 'node' && e.tags && e.tags.place).map(e => ({ name: e.tags.name, place: e.tags.place, lat: e.lat, lon: e.lon, d: Geo.distance(e.lat, e.lon, lat, lon), dir: Geo.cardinal(Geo.bearing(e.lat, e.lon, lat, lon)) })).sort((a, b) => a.d - b.d);
  const near = xs[0] || null, major = xs.find(x => ['city', 'town', 'village'].includes(x.place)) || null;
  let road = null;
  try { road = roadInfo(lat, lon, els.filter(e => e.type === 'way'), els.filter(e => e.type === 'node' && e.tags && e.tags.highway === 'milestone')); } catch (e) { road = null; }
  return near || road ? { near, major: major && major !== near ? major : null, road } : null;
}
/* Referencias sin señal: lugares, relieve, agua, límites y caminos en paquetes de una sola descarga. */
const RF = { p: null, ok: false };
function refLoad() {
  if (!RF.p) RF.p = (async () => {
    const [i, vi] = await Promise.all([getJson('data/ref/index.json', 8000), getJson('data/vial/index.json', 8000)]);
    const g = n => getJson('data/ref/' + n + '.json?v=' + i.v, 90000);
    const [ref, admin, agua, areas, vial] = await Promise.all([g('pack'), g('admin'), g('agua'), g('areas'), getJson('data/vial/pack.json?v=' + vi.v, 90000)]);
    RF.ok = i.date.slice(0, 10);
    return { idx: i, ref, admin, agua, areas, vial };
  })().catch(e => { RF.p = null; throw e; });
  return RF.p;
}
const refCubre = (idx, lat, lon) => (idx.cover[Math.floor(lat * 10)] || []).some(([a, b]) => Math.floor(lon * 10) >= a && Math.floor(lon * 10) <= b);
async function refLocal(res) {
  const { lat, lon } = res.hit, hz = res.hit.kind === 'horizonte', D = await refLoad();
  if (!refCubre(D.idx, lat, lon)) return null;
  await Promise.race([Promise.all(demTilesAround(lat, lon, 6000).map(([x, y]) => DEM.load(x, y))), espera(4000)]);
  const de = (o, r) => { const c = {}; for (const k of Refer.claves(lat, lon, r)) if (o[k]) c[k] = o[k]; return c; };
  const r = Refer.refer({ lat, lon, poly: hz ? [] : res.poly || [] },
    { admin: D.admin, agua: D.agua, areas: D.areas, ref: de(D.ref, 22000), grafo: Refer.grafo(de(D.vial, 25000)), dem: (a, b) => DEM.at(a, b) }, { horizonte: hz });
  return r.radio ? { radio: r.radio, corto: r.principal ? r.principal.corto : '', ficha: r.ficha } : null;
}
async function enrich(res) {
  const { lat, lon } = res.hit;
  const upd = () => {
    if (S.last === res) renderSector(res);
    const e = S.log.find(x => x.id === res.id);
    if (e) { e.rf = res.rf; e.sector = res.sector; e.ref = res.ref; e.road = res.road; saveLog(); }
  };
  try { res.rf = await refLocal(res); } catch (e) { res.rf = null; }
  if (res.rf) return upd();
  let via = null;
  const camino = () => { res.road = via || (res.ref && res.ref.road) || null; upd(); };
  const [a, b] = await Promise.allSettled([
    nominatim(lat, lon).then(x => { res.sector = x; upd(); }),
    osmRefs(lat, lon).then(x => { if (x) res.ref = x; camino(); }),
    vialidad(lat, lon).then(x => { via = x; camino(); })
  ]);
  res.secErr = a.status !== 'fulfilled' && b.status !== 'fulfilled' && !res.road;
  res.sector = res.sector || {};
  upd();
}
const placeLbl = r => r.name + ' (' + (PLACE[r.place] || r.place) + ')';
const refLine = r => km(r.d) + ' al ' + r.dir + ' de ' + placeLbl(r);
const roadKm = r => r.name + (r.km != null ? ', km ' + nf(r.km, 1) : r.kmNear != null ? ', cerca del km ' + nf(r.kmNear, 0) : '');
const roadPos = r => (r.side ? km(r.d) + ' al ' + r.side + ' de la ruta' : 'Sobre la ruta') + (r.d > 300 ? '' : ', del lado de la ' + (r.doble ? 'calzada' : 'pista') + ' que va ' + (r.toward ? 'hacia ' + r.toward + ' (' + r.dirCard + ')' : r.dirCard ? 'hacia el ' + r.dirCard : 'en sentido ' + (r.sentido || '—')));
const roadLine = r => roadKm(r) + '. ' + roadPos(r);
const dms = (lat, lon) => Geo.toDMS(lat, 'N', 'S') + ' ' + Geo.toDMS(lon, 'E', 'W');
const sectorName = s => s ? [s.loc, s.comuna && s.comuna !== s.loc ? 'comuna de ' + s.comuna : (s.comuna && !s.loc ? 'comuna de ' + s.comuna : '')].filter(Boolean).join(', ') : '';
function renderSector(res) {
  const box = $('#secBox'); if (!box) return;
  if (res.secErr) { box.innerHTML = '<span class="sub">Sin conexión para buscar el sector. Las coordenadas siguen siendo válidas.</span>'; return; }
  const filas = r => '<dl class="refs">' + r.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>';
  if (res.rf) { box.innerHTML = '<p class="radio">' + esc(res.rf.radio) + '</p><details><summary>Ver referencias y acceso</summary>' + filas(res.rf.ficha) + '<div class="sub" style="margin-top:8px">Datos: © OpenStreetMap (ODbL), INE, Vialidad MOP e IDE Chile.</div></details>'; return; }
  const s = res.sector || {}, rows = [];
  const sec = sectorName(s);
  if (res.sector) rows.push(['Sector', (sec || 'Sin nombre') + (s.region ? '. ' + s.region : '')]);
  if (res.ref && res.ref.near) rows.push(['Desde ' + res.ref.near.name, km(res.ref.near.d) + ' al ' + res.ref.near.dir + ' (' + (PLACE[res.ref.near.place] || res.ref.near.place) + ')']);
  if (res.ref && res.ref.major) rows.push(['Desde ' + res.ref.major.name, km(res.ref.major.d) + ' al ' + res.ref.major.dir + ' (' + (PLACE[res.ref.major.place] || res.ref.major.place) + ')']);
  if (res.road) {
    rows.push(['Ruta', roadKm(res.road)]);
    rows.push(['Posición', roadPos(res.road)]);
    if (res.road.desc) rows.push(['Tramo', res.road.desc]);
  }
  box.innerHTML = filas(rows) +
    (res.road ? '<div class="sub" style="margin-top:6px">Ruta y km: ' + esc(res.road.src || 'OpenStreetMap') + '. Distancias medidas desde el punto estimado.</div>' : '');
}
function howText(res) { return howBase(res) + (res.curva ? '; desvío de brújula corregido (hasta ±' + nf(res.curva, 1) + '°)' : '') + (res.clino ? '; ángulo vertical leído con clinómetro' : res.tiltB ? '; inclinación corregida ' + sg(-res.tiltB, 2) + '°' : ''); }
function howBase(res) {
  if (res.how === 'cal') return 'calibrado con ' + res.calName;
  if (res.how === 'anchor') return 'giroscopio anclado con ' + res.calName + ' (' + Math.round((res.anchorAge || 0) / 1000) + ' s antes)';
  if (res.how === 'manual') return 'rumbo ingresado a mano';
  return 'sin calibrar, declinación ' + sg(res.dec ?? 0, 1) + '°';
}
function report(res) {
  const out = ['AVISTAMIENTO ' + fmtT(res.t)].concat((res.avisos || []).map(x => 'OJO: ' + x.corto));
  out.push('Observador: ' + dms(res.obs.lat, res.obs.lon) + ' (' + ll(res.obs.lat, res.obs.lon) + ') · UTM ' + utmStr(res.obs.lat, res.obs.lon) + (res.ground != null ? ' · cota ' + Math.round(res.ground) + ' m' : '') + (res.obs.fixed ? ' · posición fija' : res.obs.acc > 0 ? ' · GPS ±' + km(res.obs.acc) : ''));
  out.push('Rumbo ' + nf(res.az, 1) + '° (' + Geo.cardinal(res.az) + ') · Ángulo ' + sg(res.el, 1) + '°');
  if (res.hit) {
    out.push((res.hit.kind === 'horizonte' ? 'Punto de referencia (horizonte; el foco puede estar detrás): ' : 'Punto estimado: ') + dms(res.hit.lat, res.hit.lon));
    out.push('Decimal: ' + ll(res.hit.lat, res.hit.lon));
    out.push('UTM ' + utmStr(res.hit.lat, res.hit.lon) + ' · cota ' + Math.round(res.hit.h) + ' m');
    if (res.hit.kind === 'horizonte') out.push('Distancia al horizonte ' + km(res.hit.d) + (res.behind ? '; zona posible hasta ' + km(res.behind) : ''));
    else out.push('Distancia ' + km(res.hit.d) + (res.near != null ? ' (entre ' + km(res.near) + ' y ' + (res.far != null ? km(res.far) : km(res.farHz || res.maxD)) + ')' : ''));
    if (res.rf) { out.push('Referencia: ' + res.rf.radio); for (const [k, v] of res.rf.ficha) if (!/^(Sector|Referencia)$/.test(k)) out.push(k + ': ' + v); }
    const sc = res.sector; if (sc && (sc.loc || sc.comuna)) out.push('Sector: ' + sectorName(sc) + (sc.region ? ', ' + sc.region : ''));
    if (res.ref) {
      if (res.ref.near) out.push('Ref.: a ' + refLine(res.ref.near));
      if (res.ref.major) out.push('Ref.: a ' + refLine(res.ref.major));
    }
    if (res.road) { out.push('Ruta: ' + roadKm(res.road)); out.push('Posición: ' + roadPos(res.road)); }
    out.push('Mapa: https://www.google.com/maps/search/?api=1&query=' + res.hit.lat.toFixed(5) + ',' + res.hit.lon.toFixed(5));
  } else out.push(res.suelo ? 'Sin punto: ' + (res.suelo.firme ? 'la mira apuntaba al suelo, a unos ' + km(res.suelo.d) + ' del observador.' : 'la visual choca con el suelo a unos ' + km(res.suelo.d) + '.') : 'Sin punto sobre el terreno: solo rumbo.');
  out.push('Corrección: ' + howText(res));
  return out.join('\n');
}
async function copyText(t, ok) {
  try { await navigator.clipboard.writeText(t); toast(ok || 'Copiado'); }
  catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(ok || 'Copiado'); } catch (e2) { toast('No pude copiar'); } ta.remove(); }
}
async function shareText(t) {
  if (navigator.share) { try { await navigator.share({ title: 'Avistamiento', text: t }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  copyText(t, 'Reporte copiado');
}
function saveEntry(res) {
  if (S.log.some(x => x.id === res.id)) return toast('Ya está en la bitácora');
  const e = { id: res.id, t: res.t, obs: res.obs, az: res.az, el: res.el, how: res.how, dec: res.dec, calName: res.calName, anchorAge: res.anchorAge, curva: res.curva, avisos: res.avisos || [], ground: res.ground, h0: res.h0, hit: res.hit || null, near: res.near ?? null, far: res.far ?? null, farHz: res.farHz ?? null, behind: res.behind ?? null, above: res.above ?? null, maxD: res.maxD, poly: res.poly || null, rf: res.rf || null, sector: res.sector || null, ref: res.ref || null, road: res.road || null };
  S.log.unshift(e);
  toast(saveLog() ? 'Guardado en la bitácora' : 'No se pudo guardar en el teléfono: copia o comparte el reporte ahora.', 4200);
}

/* ---------- Mapas ---------- */
const BASE = {
  topo: () => L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, crossOrigin: true, subdomains: 'abc', attribution: '© OpenStreetMap · © OpenTopoMap (CC-BY-SA)' }),
  sat: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, crossOrigin: true, attribution: 'Esri, Maxar, Earthstar Geographics' })
};
const maps = {};
function makeMap(id) {
  if (maps[id]) { maps[id].remove(); delete maps[id]; }
  if (typeof L === 'undefined') return null;
  const m = L.map(id, { zoomControl: false, attributionControl: true, zoomSnap: 0.25 });
  m.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  let layer = BASE[S.set.base]().addTo(m);
  m.setBase = k => { m.removeLayer(layer); layer = BASE[k]().addTo(m); layer.bringToBack(); };
  maps[id] = m; return m;
}
const mk = (m, lat, lon, color, r, label, dir) => {
  const c = L.circleMarker([lat, lon], { radius: r, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 }).addTo(m);
  if (label) c.bindTooltip(label, { permanent: true, direction: dir || 'right', offset: [dir === 'left' ? -8 : 8, 0], className: 'lbl-mk' });
  return c;
};
function drawResultMap(res) {
  const m = makeMap('resMap'); if (!m) return;
  const o = res.obs, pts = [[o.lat, o.lon]];
  if (res.poly) { L.polygon(res.poly, { color: '#ff5a1f', weight: 1.5, fillColor: '#ff5a1f', fillOpacity: 0.22 }).addTo(m); pts.push(...res.poly); }
  const endD = res.suelo ? Math.max(10, Math.min(60, res.suelo.d)) : res.hit ? (res.hit.kind === 'horizonte' ? (res.behind || res.hit.d + 500) : (res.far || res.farHz || res.maxD)) : Math.min(res.maxD, res.cover || res.maxD), end = Geo.destination(o.lat, o.lon, res.az, endD);
  if (res.hit) {
    L.polyline([[o.lat, o.lon], [res.hit.lat, res.hit.lon]], { color: '#ff5a1f', weight: 3 }).addTo(m);
    L.polyline([[res.hit.lat, res.hit.lon], end], { color: '#ff5a1f', weight: 2, dashArray: '6 6' }).addTo(m);
    mk(m, res.hit.lat, res.hit.lon, '#ff5a1f', 8, res.hit.kind === 'horizonte' ? 'Horizonte' : 'Punto estimado', 'left');
    pts.push([res.hit.lat, res.hit.lon]);
  } else { L.polyline([[o.lat, o.lon], end], { color: '#ff5a1f', weight: 2, dashArray: '6 6' }).addTo(m); pts.push(end); }
  mk(m, o.lat, o.lon, '#d8f84a', 7, 'Tú');
  const fit = () => { m.invalidateSize(); m.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 15 }); };
  fit(); setTimeout(fit, 250);
}
function drawProfile(cv, res) {
  const W = cv.clientWidth, Hh = cv.clientHeight, dpr = devicePixelRatio || 1;
  if (!W || !Hh || !res.profile) return;
  cv.width = W * dpr; cv.height = Hh * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, Hh);
  const d = res.profile.d, H = res.profile.H, k = res.k;
  let end = d[d.length - 1];
  if (res.hit) end = Math.min(end, Math.max((res.hit.kind === 'horizonte' ? (res.behind || res.hit.d) : (res.far || res.farHz || res.hit.d)) * 1.1, res.hit.d * 1.35, 500));
  let n = d.findIndex(x => x > end); if (n < 0) n = d.length;
  const ray = i => Geo.rayHeight(res.h0, res.el, d[i], k);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { if (isFinite(H[i])) { lo = Math.min(lo, H[i]); hi = Math.max(hi, H[i]); } }
  let iEnd = n - 1; if (res.hit) { const j = d.findIndex(x => x >= res.hit.d); if (j >= 0) iEnd = Math.min(j, n - 1); }
  lo = Math.min(lo, ray(iEnd), res.h0); hi = Math.max(hi, res.h0, ray(iEnd));
  const pad = (hi - lo) * 0.12 + 5; lo = Math.max(lo - pad * 0.35, lo - 30); hi += pad;
  const X = v => 44 + v / end * (W - 56), Y = h => 12 + (1 - (h - lo) / (hi - lo)) * (Hh - 36);
  g.beginPath(); g.moveTo(X(0), Y(lo));
  for (let i = 0; i < n; i++) if (isFinite(H[i])) g.lineTo(X(d[i]), Y(H[i]));
  g.lineTo(X(d[n - 1]), Y(lo)); g.closePath();
  g.fillStyle = '#2f6a54'; g.fill(); g.strokeStyle = '#8cc3a8'; g.lineWidth = 1.2; g.stroke();
  g.setLineDash([]); g.strokeStyle = '#ff5a1f'; g.lineWidth = 2; g.beginPath();
  const hitD = res.hit ? res.hit.d : Infinity;
  for (let i = 0; i < n; i++) { if (d[i] > hitD) break; const x = X(d[i]), y = Y(ray(i)); i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
  if (res.hit) {
    g.setLineDash([5, 5]); g.beginPath(); g.moveTo(X(hitD), Y(Geo.rayHeight(res.h0, res.el, hitD, k)));
    g.lineTo(X(d[n - 1]), Y(ray(n - 1))); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#ff5a1f'; g.beginPath(); g.arc(X(hitD), Y(res.hit.h), 5, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = 'rgba(255,90,31,.85)';
    for (const v of [res.near, res.far]) if (v != null && v <= end) g.fillRect(X(v) - 1, Hh - 26, 2, 8);
  }
  g.fillStyle = '#d8f84a'; g.beginPath(); g.arc(X(0), Y(res.h0), 4, 0, 7); g.fill();
  g.fillStyle = '#a9c0b4'; g.font = '12px Barlow, system-ui, sans-serif'; g.textBaseline = 'alphabetic';
  g.textAlign = 'left'; g.fillText('0', 44, Hh - 6);
  g.textAlign = 'right'; g.fillText(km(end), W - 10, Hh - 6);
  g.fillText(Math.round(hi) + ' m', 40, 22); g.fillText(Math.round(lo) + ' m', 40, Hh - 24);
}

/* ---------- Resultado ---------- */
function renderResult(res) {
  const b = $('#resBody');
  let h = '';
  if (res.err) h += '<div class="warnbox">' + esc(res.err) + '</div>';
  else if (res.suelo) h += '<div class="warnbox">' + esc(sueloTxt(res.suelo)) + '</div>';
  else if (!res.hit && !(res.cover != null && res.cover < (res.maxD || 0) - 1)) h += '<div class="warnbox">La línea de vista no toca el terreno dentro de ' + esc(km(res.maxD || num('range') * 1000)) + '. Puede que apuntaras sobre el horizonte o a la columna en vez de su base. Igual puedes guardar el rumbo para cruzarlo con otra visual.</div>';
  const isHz = res.hit && res.hit.kind === 'horizonte';
  $('#sh-result h2').textContent = res.suelo ? 'Sin punto' : isHz ? 'Horizonte' : res.hit ? 'Punto estimado' : 'Solo rumbo';
  if (!res.err) for (const x of res.avisos || []) h += '<div class="warnbox">' + esc(x.largo) + '</div>';
  if (!res.err && res.cover != null && res.cover < (res.maxD || 0) - 1 && !res.hit) h += '<div class="warnbox">Sin señal: el terreno guardado en ese rumbo llega solo hasta ' + esc(km(res.cover)) + ' y la línea de vista no toca el suelo antes. Guarda el rumbo para cruzarlo, o mide de nuevo cuando haya señal. Con señal, la app guarda sola el terreno de tu zona.</div>';
  else if (!res.err && res.cover != null && res.cover < (res.maxD || 0) - 1) h += '<p class="note">Calculado sin señal con el terreno guardado (hasta ' + esc(km(res.cover)) + ' en ese rumbo).</p>';
  if (isHz) h += '<div class="warnbox">La mira quedó ' + esc(nf(Math.max(0, res.above), 1)) + '° por encima del terreno, así que no se puede fijar la base. Como referencia uso el <b>horizonte en ese rumbo</b>: la línea de cumbres a ' + esc(km(res.hit.d)) + '. El foco estaría ahí o detrás' + (res.behind ? ', hasta ' + esc(km(res.behind)) + ' (último terreno en ese rumbo)' : '') + '. Para precisarlo, apunta a la base del humo o cruza con otra visual.</div>';
  if (res.hit) {
    h += '<div class="sub">' + (isHz ? 'Horizonte en ese rumbo (WGS84)' : 'Coordenadas WGS84') + '</div><div class="big">' + esc(Geo.toDMS(res.hit.lat, 'N', 'S')) + '<br>' + esc(Geo.toDMS(res.hit.lon, 'E', 'W')) + '</div>';
    h += '<div class="sub" style="font-size:16px">' + esc(ll(res.hit.lat, res.hit.lon)) + '</div>';
    h += '<div class="utm" style="margin:6px 0 12px">UTM ' + esc(utmStr(res.hit.lat, res.hit.lon)) + '</div>';
    h += '<div class="sector" id="secBox"><span class="spin"></span> Buscando sector y localidad de referencia…</div>';
  }
  h += '<div class="grid">';
  if (res.hit) {
    const rng = isHz ? (res.behind ? 'foco aquí o detrás, hasta ' + km(res.behind) : 'foco aquí o detrás') : res.near != null ? km(res.near) + ' a ' + (res.far != null ? km(res.far) : km(res.farHz || res.maxD) + ' (horizonte)') : '';
    h += '<div class="cell"><div class="k">' + (isHz ? 'Distancia al horizonte' : 'Distancia') + '</div><div class="v">' + esc(km(res.hit.d)) + '</div><small class="sub">' + esc(rng) + '</small></div>';
    h += '<div class="cell"><div class="k">Cota del punto</div><div class="v">' + Math.round(res.hit.h) + ' m</div><small class="sub">desnivel ' + esc(sg(res.hit.h - res.h0, 0)) + ' m</small></div>';
  }
  h += '<div class="cell"><div class="k">Rumbo verdadero</div><div class="v">' + esc(nf(res.az, 1)) + '° <small>' + esc(Geo.cardinal(res.az)) + '</small></div><small class="sub">±' + esc(nf(res.sigAz ?? num('sigAz'), 1)) + '°</small></div>';
  h += '<div class="cell"><div class="k">Ángulo vertical</div><div class="v">' + esc(sg(res.el, 1)) + '°</div><small class="sub">±' + esc(nf(res.sigEl ?? num('sigEl'), 1)) + '°</small></div>';
  h += '</div>';
  if (res.h0 != null) h += '<div class="two" style="margin:-4px 0 12px"><input id="clEl" inputmode="decimal" placeholder="Ángulo del clinómetro, °" aria-label="Ángulo medido con clinómetro"><button id="clGo" class="btn sm">Recalcular con ese ángulo</button></div>';
  if (res.hit && !isHz && res.far == null) h += '<p class="note">El borde lejano de la zona queda abierto: con un poco más de ángulo la vista pasa por sobre el terreno. Mide en la base del humo, o cruza con otra visual.</p>';
  if (res.spread != null && res.spread > 1) h += '<div class="warnbox">El teléfono se movía al fijar (±' + esc(nf(res.spread, 1)) + '°). Apóyalo y vuelve a medir.</div>';
  h += '<div class="map" id="resMap"></div><div class="maptools"><button class="btn sm" id="baseT">' + (S.set.base === 'topo' ? 'Ver satélite' : 'Ver topográfico') + '</button>';
  if (res.hit) h += '<a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + res.hit.lat.toFixed(5) + ',' + res.hit.lon.toFixed(5) + '">Abrir en Google Maps</a>';
  if (res.h0 != null) h += '<button class="btn sm" id="rCmp">Comparar con el punto real</button>';
  h += '</div><div id="cmpBox"></div>';
  if (res.profile) h += '<h3>Perfil de la línea de vista</h3><div class="fig"><canvas id="prof"></canvas></div><p class="note" style="margin-top:4px">Verde: terreno. Naranjo: tu línea de vista con curvatura y refracción. Marcas: borde cercano y lejano de la zona.</p>';
  if (res.h0 != null) h += '<p class="note">Observador a ' + Math.round(res.h0) + ' m (suelo ' + Math.round(res.ground) + ' m por ' + esc(res.gSrc || 'DEM') + ' + ' + esc(nf(num('eye') + num('extra'), 1)) + ' m). Terreno: ' + esc(res.demSrc || '—') + '. Corrección: ' + esc(howText(res)) + '.</p>';
  if (res.suelo) h += '<div class="actions"><button class="btn lime" id="rNew" style="grid-column:1/-1">Nueva visual</button></div>';
  else h += '<div class="actions"><button class="btn" id="rCopy">Copiar reporte</button><button class="btn" id="rShare">Compartir</button>';
  if (!res.suelo) h += '<button class="btn lime" id="rSave">Guardar</button><button class="btn ghost" id="rNew">Nueva visual</button></div>';
  b.innerHTML = h;
  if ($('#rCopy')) $('#rCopy').onclick = () => copyText(report(res), 'Reporte copiado');
  if ($('#rShare')) $('#rShare').onclick = () => shareText(report(res));
  if ($('#rSave')) $('#rSave').onclick = () => saveEntry(res);
  $('#rNew').onclick = () => closeSheet();
  if ($('#clGo')) $('#clGo').onclick = () => {
    const v = parseNum($('#clEl').value);
    if (!isFinite(v) || Math.abs(v) > 89) return toast('Escribe el ángulo del clinómetro en grados, por ejemplo −1,8');
    fix({ az: res.az, el: v, keep: { how: res.how, dec: res.dec, calName: res.calName, anchorAge: res.anchorAge, elTel: res.elTel ?? res.el, curva: res.curva, calRef: res.calRef } });
  };
  if ($('#rCmp')) $('#rCmp').onclick = () => {
    const m = maps.resMap; if (!m) return;
    $('#rCmp').textContent = 'Toca el punto real en el mapa…';
    toast('Toca en el mapa dónde está realmente el objetivo', 3000);
    m.once('click', e => { $('#rCmp').textContent = 'Comparar con otro punto'; compareTruth(res, e.latlng.lat, e.latlng.lng); });
  };
  $('#baseT').onclick = e => { S.set.base = S.set.base === 'topo' ? 'sat' : 'topo'; saveSet(); maps.resMap && maps.resMap.setBase(S.set.base); e.target.textContent = S.set.base === 'topo' ? 'Ver satélite' : 'Ver topográfico'; };
  if (res.hit && (res.rf || res.sector || res.ref || res.road || res.secErr)) renderSector(res);
  setTimeout(() => { drawResultMap(res); const cv = $('#prof'); if (cv) { drawProfile(cv, res); new ResizeObserver(() => drawProfile(cv, res)).observe(cv); } }, 280);
}

/* ---------- Comparar con un punto conocido ---------- */
async function compareTruth(res, lat, lon) {
  const box = $('#cmpBox'); if (!box) return;
  box.innerHTML = '<p class="note"><span class="spin"></span> Comparando con el punto real…</p>';
  const m = maps.resMap;
  if (S.cmpLayer) { S.cmpLayer.remove(); S.cmpLayer = null; }
  if (m && typeof L !== 'undefined') {
    S.cmpLayer = L.layerGroup().addTo(m);
    if (res.hit) L.polyline([[res.hit.lat, res.hit.lon], [lat, lon]], { color: '#ffffff', weight: 2, dashArray: '4 4' }).addTo(S.cmpLayer);
    L.circleMarker([lat, lon], { radius: 8, color: '#0f2e25', weight: 2, fillColor: '#ffffff', fillOpacity: 1 }).bindTooltip('Real', { permanent: true, direction: 'right', offset: [8, 0], className: 'lbl-mk' }).addTo(S.cmpLayer);
  }
  const o = res.obs, dT = Geo.distance(o.lat, o.lon, lat, lon), azT = Geo.bearing(o.lat, o.lon, lat, lon);
  let hT = NaN; try { hT = (await elevAt(lat, lon)).h; } catch (e) { }
  const expEl = isFinite(hT) ? Geo.expectedElevation(res.h0, hT, dT, res.k ?? num('k')) : null;
  const eAz = signed(res.az - azT), eEl = expEl != null ? res.el - expEl : null;
  const elTel = res.elTel ?? res.el, eTel = expEl != null ? elTel - expEl : null;
  const rows = [];
  if (res.hit) {
    const e = Geo.distance(res.hit.lat, res.hit.lon, lat, lon), along = res.hit.d - dT, lat2 = dT * Math.sin(eAz * Geo.D2R);
    rows.push(['Error del punto', km(e) + ' (' + Math.round(e / dT * 100) + '% de la distancia)']);
    rows.push(['A lo largo', along >= 0 ? km(along) + ' más lejos que el real' : km(-along) + ' más cerca que el real']);
    rows.push(['Hacia el lado', km(Math.abs(lat2)) + (eAz >= 0 ? ' a la derecha del real' : ' a la izquierda del real')]);
  }
  rows.push(['Rumbo', 'medido ' + nf(res.az, 1) + '°, real ' + nf(azT, 1) + '°: error ' + sg(eAz, 1) + '°']);
  if (eEl != null) rows.push(['Ángulo', 'medido ' + sg(res.el, 1) + '°, esperado ' + sg(expEl, 1) + '°: error ' + sg(eEl, 1) + '°']);
  if (res.clino && eTel != null) rows.push(['Teléfono', 'ángulo ' + sg(elTel, 1) + '°: error ' + sg(eTel, 1) + '° (es el que se calibra)']);
  rows.push(['Distancia real', km(dT) + (isFinite(hT) ? ', cota ' + Math.round(hT) + ' m' : '')]);
  box.innerHTML = '<div class="sector" style="border-color:var(--vest)"><dl class="refs">' + rows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' +
    (res.how === 'manual' ? '' : '<button class="btn lime sm" id="cmpCal" style="margin-top:12px;width:100%">Calibrar con este punto</button><p class="note" style="margin-bottom:0">Corrige el rumbo' + (S.set.calEl && eEl != null ? ' y el ángulo' : '') + ' para las próximas mediciones. Úsalo solo si estás seguro del punto real.</p>') + '</div>';
  if ($('#cmpCal')) $('#cmpCal').onclick = () => applyTruthCal(res, eAz, eTel, dT);
}
function applyTruthCal(res, eAz, eTel, dist) {
  const dEl = S.set.calEl && eTel != null ? eTel : 0;
  if (res.how === 'anchor' && (!S.anchor || !vehicle())) return toast('El ancla ya no está activa; vuelve a anclar y medir.');
  if (res.calRef !== refKey(res.how)) return toast('La calibración cambió después de esta visual. Mide de nuevo y compara.', 4200);
  const dec = res.dec ?? declHere(res.obs);
  const base = res.how === 'cal' ? S.cal : res.how === 'anchor' ? S.anchor : { dAz: dec, dEl: 0 };
  const no = tooNear(res.obs, dist) || badCal(res.how === 'anchor' ? null : base.dAz - eAz - dec, eTel != null ? (base.dEl || 0) - eTel : null);
  if (no) return toast(no, 6500);
  if (res.how === 'anchor') {
    S.anchor.dAz -= eAz; S.anchor.dEl = (S.anchor.dEl || 0) - dEl; S.anchor.t = res.t; S.anchor.name = 'punto conocido';
  } else {
    S.cal = { dAz: base.dAz - eAz, dEl: (base.dEl || 0) - dEl, name: 'punto conocido', az: Geo.norm360(res.az - eAz), t: Date.now(), dec, dist, src: activeSrc() };
    store.set('visor.cal', S.cal);
  }
  if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
  toast('Calibrado con el punto conocido: rumbo ' + sg(-eAz, 1) + '°' + (dEl ? ', ángulo ' + sg(-dEl, 1) + '°' : '') + '. Vuelve a medir para comprobar.', 4200);
  updStatus();
}

/* ---------- Calibración ---------- */
/* Un hito sirve si el error del GPS visto desde él es chico, y si lo medido se parece a lo esperado. */
function tooNear(o, d) {
  const acc = Math.max(o.acc || 0, 5), ang = Math.atan2(acc, d) * Geo.R2D;
  return ang <= LIM.hito ? '' : 'Ese punto está muy cerca: a ' + km(d) + ', el error del GPS (±' + km(acc) + ') equivale a ±' + nf(ang, 0) + '° de rumbo. Usa uno a más de ' + km(Math.ceil(acc / Math.tan(LIM.hito * Geo.D2R) / 100) * 100) + '.';
}
function badCal(sesgo, dEl) {
  if (sesgo != null && Math.abs(signed(sesgo)) > LIM.sesgo) return 'No calibré: la brújula difiere ' + nf(Math.abs(signed(sesgo)), 0) + '° del hito. Revisa que sea ese hito; si lo es, aléjate de metales y revisa la brújula en Más opciones.';
  if (dEl != null && Math.abs(dEl) > LIM.incl) return 'No calibré: el ángulo difiere ' + nf(Math.abs(dEl), 1) + '° de lo esperado. Revisa que sea ese hito, su cota y que la mira esté en la cumbre.';
  return '';
}
let lmCache = null;
function setRumboMode(m) {
  S.set.rumbo = m; saveSet(); exitCal();
  $('#bCalTxt').textContent = vehicle() ? 'Anclar' : 'Calibrar';
  $('#sRumbo').value = m;
  updStatus();
}
function vehicleCourse() {
  const tr = S.track.filter(p => Date.now() - p.t < 6000);
  if (tr.length < 2) return { err: 'Esperando datos del GPS en movimiento…' };
  const sp = tr.filter(p => p.sp != null).map(p => p.sp);
  const speed = sp.length ? sp.reduce((a, b) => a + b, 0) / sp.length : Geo.distance(tr[0].lat, tr[0].lon, tr[tr.length - 1].lat, tr[tr.length - 1].lon) / ((tr[tr.length - 1].t - tr[0].t) / 1000);
  if (!(speed > 4)) return { err: 'El vehículo debe ir a más de 15 km/h en línea recta.' };
  const hd = tr.filter(p => p.hd != null && isFinite(p.hd)).map(p => p.hd);
  let az;
  if (hd.length >= 2) {
    let x = 0, y = 0; for (const h of hd) { x += Math.sin(h * Geo.D2R); y += Math.cos(h * Geo.D2R); }
    az = Geo.norm360(Math.atan2(x, y) * Geo.R2D);
    if (Math.max(...hd.map(h => Math.abs(signed(h - az)))) > 5) return { err: 'El rumbo del vehículo está cambiando: espera un tramo recto.' };
  } else {
    const a = tr[0], b = tr[tr.length - 1];
    if (Geo.distance(a.lat, a.lon, b.lat, b.lon) < 30) return { err: 'Falta recorrido: sigue avanzando en línea recta.' };
    az = Geo.bearing(a.lat, a.lon, b.lat, b.lon);
  }
  return { az, speed };
}
function anchorCourse() {
  const m = meanVec(1000, 'g');
  if (!m) return toast('Sin datos del giroscopio');
  const c = vehicleCourse();
  if (c.err) return toast(c.err, 3600);
  const raw = rawOf(m);
  S.anchor = { dAz: signed(c.az - raw.az), dEl: 0, name: 'rumbo del vehículo ' + nf(c.az, 0) + '°', t: Date.now() };
  if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
  closeSheet();
  toast('Rumbo anclado al camino (' + nf(c.az, 0) + '°). Ahora apunta al humo y fija (más preciso con el vehículo detenido).', 4200);
}
async function openCal() {
  openSheet('sh-cal'); renderCalCur();
  $('#calTitle').textContent = vehicle() ? 'Anclar el rumbo' : 'Calibrar';
  $('#vehBox').classList.toggle('hidden', !vehicle());
  $('#bOcho').classList.toggle('hidden', vehicle());
  const o = observer();
  renderSol(o);
  $('#calMas').ontoggle = () => {
    if (!$('#calMas').open) return;
    const m = makeMap('calMap'); if (!m) return;
    m.setView(o ? [o.lat, o.lon] : [-41.47, -72.94], 10); if (o) mk(m, o.lat, o.lon, '#d8f84a', 7, 'Tú');
    let pick = null;
    m.on('click', e => { $('#cLat').value = e.latlng.lat.toFixed(5); $('#cLon').value = e.latlng.lng.toFixed(5); if (pick) pick.remove(); pick = mk(m, e.latlng.lat, e.latlng.lng, '#ff5a1f', 7); });
    if (lmCache && lmCache.items) lmCache.items.slice(0, 25).forEach(x => mk(m, x.lat, x.lon, '#ff7a45', 4));
  };
  if ($('#calMas').open) $('#calMas').ontoggle();
  if (!o) { $('#calList').innerHTML = '<div class="empty">Esperando tu posición para buscar cerros cercanos.</div>'; return; }
  if (lmCache && Geo.distance(o.lat, o.lon, lmCache.lat, lmCache.lon) < 3000) return renderLandmarks(lmCache.items, o);
  $('#calList').innerHTML = '<div class="empty"><span class="spin"></span> Buscando volcanes y cerros…</div>';
  try {
    const items = await cerrosCerca(o);
    lmCache = { lat: o.lat, lon: o.lon, items };
    renderLandmarks(items, o);
  } catch (e) { $('#calList').innerHTML = '<div class="empty">No pude buscar cerros. Usa el sol, o marca un punto en Más opciones.</div>'; }
}
/* Cerros con cota guardados en el teléfono; fuera de esa cobertura se consultan en línea. */
async function cerrosCerca(o) {
  const item = (name, kind, lat, lon, ele) => ({ name, kind, lat, lon, ele, d: Geo.distance(o.lat, o.lon, lat, lon), b: Geo.bearing(o.lat, o.lon, lat, lon) });
  let items = [];
  try {
    const D = await Promise.race([refLoad(), espera(4000).then(() => { throw new Error('lento'); })]);
    for (const k of Refer.claves(o.lat, o.lon, 110000)) for (const p of (D.ref[k] && D.ref[k].p) || [])
      if (p[5] && (p[0] === 'vol' || (p[0] === 'cer' && p[5] >= 300))) items.push(item(p[4], p[0] === 'vol' ? 'volcano' : 'peak', p[2] / 1e5, p[1] / 1e5, p[5]));
    items = items.filter(x => x.d < (x.kind === 'volcano' ? 110000 : 60000));
  } catch (e) { items = []; }
  if (items.length) return items;
  const els = await overpass(`[out:json][timeout:25];(node(around:110000,${o.lat},${o.lon})[natural=volcano][name];node(around:60000,${o.lat},${o.lon})[natural=peak][name][ele];);out body 600;`);
  return els.map(e => item(e.tags.name, e.tags.natural, e.lat, e.lon, parseNum(e.tags.ele))).filter(x => x.kind === 'volcano' || x.ele >= 700);
}
function renderLandmarks(items, o) {
  const m = meanVec(350), c = m && correct(rawOf(m), o), h0 = (S.ground && isFinite(S.ground.h) ? S.ground.h : 50) + num('eye') + num('extra');
  const all = items.filter(x => !tooNear(o, x.d)).map(x => Object.assign({}, x, { ang: isFinite(x.ele) ? Geo.expectedElevation(h0, x.ele, x.d, num('k')) : -9 })).sort((a, b) => b.ang - a.ang);
  if (!all.length) { $('#calList').innerHTML = '<div class="empty">No encontré cerros con nombre cerca. Usa el sol, o marca un punto en Más opciones.</div>'; return; }
  const frente = c && isFinite(c.az) ? all.filter(x => Math.abs(signed(x.b - c.az)) <= 25).slice(0, 4) : [];
  const resto = all.filter(x => !frente.includes(x)).slice(0, 14), lista = frente.concat(resto);
  const row = (x, i) => '<button class="item" data-i="' + i + '"><div class="t"><b>' + esc(x.name) + '</b><span>' + (x.kind === 'volcano' ? 'Volcán' : 'Cerro') + (isFinite(x.ele) ? ' · ' + Math.round(x.ele) + ' m' : '') + '</span></div><div class="n">' + esc(km(x.d)) + '<br><span class="sub">' + esc(nf(x.b, 0)) + '° ' + esc(Geo.cardinal(x.b)) + '</span></div></button>';
  $('#calList').innerHTML = (frente.length ? '<div class="sub">Hacia donde apuntas</div>' + frente.map(row).join('') : '') + (resto.length ? '<div class="sub" style="margin-top:8px">' + (frente.length ? 'En otras direcciones' : 'Los que más se destacan') + '</div>' + resto.map((x, i) => row(x, i + frente.length)).join('') : '');
  $('#calList').querySelectorAll('.item').forEach(btn => btn.addEventListener('click', () => setTarget(lista[+btn.dataset.i])));
}
/* Sol y luna: se apunta al astro, el giroscopio guarda ese rumbo y la brújula se calibra al bajar el teléfono al horizonte,
   porque inclinada hacia arriba su error es otro. */
const ASTRO = { sol: { n: 'el sol', min: 3, max: 60 }, luna: { n: 'la luna', min: 3, max: 60 } };
function astroHoy(o) {
  const t = Date.now(), s = Sol.sol(t, o.lat, o.lon), l = Sol.luna(t, o.lat, o.lon);
  if (s.el >= ASTRO.sol.min && s.el <= ASTRO.sol.max) return { k: 'sol', p: s };
  if (s.el < 0 && l.el >= ASTRO.luna.min && l.el <= ASTRO.luna.max && l.ilum > 0.15) return { k: 'luna', p: l };
  for (let i = 1; i < 144; i++) { const x = Sol.sol(t + i * 6e5, o.lat, o.lon); if (x.el >= ASTRO.sol.min && x.el <= ASTRO.sol.max) return { espera: t + i * 6e5, alto: s.el > ASTRO.sol.max }; }
  return {};
}
function renderSol(o) {
  const a = o ? astroHoy(o) : {}, b = $('#bSol');
  b.disabled = !a.k; b.style.opacity = a.k ? '' : '.5';
  b.textContent = (vehicle() ? 'Anclar con ' : 'Calibrar con ') + (a.k ? ASTRO[a.k].n : 'el sol');
  const h = a.espera ? new Date(a.espera).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const fin = vehicle() ? '.' : '; después baja el teléfono al horizonte y listo.';
  $('#solInfo').textContent = !o ? 'Esperando tu posición.' : a.k === 'sol' ? 'Mira la pantalla, no el sol, y sin zoom. Toca, pon la mira en el sol y toca de nuevo' + fin : a.k ? 'Toca, pon la mira en la luna y toca de nuevo' + fin : a.espera ? (a.alto ? 'El sol está muy alto ahora. ' : 'El sol no está disponible ahora. ') + 'Sirve desde las ' + h + '.' : '';
  b.onclick = () => a.k && setAstro(a.k);
}
function setAstro(k) {
  S.target = { name: k === 'sol' ? 'Sol' : 'Luna', astro: k }; S.mode = 'cal'; S.astro = null;
  ajustaSensores();
  $('#bFix').textContent = vehicle() ? 'Anclar' : 'Calibrar'; $('#bFix').classList.add('cal'); $('#reticle').classList.add('cal');
  $('#guide').classList.remove('hidden'); $('#bCancel').classList.remove('hidden');
  $('#gName').textContent = 'Apunta a ' + ASTRO[k].n;
  $('#gInfo').textContent = k === 'sol' ? 'Mira la pantalla, no el sol. Sin zoom.' : 'Centra la mira y toca Calibrar';
  closeSheet();
}
const metaDe = o => { const t = S.target; if (t.astro) { const p = Sol[t.astro](Date.now(), o.lat, o.lon); return { az: p.az, el: p.el }; } return { az: Geo.bearing(o.lat, o.lon, t.lat, t.lon), el: t.expEl }; };
function calAstro(o) {
  const t = S.target, p = metaDe(o), n = ASTRO[t.astro].n, g = fresh('g') ? Geo.ventana(S.buf.g, S.tap && performance.now() - S.tap < 1500 ? S.tap : performance.now()) : null;
  if (!g) return toast('Tu teléfono no entrega giroscopio: calibra con un cerro.', 4200);
  if (g.spread > 1) return toast('El teléfono se mueve mucho. Sujétalo con las dos manos y vuelve a tocar.');
  const G = Geo.vecToAngles(g.v), el = G.el - (S.tilt ? S.tilt.b : 0);
  if (Math.abs(el - p.el) > LIM.incl) return toast('La mira no está en ' + n + ': difiere ' + nf(Math.abs(el - p.el), 1) + '° de altura. Céntrala y vuelve a tocar.', 4200);
  if (navigator.vibrate) navigator.vibrate(40);
  const dG = signed(p.az - G.az);
  if (vehicle()) { S.anchor = { dAz: dG, dEl: 0, name: n, t: Date.now() }; exitCal(); return toast('Rumbo anclado con ' + n + '. Ahora apunta al humo y fija.', 3600); }
  S.astro = { dG, n, t: Date.now(), d: [] };
  $('#bFix').disabled = true;
  $('#gName').textContent = 'Ahora baja el teléfono'; $('#gInfo').textContent = 'Apunta al horizonte y mantenlo quieto un par de segundos';
}
function pasoAstro(o) {
  const A = S.astro, m = meanVec(150), g = meanVec(150, 'g');
  $('#bFix').disabled = true;
  if (Date.now() - A.t > 30000) { exitCal(); return toast('No alcancé a calibrar. Repite: apunta, toca y baja el teléfono al horizonte.', 4200); }
  $('#gDelta').textContent = A.d.length ? Math.min(100, A.d.length * 5) + ' %' : 'Horizonte';
  if (!m || !g) return;
  const raw = rawOf(m), vaz = Geo.norm360(Geo.vecToAngles(g.v).az + A.dG);
  if (Math.abs(raw.el) > 12 || m.spread > 1) return;
  A.d.push(signed(vaz - raw.az));
  if (A.d.length < 20) return;
  const r = A.d[0], dAz = signed(r + A.d.reduce((s, x) => s + signed(x - r), 0) / A.d.length), dec = declHere(o), no = badCal(dAz - dec, null);
  if (no) { exitCal(); return toast('No calibré: la brújula difiere ' + nf(Math.abs(signed(dAz - dec)), 0) + '° de ' + A.n + '. Aléjate de metales y repite.', 5200); }
  S.cal = { dAz, dEl: S.cal ? S.cal.dEl || 0 : 0, name: A.n, az: vaz, t: Date.now(), dec, src: activeSrc() };
  store.set('visor.cal', S.cal);
  if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
  exitCal(); updStatus();
  toast('Calibrado con ' + A.n + ': sesgo de brújula ' + sg(signed(dAz - dec), 1) + '°', 4200);
}
async function setTarget(t) {
  const o = observer(); if (!o) return toast('Esperando posición GPS…');
  const cerca = tooNear(o, Geo.distance(o.lat, o.lon, t.lat, t.lon));
  if (cerca) return toast(cerca, 6500);
  S.target = { name: t.name, lat: t.lat, lon: t.lon, ele: t.ele, expEl: null };
  S.mode = 'cal';
  $('#bFix').textContent = vehicle() ? 'Anclar' : 'Calibrar'; $('#bFix').classList.add('cal'); $('#reticle').classList.add('cal');
  $('#guide').classList.remove('hidden'); $('#bCancel').classList.remove('hidden');
  $('#gName').textContent = t.name;
  const d = Geo.distance(o.lat, o.lon, t.lat, t.lon), az = Geo.bearing(o.lat, o.lon, t.lat, t.lon);
  $('#gInfo').textContent = 'Rumbo ' + nf(az, 1) + '° · ' + km(d) + ' · pon la mira en la cumbre';
  closeSheet();
  try {
    const g = await groundAt(o); let ht = t.ele;
    if (!isFinite(ht)) ht = (await elevAt(t.lat, t.lon)).h;
    if (isFinite(g.h) && isFinite(ht)) {
      S.target.expEl = Geo.expectedElevation(g.h + num('eye') + num('extra'), ht, d, num('k'));
      $('#gInfo').textContent = 'Rumbo ' + nf(az, 1) + '° · ángulo ' + sg(S.target.expEl, 1) + '° · ' + km(d);
    }
  } catch (e) { /* solo rumbo */ }
}
function exitCal() {
  S.mode = 'fix'; S.target = null; S.astro = null;
  $('#bFix').textContent = 'Fijar'; $('#bFix').classList.remove('cal'); $('#reticle').classList.remove('cal');
  $('#guide').classList.add('hidden'); $('#bCancel').classList.add('hidden');
}
function calibrate(o) {
  if (S.target && S.target.astro) return calAstro(o);
  const m = shot(1200), t = S.target;
  if (!m || !t) return toast('Sin datos de orientación');
  if (m.spread > 1) return toast('El teléfono se mueve mucho. Apóyalo y vuelve a intentar.');
  const raw = rawOf(m), trueAz = Geo.bearing(o.lat, o.lon, t.lat, t.lon);
  const dAz = signed(trueAz - raw.az), dEl = S.set.calEl && t.expEl != null ? t.expEl - raw.el : 0;
  const no = tooNear(o, Geo.distance(o.lat, o.lon, t.lat, t.lon)) || badCal(vehicle() ? null : dAz - declHere(o), t.expEl != null ? t.expEl - raw.el : null);
  if (no) return toast(no, 6500);
  if (vehicle()) {
    S.anchor = { dAz, dEl, name: t.name, t: Date.now() };
    if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
    exitCal();
    return toast('Rumbo anclado con ' + t.name + '. Ahora apunta al humo y fija.', 3600);
  }
  const dec = declHere(o);
  S.cal = { dAz, dEl, name: t.name, az: trueAz, t: Date.now(), dec, dist: Geo.distance(o.lat, o.lon, t.lat, t.lon), src: activeSrc() };
  store.set('visor.cal', S.cal);
  if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
  exitCal();
  toast('Calibrado con ' + t.name + ': sesgo de brújula ' + sg(signed(dAz - dec), 1) + '°' + (dEl ? ', inclinación ' + sg(dEl, 1) + '°' : ''), 4200);
}
function renderCalCur() {
  if (vehicle()) { $('#calCur').innerHTML = S.anchor ? '<div class="sector" style="border-color:var(--vest)"><b>Ancla actual: ' + esc(S.anchor.name) + '</b><div class="sub">hace ' + esc(ago(S.anchor.t)) + '. Re-ancla antes de cada medición si pasó más de un minuto.</div></div>' : ''; return; }
  const c = S.cal;
  $('#calCur').innerHTML = c ? '<div class="sector" style="border-color:var(--vest)"><b>Calibración actual: ' + esc(c.name) + '</b><div class="sub">' + esc(fmtT(c.t)) + ' · sesgo de brújula ' + esc(sg(signed(c.dAz - c.dec), 1)) + '° · inclinación ' + esc(sg(c.dEl || 0, 1)) + '°</div></div>' : '';
}
function renderCalInfo() {
  const c = S.cal;
  $('#calInfo').textContent = c ? 'Calibrado con ' + c.name + ' el ' + fmtT(c.t) + '. Corrección total de rumbo ' + sg(c.dAz, 1) + '° (declinación ' + sg(c.dec, 1) + '° y sesgo del sensor ' + sg(signed(c.dAz - c.dec), 1) + '°), inclinación ' + sg(c.dEl || 0, 1) + '°. Recalibra si cambias de lugar o de forma de sostener el teléfono.'
    : 'Sin calibrar: se usa solo la declinación magnética (' + sg(declHere(), 1) + '° en tu zona, modelo WMM2025). Calibrar con un hito suele bajar el error de rumbo de varios grados a menos de uno.';
}

/* ---------- Bitácora ---------- */
const sel = new Set();
function renderLog() {
  const box = $('#logList');
  if (!S.log.length) { box.innerHTML = '<div class="empty">Aún no hay visuales guardadas. Fija un punto y toca Guardar.</div>'; updCross(); return; }
  box.innerHTML = S.log.map(e => {
    if (e.type === 'cross') return '<div class="item"><span style="width:24px;text-align:center">✕</span><div class="t"><b>Cruce de rumbos</b><span>' + esc(fmtT(e.t)) + ' · ' + esc(ll(e.point.lat, e.point.lon)) + ' · ' + esc(nf(e.angle, 0)) + '°</span></div></div>';
    const s = e.rf ? e.rf.corto[0].toUpperCase() + e.rf.corto.slice(1) : e.sector && (e.sector.loc || e.sector.comuna) ? [e.sector.loc, e.sector.comuna].filter(Boolean).join(', ') : (e.hit ? ll(e.hit.lat, e.hit.lon) : 'Solo rumbo');
    return '<label class="item' + (sel.has(e.id) ? ' sel' : '') + '"><input type="checkbox" data-id="' + esc(e.id) + '"' + (sel.has(e.id) ? ' checked' : '') + '><div class="t"><b>' + esc(s) + '</b><span>' + esc(fmtT(e.t)) + ' · desde ' + esc(ll(e.obs.lat, e.obs.lon)) + '</span></div><div class="n">' + esc(nf(e.az, 1)) + '°<br><span class="sub">' + (e.hit ? esc(km(e.hit.d)) : '—') + '</span></div></label>';
  }).join('');
  box.querySelectorAll('input[type=checkbox]').forEach(c => c.addEventListener('change', () => { c.checked ? sel.add(c.dataset.id) : sel.delete(c.dataset.id); c.closest('.item').classList.toggle('sel', c.checked); updCross(); }));
  updCross();
}
function updCross() { $('#lCross').disabled = sel.size !== 2; $('#lCross').textContent = sel.size === 2 ? 'Cruzar rumbos' : 'Marca 2 para cruzar'; }
function doCross() {
  const [a, b] = [...sel].map(id => S.log.find(x => x.id === id));
  if (!a || !b) return;
  const base = Geo.distance(a.obs.lat, a.obs.lon, b.obs.lat, b.obs.lon);
  const c = Geo.crossBearings({ lat: a.obs.lat, lon: a.obs.lon, az: a.az }, { lat: b.obs.lat, lon: b.obs.lon, az: b.az });
  const out = $('#crossOut');
  if (base < 200) { out.innerHTML = '<div class="warnbox">Las dos visuales se tomaron casi desde el mismo lugar (' + esc(km(base)) + ' de separación). Para cruzar rumbos necesitas puntos de observación distintos.</div>'; return; }
  if (!c) { out.innerHTML = '<div class="warnbox">Los rumbos no se cruzan hacia adelante: son casi paralelos o apuntan en sentidos opuestos.</div>'; return; }
  const sa = num('sigAz') * Geo.D2R, sinA = Math.max(0.05, Math.sin(c.angle * Geo.D2R));
  const err = Math.hypot(c.d1 * sa, c.d2 * sa) / sinA;
  const cross = { type: 'cross', id: 'x' + Date.now().toString(36), t: Date.now(), point: { lat: c.lat, lon: c.lon }, angle: c.angle, err, from: [a.id, b.id] };
  let h = '<div class="sector"><div class="sub">Cruce de rumbos</div><div class="big">' + esc(Geo.toDMS(c.lat, 'N', 'S')) + '<br>' + esc(Geo.toDMS(c.lon, 'E', 'W')) + '</div><div class="sub" style="font-size:16px">' + esc(ll(c.lat, c.lon)) + '</div><div class="utm">UTM ' + esc(utmStr(c.lat, c.lon)) + '</div>';
  h += '<div class="sub" style="margin-top:6px">Ángulo de cruce ' + esc(nf(c.angle, 0)) + '° · a ' + esc(km(c.d1)) + ' y ' + esc(km(c.d2)) + ' de cada observador · error aprox. ±' + esc(km(err)) + '</div></div>';
  if (c.angle < 25 || c.angle > 155) h += '<div class="warnbox">Cruce muy cerrado: un grado de error mueve mucho el punto. Busca una visual más perpendicular.</div>';
  h += '<div class="map" id="crossMap" style="height:260px"></div><div class="actions" style="margin-top:0"><button class="btn" id="xCopy">Copiar</button><button class="btn lime" id="xSave">Guardar cruce</button></div>';
  out.innerHTML = h;
  const txt = 'CRUCE DE RUMBOS ' + fmtT(cross.t) + '\nPunto: ' + dms(c.lat, c.lon) + '\nDecimal: ' + ll(c.lat, c.lon) + '\nUTM ' + utmStr(c.lat, c.lon) + '\nÁngulo de cruce ' + nf(c.angle, 0) + '° · error aprox. ±' + km(err) +
    '\nVisual 1: ' + ll(a.obs.lat, a.obs.lon) + ' rumbo ' + nf(a.az, 1) + '°\nVisual 2: ' + ll(b.obs.lat, b.obs.lon) + ' rumbo ' + nf(b.az, 1) + '°\nMapa: https://www.google.com/maps/search/?api=1&query=' + c.lat.toFixed(5) + ',' + c.lon.toFixed(5);
  $('#xCopy').onclick = () => copyText(txt, 'Cruce copiado');
  $('#xSave').onclick = () => { S.log.unshift(cross); saveLog(); renderLog(); toast('Cruce guardado'); };
  setTimeout(() => {
    const m = makeMap('crossMap'); if (!m) return;
    const pts = [];
    for (const [e, d] of [[a, c.d1], [b, c.d2]]) {
      const end = Geo.destination(e.obs.lat, e.obs.lon, e.az, d * 1.25);
      L.polyline([[e.obs.lat, e.obs.lon], end], { color: '#ff5a1f', weight: 2.5 }).addTo(m);
      mk(m, e.obs.lat, e.obs.lon, '#d8f84a', 6); pts.push([e.obs.lat, e.obs.lon], end);
    }
    L.circle([c.lat, c.lon], { radius: err, color: '#ff5a1f', weight: 1, fillOpacity: 0.2 }).addTo(m);
    mk(m, c.lat, c.lon, '#ff5a1f', 8, 'Cruce', 'left');
    const fit = () => { m.invalidateSize(); m.fitBounds(L.latLngBounds(pts), { padding: [30, 30] }); };
    fit(); setTimeout(fit, 250);
  }, 60);
}
function kml() {
  const x = s => esc(s);
  const pm = (name, desc, geom, style) => '<Placemark><name>' + x(name) + '</name><description>' + x(desc) + '</description><styleUrl>#' + style + '</styleUrl>' + geom + '</Placemark>';
  const pt = (lat, lon) => '<Point><coordinates>' + lon.toFixed(6) + ',' + lat.toFixed(6) + ',0</coordinates></Point>';
  const line = arr => '<LineString><tessellate>1</tessellate><coordinates>' + arr.map(p => p[1].toFixed(6) + ',' + p[0].toFixed(6) + ',0').join(' ') + '</coordinates></LineString>';
  const poly = arr => '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + arr.concat([arr[0]]).map(p => p[1].toFixed(6) + ',' + p[0].toFixed(6) + ',0').join(' ') + '</coordinates></LinearRing></outerBoundaryIs></Polygon>';
  let body = '';
  for (const e of S.log) {
    if (e.type === 'cross') { body += '<Folder><name>' + x('Cruce ' + fmtT(e.t)) + '</name>' + pm('Cruce de rumbos', 'Ángulo ' + nf(e.angle, 0) + '° · error aprox. ' + km(e.err), pt(e.point.lat, e.point.lon), 'hit') + '</Folder>'; continue; }
    const r = Object.assign({}, e);
    const end = Geo.destination(e.obs.lat, e.obs.lon, e.az, e.hit ? e.hit.d : (e.maxD || 30000));
    let f = pm('Observador', fmtT(e.t), pt(e.obs.lat, e.obs.lon), 'obs') + pm('Rumbo ' + nf(e.az, 1) + '°', '', line([[e.obs.lat, e.obs.lon], end]), 'ray');
    if (e.hit) f += pm('Punto estimado', report(r), pt(e.hit.lat, e.hit.lon), 'hit');
    if (e.poly) f += pm('Zona estimada', '', poly(e.poly), 'zone');
    body += '<Folder><name>' + x('Visual ' + fmtT(e.t)) + '</name>' + f + '</Folder>';
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Avistamientos</name>' +
    '<Style id="obs"><IconStyle><color>ff4af8d8</color><scale>0.9</scale></IconStyle></Style>' +
    '<Style id="hit"><IconStyle><color>ff1f5aff</color><scale>1.2</scale></IconStyle></Style>' +
    '<Style id="ray"><LineStyle><color>ff1f5aff</color><width>2</width></LineStyle></Style>' +
    '<Style id="zone"><LineStyle><color>ff1f5aff</color><width>1</width></LineStyle><PolyStyle><color>551f5aff</color></PolyStyle></Style>' +
    body + '</Document></kml>';
}
function downloadKml() {
  if (!S.log.length) return toast('La bitácora está vacía');
  const blob = new Blob([kml()], { type: 'application/vnd.google-earth.kml+xml' });
  const a = document.createElement('a'), d = new Date();
  a.href = URL.createObjectURL(blob);
  a.download = 'avistamientos_' + d.toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.kml';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('KML descargado');
}
function csv() {
  const rows = [['fecha', 'obs_lat', 'obs_lon', 'rumbo', 'angulo', 'est_lat', 'est_lon', 'dist_m', 'cota_m', 'sector']];
  for (const e of S.log) {
    if (e.type === 'cross') { rows.push([new Date(e.t).toISOString(), '', '', '', '', e.point.lat.toFixed(6), e.point.lon.toFixed(6), '', '', 'cruce ' + Math.round(e.angle) + '°']); continue; }
    rows.push([new Date(e.t).toISOString(), e.obs.lat.toFixed(6), e.obs.lon.toFixed(6), e.az.toFixed(1), e.el.toFixed(2), e.hit ? e.hit.lat.toFixed(6) : '', e.hit ? e.hit.lon.toFixed(6) : '', e.hit ? Math.round(e.hit.d) : '', e.hit ? Math.round(e.hit.h) : '', e.rf ? e.rf.radio : e.sector ? [e.sector.loc, e.sector.comuna].filter(Boolean).join(' / ') : '']);
  }
  return rows.map(r => r.map(v => /[;,"\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
}
let delArm = 0;
function delMarked() {
  if (!sel.size) return toast('Marca las visuales que quieres borrar');
  if (Date.now() - delArm > 3000) { delArm = Date.now(); $('#lDel').textContent = 'Toca otra vez para borrar ' + sel.size; setTimeout(() => { $('#lDel').textContent = 'Borrar marcados'; }, 3000); return; }
  S.log = S.log.filter(e => !sel.has(e.id)); sel.clear(); saveLog(); renderLog(); $('#crossOut').innerHTML = ''; $('#lDel').textContent = 'Borrar marcados'; delArm = 0;
}

/* ---------- Ajustes ---------- */
const BINDS = [['sRumbo', 'rumbo'], ['sSrc', 'src'], ['sEye', 'eye'], ['sExtra', 'extra'], ['sHMan', 'hMan'], ['sFLat', 'fLat'], ['sFLon', 'fLon'], ['sRange', 'range'], ['sSigAz', 'sigAz'], ['sSigEl', 'sigEl'], ['sK', 'k'], ['sZone', 'zone']];
const CHECKS = [['sManH', 'manH'], ['sFixed', 'fixed'], ['sCalEl', 'calEl'], ['sAutoDl', 'autoDl']];
function fillSet() {
  renderTilt();
  BINDS.forEach(([id, k]) => { $('#' + id).value = S.set[k]; });
  CHECKS.forEach(([id, k]) => { $('#' + id).checked = !!S.set[k]; });
  $('#rowHMan').classList.toggle('hidden', !S.set.manH);
  $('#rowFixed').classList.toggle('hidden', !S.set.fixed);
  renderCalInfo(); renderDiag();
}
function renderDiag() {
  const o = observer();
  const lines = [
    'Versión ' + VERSION,
    'Orientación en uso: ' + SRC_NAME[activeSrc()] + (S.relative ? ' (el navegador solo da orientación relativa)' : ''),
    'Cámara: ' + (S.camErr ? 'no disponible (' + S.camErr + ')' : S.started ? 'activa' : 'sin iniciar'),
    'Posición: ' + (o ? ll(o.lat, o.lon) + (o.fixed ? ' (fija)' : ' ±' + Math.round(o.acc) + ' m') : (S.gpsErr || 'esperando')),
    'Declinación WMM2025: ' + sg(declHere(o), 2) + '°',
    'Terreno: ' + S.demSrc,
    'Terreno guardado automáticamente: ' + (!S.set.autoDl ? 'desactivado' : preAt ? 'radio ' + Math.round(preAt.r / 1000) + ' km alrededor de ' + ll(preAt.lat, preAt.lon) + ' (' + fmtT(preAt.t) + ')' : 'pendiente (necesita señal y GPS)'),
    'Referencias sin señal: ' + (RF.ok ? 'listas (' + RF.ok + ')' : 'pendientes, ábrela una vez con señal'),
    'Red vial descargada: ' + (VL.idx ? VL.idx.regions.map(g => g.name).join(', ') + ' (' + VL.idx.cells.length + ' celdas, ' + VL.idx.date.slice(0, 10) + ')' : 'no disponible, se consulta en línea'),
    'Modo app: ' + (matchMedia('(display-mode: standalone)').matches ? 'instalada' : 'navegador') + (navigator.serviceWorker && navigator.serviceWorker.controller ? ' · disponible sin señal' : '')
  ];
  $('#diag').innerHTML = lines.map(esc).join('<br>');
}
BINDS.forEach(([id, k]) => $('#' + id).addEventListener('change', e => {
  const el = e.target, v = el.value;
  S.set[k] = el.type === 'number' ? (isFinite(parseNum(v)) ? parseNum(v) : (k === 'hMan' ? '' : DEF[k])) : v;
  saveSet();
  if (['fLat', 'fLon', 'hMan'].includes(k)) updGround(true);
  if (k === 'rumbo') setRumboMode(v);
}));
CHECKS.forEach(([id, k]) => $('#' + id).addEventListener('change', e => { S.set[k] = e.target.checked; saveSet(); fillSet(); updGround(true); }));
$('#sHere').addEventListener('click', () => {
  if (!S.pos) return toast('Aún no hay posición GPS');
  S.set.fLat = S.pos.lat.toFixed(6); S.set.fLon = S.pos.lon.toFixed(6); saveSet(); fillSet(); updGround(true); toast('Posición fijada');
});
$('#mGo').addEventListener('click', () => {
  const az = parseNum($('#mAz').value), el = parseNum($('#mEl').value);
  if (!isFinite(az) || !isFinite(el)) return toast('Ingresa rumbo y ángulo');
  fix({ az, el });
});
$('#calClear').addEventListener('click', () => { setCurva(null); S.vuelta = null; S.cal = null; store.set('visor.cal', null); renderCalInfo(); toast('Calibración borrada'); });
$('#dlDem').addEventListener('click', async () => {
  const o = observer(); if (!o) return toast('Esperando posición GPS…');
  const r = Math.min(60, Math.max(5, parseNum($('#sRad').value) || 25)) * 1000;
  const bar = $('#dlBar'), msg = $('#dlMsg'); bar.classList.remove('hidden');
  const { total, fail } = await warmAll(demTilesAround(o.lat, o.lon, r), (d, t) => { bar.firstElementChild.style.width = (d / t * 100) + '%'; msg.textContent = d + ' de ' + t + ' teselas'; });
  let roads = 0;
  try { const idx = await vialIndex(); if (idx) { const ks = vialKeys(idx, o.lat, o.lon, r); await Promise.all(ks.map(k => vialCell(idx, k).catch(() => { }))); roads = ks.length; } } catch (e) { }
  msg.textContent = (fail ? 'Listo, pero ' + fail + ' teselas de terreno fallaron. Reintenta con mejor señal.' : 'Terreno descargado: ' + total + ' teselas, radio ' + Math.round(r / 1000) + ' km.') + (roads ? ' Red vial: ' + roads + ' celdas.' : '');
  if (!fail) preAt = { lat: o.lat, lon: o.lon, t: Date.now(), r };
});
let installEv = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; $('#bInstall').classList.remove('hidden'); });
$('#bInstall').addEventListener('click', async () => { if (!installEv) return; installEv.prompt(); await installEv.userChoice.catch(() => { }); installEv = null; $('#bInstall').classList.add('hidden'); });

/* ---------- Calibrar brújula: el 8 y la prueba de vuelta completa ---------- */
const OCHO_DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
  .concat([[1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1]].map(v => v.map(x => x / Math.sqrt(3))));
const OCHO = { on: false, bins: new Set(), t0: 0, need: 5, test: null };
function ochoUp(e) {
  if (!OCHO.on || e.beta == null || e.gamma == null) return;
  const b = e.beta * Geo.D2R, g = e.gamma * Geo.D2R, u = [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
  let bi = -1, bd = 0.7;
  OCHO_DIRS.forEach((d, i) => { const c = d[0] * u[0] + d[1] * u[1] + d[2] * u[2]; if (c > bd) { bd = c; bi = i; } });
  if (bi >= 0) OCHO.bins.add(bi);
}
function ochoStart() {
  addEventListener('deviceorientation', ochoUp);
  OCHO.on = true; OCHO.bins = new Set(); OCHO.t0 = Date.now();
  $('#ochoGo').disabled = true; $('#ochoRes').innerHTML = '';
  $('#ochoMsg').textContent = 'Muévelo como quieras: de frente, de lado, boca arriba y boca abajo.';
  const iv = setInterval(() => {
    const p = Math.min(1, OCHO.bins.size / OCHO.need), tp = Math.min(1, (Date.now() - OCHO.t0) / 6000);
    $('#ochoBar').style.width = Math.round(Math.min(p, tp) * 100) + '%';
    if ((p >= 1 && tp >= 1) || (OCHO.bins.size >= 3 && Date.now() - OCHO.t0 > 15000)) {
      clearInterval(iv); OCHO.on = false; removeEventListener('deviceorientation', ochoUp); $('#ochoGo').disabled = false; $('#ochoGo').textContent = 'Repetir';
      if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
      setCurva(null); S.vuelta = null;
      $('#ochoMsg').textContent = 'Listo. Ahora toca Probar y corregir: una vuelta de ida y otra de regreso.';
      if (S.cal) $('#ochoRes').innerHTML = '<div class="warnbox">Tienes una calibración con hito anterior al 8. Como la brújula pudo cambiar, conviene repetirla. <button class="btn sm" id="ochoClr" style="margin-top:8px">Borrar la calibración anterior</button></div>';
      if ($('#ochoClr')) $('#ochoClr').onclick = () => { S.cal = null; store.set('visor.cal', null); $('#ochoRes').innerHTML = ''; toast('Calibración anterior borrada'); updStatus(); };
    } else if (Date.now() - OCHO.t0 > 30000) {
      clearInterval(iv); OCHO.on = false; removeEventListener('deviceorientation', ochoUp); $('#ochoGo').disabled = false;
      $('#ochoMsg').textContent = 'Se movió poco. Repite girándolo de lado y boca abajo.';
    }
  }, 150);
}
function ochoTest() {
  const absK = fresh('q') ? 'q' : fresh('e') ? 'e' : null;
  if (!absK) return toast('Tu navegador no está entregando brújula');
  if (!fresh('g')) return toast('Falta el giroscopio para hacer la prueba');
  const T = OCHO.test = { pares: [], u: 0, lejos: 0, g: null, t0: Date.now(), vuelve: false };
  $('#ochoTest').disabled = true;
  $('#ochoMsg').textContent = 'Sostén el teléfono vertical, apuntando al horizonte, y da una vuelta completa sobre ti mismo, despacio (unos 15 segundos).';
  $('#ochoBar').style.width = '0%'; $('#ochoRes').innerHTML = '';
  const iv = setInterval(() => {
    const a = meanVec(150, absK), g = meanVec(150, 'g');
    if (a && g) {
      const A = Geo.vecToAngles(a.v), G = Geo.vecToAngles(g.v);
      if (Math.abs(A.el) < 35) {
        if (T.g != null) T.u += signed(G.az - T.g);
        T.g = G.az; T.lejos = Math.max(T.lejos, Math.abs(T.u));
        T.pares.push({ t: performance.now() / 1000, az: A.az, g: G.az });
      }
    }
    if (!T.vuelve && T.lejos >= 360) {
      T.vuelve = true;
      if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
      $('#ochoMsg').textContent = 'Bien. Ahora devuélvete girando hacia el otro lado, igual de despacio, hasta donde empezaste.';
    }
    $('#ochoBar').style.width = Math.round(Math.max(0, Math.min(1, T.vuelve ? 1 - Math.abs(T.u) / T.lejos / 2 : T.lejos / 720)) * 100) + '%';
    const done = T.vuelve && Math.abs(T.u) < 15, late = Date.now() - T.t0 > 90000;
    if (!done && !late) return;
    clearInterval(iv); $('#ochoTest').disabled = false; OCHO.test = null;
    if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
    ochoResultado(done ? T.pares : null);
  }, 100);
}
function ochoResultado(pares) {
  const muestra = (cls, txt) => { $('#ochoRes').innerHTML = '<div class="sector" style="border-color:' + (cls === 'ok' ? 'var(--vest)' : cls === 'mid' ? 'var(--warn)' : 'var(--bad)') + '"><b>' + esc(txt) + '</b></div>'; };
  let c = null;
  if (pares) try { c = Desvio.curva(pares); } catch (e) { c = null; }
  if (!c || typeof c.error !== 'number') { $('#ochoMsg').textContent = 'La vuelta quedó incompleta. Repítela: 360° hacia un lado y de regreso.'; return; }
  $('#ochoMsg').textContent = 'Vuelta de ida y regreso completa.';
  S.vuelta = null;
  if (!c.suficiente || c.amp > LIM.curvaAmp) {
    const v = c.suficiente ? c.amp : c.cruda;
    S.vuelta = { mala: v, t: Date.now() };
    setCurva(null);
    return muestra('bad', 'Brújula no confiable: varía ±' + nf(v, 1) + '° al girar' + (c.amp > LIM.curvaAmp ? '' : ' y de forma irregular') + '. No se corrigió. Aléjate de vehículos y metales, saca la funda con imán, muévelo en todas direcciones y repite; o usa el modo vehículo con ancla.');
  }
  if (c.amp < 1.5) { setCurva(null); return muestra('ok', 'Brújula bien: varía ±' + nf(c.amp, 1) + '° al girar. No necesita corrección. Calibra con un hito para quitar lo que queda.'); }
  const o = observer();
  setCurva({ B: c.B, C: c.C, D: c.D, E: c.E, amp: c.amp, err: c.error, t: Date.now(), lat: o ? o.lat : null, lon: o ? o.lon : null });
  muestra('ok', 'Corregida: la brújula se desviaba hasta ±' + nf(c.amp, 1) + '° según el rumbo y queda en unos ±' + nf(Math.max(0.5, c.error), 1) + '°. Vale 2 horas y hasta 500 m de aquí. ' + (S.cal ? 'Tu calibración con hito se ajustó.' : 'Ahora calibra con un hito.'));
}
function openOcho() {
  openSheet('sh-ocho');
  $('#ochoGo').textContent = 'Empezar'; $('#ochoGo').disabled = false; $('#ochoBar').style.width = '0%';
  ajustaSensores();
}
$('#bOcho').addEventListener('click', openOcho);
$('#bOcho2').addEventListener('click', openOcho);
$('#ochoGo').addEventListener('click', ochoStart);
$('#ochoTest').addEventListener('click', ochoTest);

/* ---------- Inclinación: visuales recíprocas entre dos marcas (A a B y B a A) ---------- */
let tilt1 = null;
function renderTilt() {
  $('#tiltInfo').textContent = S.tilt ? 'Corrección activa: el sensor marcaba ' + sg(S.tilt.b, 2) + '° de más (medido el ' + fmtT(S.tilt.t) + ').' : 'Sin corrección de inclinación.';
  $('#tilt2').disabled = tilt1 == null;
}
function tiltRead() {
  const m = meanVec(1500);
  if (!m) { toast('Sin datos de orientación'); return null; }
  if (m.spread > 0.5) { toast('El teléfono se mueve: apóyalo en la marca'); return null; }
  const r = Geo.vecToAngles(m.v);
  if (Math.abs(r.el) > 10) { toast('Las marcas quedan muy desniveladas: usa dos casi a la misma altura'); return null; }
  return r;
}
$('#tilt1').addEventListener('click', () => { const e = tiltRead(); if (e == null) return; tilt1 = e; renderTilt(); toast('De A a B: ' + sg(e.el, 2) + '°. Ahora anda a la marca B, apunta a la A y toca Medir 2.', 4200); });
$('#tilt2').addEventListener('click', () => {
  const e = tiltRead(); if (e == null || tilt1 == null) return;
  const b = (tilt1.el + e.el) / 2, desn = (tilt1.el - e.el) / 2, giro = Math.abs(signed(e.az - tilt1.az));
  if (giro < 140) return toast('Medir 2 debe apuntar en sentido contrario a Medir 1 (giraste ' + nf(giro, 0) + '°). Apunta de B hacia A.', 5200);
  if (Math.abs(b) > LIM.tilt) { tilt1 = null; renderTilt(); return toast('No la guardé: daría ' + sg(b, 1) + '°, más que el error de un sensor. Repite apoyando la cámara en cada marca.', 5200); }
  S.tilt = { b, t: Date.now(), desn, m: 'reciproca' }; store.set('visor.tilt', S.tilt); tilt1 = null; renderTilt();
  /* La corrección vertical de un hito ya incluía este error: se deja solo la del clinómetro. */
  if (S.cal && S.cal.dEl) { S.cal.dEl = 0; store.set('visor.cal', S.cal); }
  if (S.anchor && S.anchor.dEl) S.anchor.dEl = 0;
  toast('Listo: el sensor marcaba ' + sg(b, 2) + '° de más (desnivel entre marcas ' + sg(desn, 2) + '°). Corregido.', 4600);
});
$('#tiltClr').addEventListener('click', () => { clearTilt(); tilt1 = null; renderTilt(); toast('Corrección de inclinación borrada'); });

/* ---------- Arranque ---------- */
$('#bFix').addEventListener('pointerdown', () => { S.tap = performance.now(); });
$('#bFix').addEventListener('click', () => fix());
$('#bCal').addEventListener('click', openCal);
$('#bCancel').addEventListener('click', exitCal);
$('#bCourse').addEventListener('click', anchorCourse);
$('#sMode').addEventListener('click', () => {
  setRumboMode(vehicle() ? 'brujula' : 'vehiculo');
  toast(vehicle() ? 'Modo vehículo: usa el giroscopio. Ancla el rumbo con un hito o con el camino antes de medir.' : 'Modo brújula: usa el magnetómetro. Mide fuera del vehículo.', 4200);
});
$('#bLog').addEventListener('click', () => { openSheet('sh-log'); $('#crossOut').innerHTML = ''; renderLog(); });
$('#bSet').addEventListener('click', () => { fillSet(); openSheet('sh-set'); });
$('#lCross').addEventListener('click', doCross);
$('#lKml').addEventListener('click', downloadKml);
$('#lCsv').addEventListener('click', () => S.log.length ? copyText(csv(), 'CSV copiado') : toast('La bitácora está vacía'));
$('#lDel').addEventListener('click', delMarked);
$('#cUse').addEventListener('click', () => {
  const la = parseNum($('#cLat').value), lo = parseNum($('#cLon').value), el = parseNum($('#cEle').value);
  if (!isFinite(la) || !isFinite(lo)) return toast('Marca el punto en el mapa o escribe sus coordenadas');
  setTarget({ name: 'Hito propio', lat: la, lon: lo, ele: isFinite(el) ? el : NaN });
});
$('#bStart').addEventListener('click', async () => {
  try { if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission(); } catch (e) { }
  S.started = true;
  $('#start').classList.add('hidden');
  startOrientation(); startGPS(); camara(); wake(); ultUso = Date.now();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  if (S.avisoInicio) toast(S.avisoInicio, 7000);
  if (S.set.fixed) updGround(true);
});
$('#bCalTxt').textContent = vehicle() ? 'Anclar' : 'Calibrar';
setInterval(tick, 100);
setInterval(miraPausa, 5000);
$('#pausa').addEventListener('click', () => pausar(false));
ochoAnima();
setInterval(() => { if (!document.hidden && !S.pausa) updStatus(); }, 1000);
updStatus();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { });

/* ---------- Actualización automática ---------- */
let updBusy = false;
async function checkUpdate(manual) {
  if (updBusy) return;
  try {
    const r = await ft('version.json?t=' + Date.now(), 8000, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const v = String((await r.json()).version || '');
    if (!v || v === VERSION) { if (manual) toast('Ya tienes la última versión (' + VERSION + ')'); return; }
    let tried = null; try { tried = sessionStorage.getItem('visor.upd'); } catch (e) { }
    if (!S.started && tried !== v) return applyUpdate(v);
    $('#updTxt').textContent = 'Versión ' + v + ' disponible';
    $('#upd').classList.remove('hidden');
  } catch (e) { if (manual) toast('Sin conexión para buscar actualizaciones'); }
}
async function applyUpdate(v) {
  updBusy = true;
  try { sessionStorage.setItem('visor.upd', v || ''); } catch (e) { }
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) {
      await reg.update();
      const w = reg.installing || reg.waiting;
      if (w) await new Promise(res => { const t = setTimeout(res, 4000); navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); res(); }, { once: true }); });
    }
  } catch (e) { }
  location.reload();
}
$('#updGo').addEventListener('click', () => applyUpdate($('#updTxt').textContent.replace(/\D+([\d.]+).*/, '$1')));
$('#updX').addEventListener('click', () => $('#upd').classList.add('hidden'));
$('#bUpd').addEventListener('click', () => checkUpdate(true));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
setInterval(checkUpdate, 10 * 60 * 1000);
checkUpdate();
/* Los paquetes se piden cuando el service worker ya controla la página, para que queden guardados desde la primera vez. */
(async () => {
  const sw = navigator.serviceWorker;
  if (sw && !sw.controller) await Promise.race([new Promise(r => sw.addEventListener('controllerchange', r, { once: true })), espera(8000)]);
  vialIndex(); refLoad().catch(() => { });
})();
addEventListener('online', () => refLoad().catch(() => { }));
window.__visor = { S, Geo, SENS, pausar, uso: t => { ultUso = t; }, astroHoy, cerrosCerca, RF, refLoad, refLocal, enrich, DEM, autoPrefetch, fix, compute, castRay, report, kml, vialidad, compareTruth };
}
