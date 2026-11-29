/* Visor de avistamiento: interfaz, sensores, terreno, mapa y bitácora. */
{
'use strict';
const VERSION = '1.13.0';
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
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
};
const DEF = { eye: 1.6, extra: 0, range: 30, sigAz: 2, sigEl: 0.5, k: 0.13, zone: 'auto', manH: false, hMan: '', fixed: false, fLat: '', fLon: '', calEl: true, base: 'topo', src: 'auto', rumbo: 'brujula', autoDl: true };
const S = {
  set: Object.assign({}, DEF, store.get('visor.set', {})), cal: store.get('visor.cal', null), log: store.get('visor.log', []), tilt: store.get('visor.tilt', null),
  pos: null, buf: { q: [], e: [], g: [] }, lastT: { q: 0, e: 0, g: 0 }, anchor: null, track: [], src: '', evOn: false, qOn: false, mode: 'fix', target: null, ground: null, groundAt: null,
  last: null, demSrc: '—', camErr: null, gpsErr: null, started: false
};
const num = k => { const v = parseNum(S.set[k]); return isFinite(v) ? v : DEF[k]; };
const saveSet = () => store.set('visor.set', S.set);
const saveLog = () => store.set('visor.log', S.log);

let toastT;
function toast(msg, ms = 2800) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }

/* ---------- Hojas con botón atrás de Android ---------- */
let openId = null;
function openSheet(id) {
  if (openId === id) return;
  if (openId) $('#' + openId).classList.remove('open'); else history.pushState({ sheet: id }, '');
  openId = id; $('#' + id).classList.add('open');
}
function closeSheet(fromPop) {
  if (!openId) return;
  $('#' + openId).classList.remove('open'); openId = null;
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
      const r = await fetch(this.url(z, x, y), { mode: 'cors' });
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
      const r = await fetch(u);
      if (!r.ok) throw new Error('Servicio de elevación no disponible (' + r.status + ')');
      const j = await r.json();
      out.push(...j.elevation.map(h => h == null ? NaN : Math.max(0, h)));
    }
    return out;
  }
};
/* Guarda teselas en el teléfono (service worker) sin decodificarlas, para usarlas sin señal. */
DEM.warm = function (x, y) { return fetch(this.url(this.z, x, y), { mode: 'cors' }).then(r => r.ok).catch(() => false); };
function demTilesAround(lat, lon, r) {
  const n1 = Geo.destination(lat, lon, 0, r), s1 = Geo.destination(lat, lon, 180, r), e1 = Geo.destination(lat, lon, 90, r), w1 = Geo.destination(lat, lon, 270, r);
  const [x0, y0] = Geo.tileXY(n1[0], w1[1], DEM.z), [x1, y1] = Geo.tileXY(s1[0], e1[1], DEM.z), list = [];
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) for (let y = Math.floor(y0); y <= Math.floor(y1); y++) list.push([x, y]);
  return list;
}
async function warmAll(list, onStep) {
  let done = 0, fail = 0; const total = list.length, q = list.slice();
  const worker = async () => { while (q.length) { const [x, y] = q.shift(); if (!(await DEM.warm(x, y))) fail++; done++; if (onStep) onStep(done, total); } };
  await Promise.all([1, 2, 3, 4].map(worker));
  return { total, fail };
}
/* Precarga automática: con señal, guarda el terreno y la red vial alrededor (radio = alcance) cada vez que te mueves 5 km. */
let preAt = null, preBusy = false;
async function autoPrefetch() {
  if (!S.set.autoDl || preBusy || navigator.onLine === false) return;
  const o = observer(); if (!o) return;
  if (preAt && Geo.distance(o.lat, o.lon, preAt.lat, preAt.lon) < 5000) return;
  preBusy = true;
  try {
    const r = Math.min(40, Math.max(10, num('range'))) * 1000;
    const { fail } = await warmAll(demTilesAround(o.lat, o.lon, r));
    try { const idx = await vialIndex(); if (idx) await Promise.all(vialKeys(idx, o.lat, o.lon, r).map(k => vialCell(idx, k).catch(() => { }))); } catch (e) { }
    if (!fail) { preAt = { lat: o.lat, lon: o.lon, t: Date.now(), r }; S.preAt = preAt; }
  } finally { preBusy = false; }
}
addEventListener('online', () => { preAt = null; autoPrefetch(); });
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
  b.push({ t, v }); S.lastT[k] = t;
  while (b.length && t - b[0].t > 1600) b.shift();
}
const fresh = k => performance.now() - S.lastT[k] < 900;
/* Ángulos del eje de la cámara, con el error del sensor de inclinación descontado (calibración tipo clinómetro). */
function rawOf(m) { const r = Geo.vecToAngles(m.v); if (S.tilt && isFinite(S.tilt.b)) r.el -= S.tilt.b; return r; }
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
  const xs = S.buf[k].filter(s => now - s.t <= ms);
  if (!xs.length) return null;
  let x = 0, y = 0, z = 0;
  for (const s of xs) { x += s.v[0]; y += s.v[1]; z += s.v[2]; }
  const n = Math.hypot(x, y, z) || 1, m = [x / n, y / n, z / n];
  let sp = 0;
  for (const s of xs) sp += Math.acos(Math.min(1, s.v[0] * m[0] + s.v[1] * m[1] + s.v[2] * m[2]));
  return { v: m, spread: sp / xs.length * Geo.R2D, n: xs.length };
}
function startOrientation() {
  const h = e => {
    if (e.alpha == null && e.webkitCompassHeading == null) return;
    const a = e.webkitCompassHeading != null ? 360 - e.webkitCompassHeading : e.alpha;
    pushVec(Geo.camFromEuler(a, e.beta, e.gamma), 'e');
  };
  if ('ondeviceorientationabsolute' in window) { addEventListener('deviceorientationabsolute', h); S.evOn = 'deviceorientationabsolute'; }
  else { addEventListener('deviceorientation', e => { if (e.absolute || e.webkitCompassHeading != null) h(e); else S.relative = true; }); S.evOn = 'deviceorientation'; }
  /* Giroscopio sin magnetómetro: inmune al metal del vehículo, rumbo relativo que se ancla a una referencia. */
  addEventListener('deviceorientation', e => { if (!e.absolute && e.alpha != null && !S.gq) pushVec(Geo.camFromEuler(e.alpha, e.beta, e.gamma), 'g'); });
  if ('RelativeOrientationSensor' in window) {
    try {
      const r = new RelativeOrientationSensor({ frequency: 30, referenceFrame: 'device' });
      r.addEventListener('reading', () => { if (!S.gq) { S.gq = true; S.buf.g = []; } pushVec(Geo.camFromQuat(r.quaternion), 'g'); });
      r.addEventListener('error', () => { try { r.stop(); } catch (e) { } });
      r.start();
    } catch (e) { /* sin sensor relativo */ }
  }
  if ('AbsoluteOrientationSensor' in window) {
    try {
      const s = new AbsoluteOrientationSensor({ frequency: 30, referenceFrame: 'device' });
      s.addEventListener('reading', () => { S.qOn = true; pushVec(Geo.camFromQuat(s.quaternion), 'q'); });
      s.addEventListener('error', ev => { S.qErr = (ev.error && ev.error.name) || 'error'; try { s.stop(); } catch (e) { } });
      s.start();
    } catch (e) { S.qErr = e.name || 'no disponible'; }
  } else S.qErr = 'no disponible';
}
async function startCamera() {
  try {
    const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    const v = $('#cam'); v.srcObject = st; await v.play().catch(() => { });
    const tr = st.getVideoTracks()[0], cap = tr.getCapabilities ? tr.getCapabilities() : {};
    if (cap.zoom && cap.zoom.max > cap.zoom.min) {
      const z = $('#zoom');
      z.min = cap.zoom.min; z.max = Math.min(cap.zoom.max, 10); z.step = cap.zoom.step || 0.1; z.value = tr.getSettings().zoom || cap.zoom.min;
      $('#zoomwrap').classList.remove('hidden');
      z.addEventListener('input', () => tr.applyConstraints({ advanced: [{ zoom: +z.value }] }).catch(() => { }));
    }
  } catch (e) {
    S.camErr = e.name || 'error';
    $('#cam').classList.add('hidden'); $('#nocam').classList.remove('hidden');
  }
}
function startGPS() {
  if (!navigator.geolocation) { S.gpsErr = 'Sin GPS en este navegador'; return; }
  navigator.geolocation.watchPosition(p => {
    const c = p.coords;
    S.pos = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, t: Date.now() }; S.gpsErr = null;
    S.track.push({ t: Date.now(), lat: c.latitude, lon: c.longitude, hd: c.heading, sp: c.speed });
    while (S.track.length && Date.now() - S.track[0].t > 8000) S.track.shift();
    updGround();
    autoPrefetch();
  }, e => { S.gpsErr = e.code === 1 ? 'Permiso de ubicación denegado' : 'Sin señal GPS'; }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
}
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
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.started) wake(); });

const declHere = o => { o = o || observer(); return Geo.declination(window.DECL, o ? o.lat : -41.47, o ? o.lon : -72.94, Geo.decimalYear(new Date())); };
const calOk = () => !vehicle() && S.cal && (!S.cal.src || S.cal.src === activeSrc());
const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 90 ? s + ' s' : Math.round(s / 60) + ' min'; };
function correct(raw, o) {
  if (vehicle()) return S.anchor ? { az: Geo.norm360(raw.az + S.anchor.dAz), el: raw.el + (S.anchor.dEl || 0), how: 'anchor' } : null;
  if (calOk()) return { az: Geo.norm360(raw.az + S.cal.dAz), el: raw.el + (S.cal.dEl || 0), how: 'cal' };
  const dec = declHere(o);
  return { az: Geo.norm360(raw.az + dec), el: raw.el, how: 'decl', dec };
}
const zoneFor = lon => S.set.zone === 'auto' ? undefined : +S.set.zone;
const utmStr = (lat, lon) => { const u = Geo.toUTM(lat, lon, zoneFor(lon)); return u.zone + u.hemi + ' ' + Math.round(u.e) + ' E ' + Math.round(u.n) + ' N'; };

/* ---------- HUD ---------- */
function chip(el, cls, text) { el.className = 'chip ' + cls; el.innerHTML = '<i></i>' + esc(text); }
function tick() {
  const m = meanVec(350), o = observer();
  if (m) {
    const raw = rawOf(m), c = correct(raw, o) || { az: NaN, el: raw.el };
    $('#az').textContent = isFinite(c.az) ? nf(c.az, 1) + '°' : '—';
    $('#card').textContent = isFinite(c.az) ? Geo.cardinal(c.az) : (vehicle() ? 'ancla' : '');
    $('#el').textContent = sg(c.el, 1) + '°';
    const sp = m.spread;
    chip($('#stab'), sp < 0.35 ? 'ok' : sp < 1 ? 'mid' : 'bad', (sp < 0.35 ? 'Estable ' : sp < 1 ? 'Casi ' : 'Moviendo ') + '±' + nf(sp, 1) + '°');
    if (S.mode === 'cal' && S.target && o) {
      const tAz = Geo.bearing(o.lat, o.lon, S.target.lat, S.target.lon), dA = signed(tAz - c.az);
      let s = !isFinite(c.az) ? 'Mira la cumbre' : Math.abs(dA) < 0.4 ? 'Rumbo ✓' : (dA > 0 ? 'Gira → ' : '← Gira ') + nf(Math.abs(dA), 1) + '°';
      if (S.target.expEl != null && S.set.calEl) { const dE = S.target.expEl - c.el; s += Math.abs(dE) < 0.3 ? ' · Altura ✓' : (dE > 0 ? ' · Sube ' : ' · Baja ') + nf(Math.abs(dE), 1) + '°'; }
      $('#gDelta').textContent = s;
    }
  } else {
    $('#az').textContent = '—'; $('#el').textContent = '—'; $('#card').textContent = '';
    chip($('#stab'), 'bad', S.relative ? 'Sin brújula' : 'Sin sensor');
  }
  const vUn = vehicle() && !S.anchor && S.mode !== 'cal';
  if (vUn) {
    $('#bFix').textContent = 'Anclar'; $('#bFix').classList.add('cal'); $('#bFix').disabled = !m;
    const c = vehicleCourse();
    $('#guide').classList.remove('hidden');
    $('#gName').textContent = 'Primero ancla el rumbo';
    $('#gDelta').textContent = c.err ? 'Vehículo detenido' : 'Camino ' + nf(c.az, 0) + '° ' + Geo.cardinal(c.az) + ' · ' + Math.round(c.speed * 3.6) + ' km/h ✓';
    $('#gInfo').textContent = c.err ? 'Avanza recto a más de 15 km/h y apunta al centro del camino, o toca Anclar para usar un hito.' : 'Apunta la mira al centro del camino, lejos, y toca Anclar.';
    S.vUnShown = true;
  } else {
    if (S.vUnShown) { S.vUnShown = false; if (S.mode !== 'cal') { $('#guide').classList.add('hidden'); $('#bFix').textContent = 'Fijar'; $('#bFix').classList.remove('cal'); } }
    $('#bFix').disabled = !(m && o);
  }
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
  chip($('#sMode'), vehicle() ? 'ok' : '', vehicle() ? 'Modo vehículo' : 'Modo brújula');
  if (S.set.fixed && o && o.fixed) chip($('#sGps'), 'ok', 'Posición fija');
  else if (S.pos) chip($('#sGps'), S.pos.acc <= 15 ? 'ok' : S.pos.acc <= 40 ? 'mid' : 'bad', 'GPS ±' + Math.round(S.pos.acc) + ' m');
  else chip($('#sGps'), S.gpsErr ? 'bad' : '', S.gpsErr || 'GPS…');
  if (S.ground && isFinite(S.ground.h)) chip($('#sAlt'), S.ground.src === 'GPS' ? 'mid' : 'ok', 'Cota ' + Math.round(S.ground.h) + ' m');
  else chip($('#sAlt'), '', 'Cota…');
  if (vehicle()) {
    const age = S.anchor ? (Date.now() - S.anchor.t) / 1000 : Infinity;
    chip($('#sCal'), age < 90 ? 'ok' : age < 300 ? 'mid' : 'bad', S.anchor ? 'Vehículo · anclado hace ' + ago(S.anchor.t) : 'Vehículo · sin anclar');
  }
  else if (S.cal && !calOk()) chip($('#sCal'), 'mid', 'Calibración de otra fuente');
  else if (S.cal) {
    const age = (Date.now() - S.cal.t) / 3.6e6;
    chip($('#sCal'), age < 8 ? 'ok' : 'mid', age < 8 ? 'Calibrado' : 'Calibración antigua');
  } else chip($('#sCal'), 'mid', 'Sin calibrar · decl. ' + nf(declHere(o), 1) + '°');
}

/* ---------- Fijar y calcular ---------- */
async function fix(manual) {
  if (!manual && vehicle() && !S.anchor && S.mode !== 'cal') {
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
    const m = meanVec(1000);
    if (!m) return toast('Sin datos de orientación');
    c = correct(rawOf(m), o); spread = m.spread;
    if (!c) return toast('Primero ancla el rumbo (botón Anclar)');
    if (navigator.vibrate) navigator.vibrate(40);
  }
  const res = { id: Date.now().toString(36), t: Date.now(), obs: { lat: o.lat, lon: o.lon, acc: o.acc }, az: c.az, el: c.el, how: c.how, dec: c.dec ?? null, calName: c.calName !== undefined ? c.calName : c.how === 'cal' ? S.cal.name : c.how === 'anchor' ? S.anchor.name : null, anchorAge: c.anchorAge !== undefined ? c.anchorAge : c.how === 'anchor' ? Date.now() - S.anchor.t : null, spread, clino: !!(manual && manual.keep), tiltB: !manual && S.tilt ? S.tilt.b : null };
  S.last = res;
  $('#resBody').innerHTML = '<p class="note"><span class="spin"></span> Trazando la línea de vista sobre el terreno…</p>';
  openSheet('sh-result');
  try { await compute(res); } catch (e) { res.err = e.message || String(e); }
  if (S.last !== res) return;
  renderResult(res);
  if (res.hit) enrich(res).then(() => { if (S.last === res) renderSector(res); });
}
async function compute(res) {
  const o = res.obs, g = await groundAt(o);
  if (!isFinite(g.h)) throw new Error('No pude obtener la cota de tu posición. Revisa la conexión o usa cota manual en Ajustes.');
  res.ground = g.h; res.gSrc = g.src;
  res.h0 = g.h + num('eye') + num('extra');
  const sa = num('sigAz'), se = num('sigEl'), k = num('k'), maxD = Math.max(1, num('range')) * 1000;
  res.k = k; res.maxD = maxD; res.sigAz = sa; res.sigEl = se;
  const center = await castRay(o, res.h0, res.az, res.el, maxD, k);
  res.demSrc = center.src;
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
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1&accept-language=es`);
  if (!r.ok) throw new Error('nominatim');
  const j = await r.json(), a = j.address || {};
  return {
    loc: a.hamlet || a.village || a.isolated_dwelling || a.farm || a.locality || a.neighbourhood || a.suburb || a.quarter || '',
    comuna: a.municipality || a.city || a.town || a.county || '', region: a.state || '', display: j.display_name || ''
  };
}
async function overpass(q) {
  const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }) });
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
  try { const r = await fetch('data/vial/index.json', { cache: 'no-cache' }); VL.idx = r.ok ? await r.json() : null; } catch (e) { VL.idx = null; }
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
  if (!VL.cells.has(k)) VL.cells.set(k, fetch('data/vial/c/' + k + '.json?v=' + idx.v).then(r => r.ok ? r.json() : null).then(j => {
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
  let j = await (await fetch(VIAL_URL + '?' + new URLSearchParams(q))).json();
  if (j.error) { delete q.maxAllowableOffset; j = await (await fetch(VIAL_URL + '?' + new URLSearchParams(q))).json(); }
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
async function enrich(res) {
  const [a, b, v] = await Promise.allSettled([nominatim(res.hit.lat, res.hit.lon), osmRefs(res.hit.lat, res.hit.lon), vialidad(res.hit.lat, res.hit.lon)]);
  if (a.status === 'fulfilled') res.sector = a.value;
  if (b.status === 'fulfilled' && b.value) res.ref = b.value;
  res.road = (v.status === 'fulfilled' && v.value) ? v.value : (res.ref && res.ref.road) || null;
  res.secErr = a.status !== 'fulfilled' && b.status !== 'fulfilled' && !res.road;
  const e = S.log.find(x => x.id === res.id);
  if (e) { e.sector = res.sector; e.ref = res.ref; e.road = res.road; saveLog(); }
}
const placeLbl = r => r.name + ' (' + (PLACE[r.place] || r.place) + ')';
const refLine = r => km(r.d) + ' al ' + r.dir + ' de ' + placeLbl(r);
const roadKm = r => r.name + (r.km != null ? ', km ' + nf(r.km, 1) : r.kmNear != null ? ', cerca del km ' + nf(r.kmNear, 0) : '');
const roadPos = r => (r.side ? km(r.d) + ' al ' + r.side + ' de la ruta' : 'Sobre la ruta') + ', del lado de la ' + (r.doble ? 'calzada' : 'pista') + ' que va ' + (r.toward ? 'hacia ' + r.toward + ' (' + r.dirCard + ')' : r.dirCard ? 'hacia el ' + r.dirCard : 'en sentido ' + (r.sentido || '—'));
const roadLine = r => roadKm(r) + '. ' + roadPos(r);
const dms = (lat, lon) => Geo.toDMS(lat, 'N', 'S') + ' ' + Geo.toDMS(lon, 'E', 'W');
const sectorName = s => s ? [s.loc, s.comuna && s.comuna !== s.loc ? 'comuna de ' + s.comuna : (s.comuna && !s.loc ? 'comuna de ' + s.comuna : '')].filter(Boolean).join(', ') : '';
function renderSector(res) {
  const box = $('#secBox'); if (!box) return;
  if (res.secErr) { box.innerHTML = '<span class="sub">Sin conexión para buscar el sector. Las coordenadas siguen siendo válidas.</span>'; return; }
  const s = res.sector || {}, rows = [];
  const sec = sectorName(s);
  rows.push(['Sector', (sec || 'Sin nombre') + (s.region ? '. ' + s.region : '')]);
  if (res.ref && res.ref.near) rows.push(['Desde ' + res.ref.near.name, km(res.ref.near.d) + ' al ' + res.ref.near.dir + ' (' + (PLACE[res.ref.near.place] || res.ref.near.place) + ')']);
  if (res.ref && res.ref.major) rows.push(['Desde ' + res.ref.major.name, km(res.ref.major.d) + ' al ' + res.ref.major.dir + ' (' + (PLACE[res.ref.major.place] || res.ref.major.place) + ')']);
  if (res.road) {
    rows.push(['Ruta', roadKm(res.road)]);
    rows.push(['Posición', roadPos(res.road)]);
    if (res.road.desc) rows.push(['Tramo', res.road.desc]);
  }
  box.innerHTML = '<dl class="refs">' + rows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' +
    (res.road ? '<div class="sub" style="margin-top:6px">Ruta y km: ' + esc(res.road.src || 'OpenStreetMap') + '. Distancias medidas desde el punto estimado.</div>' : '');
}
function howText(res) { return howBase(res) + (res.clino ? '; ángulo vertical leído con clinómetro' : res.tiltB ? '; inclinación corregida ' + sg(-res.tiltB, 2) + '°' : ''); }
function howBase(res) {
  if (res.how === 'cal') return 'calibrado con ' + res.calName;
  if (res.how === 'anchor') return 'giroscopio anclado con ' + res.calName + ' (' + Math.round((res.anchorAge || 0) / 1000) + ' s antes)';
  if (res.how === 'manual') return 'rumbo ingresado a mano';
  return 'sin calibrar, declinación ' + sg(res.dec ?? 0, 1) + '°';
}
function report(res) {
  const out = ['AVISTAMIENTO ' + fmtT(res.t)];
  out.push('Observador: ' + dms(res.obs.lat, res.obs.lon) + ' (' + ll(res.obs.lat, res.obs.lon) + ') · UTM ' + utmStr(res.obs.lat, res.obs.lon) + (res.ground != null ? ' · cota ' + Math.round(res.ground) + ' m' : ''));
  out.push('Rumbo ' + nf(res.az, 1) + '° (' + Geo.cardinal(res.az) + ') · Ángulo ' + sg(res.el, 1) + '°');
  if (res.hit) {
    out.push((res.hit.kind === 'horizonte' ? 'Punto de referencia (horizonte; el foco puede estar detrás): ' : 'Punto estimado: ') + dms(res.hit.lat, res.hit.lon));
    out.push('Decimal: ' + ll(res.hit.lat, res.hit.lon));
    out.push('UTM ' + utmStr(res.hit.lat, res.hit.lon) + ' · cota ' + Math.round(res.hit.h) + ' m');
    if (res.hit.kind === 'horizonte') out.push('Distancia al horizonte ' + km(res.hit.d) + (res.behind ? '; zona posible hasta ' + km(res.behind) : ''));
    else out.push('Distancia ' + km(res.hit.d) + (res.near != null ? ' (entre ' + km(res.near) + ' y ' + (res.far != null ? km(res.far) : km(res.farHz || res.maxD)) + ')' : ''));
    const sc = res.sector; if (sc && (sc.loc || sc.comuna)) out.push('Sector: ' + sectorName(sc) + (sc.region ? ', ' + sc.region : ''));
    if (res.ref) {
      if (res.ref.near) out.push('Ref.: a ' + refLine(res.ref.near));
      if (res.ref.major) out.push('Ref.: a ' + refLine(res.ref.major));
    }
    if (res.road) { out.push('Ruta: ' + roadKm(res.road)); out.push('Posición: ' + roadPos(res.road)); }
    out.push('Mapa: https://www.google.com/maps/search/?api=1&query=' + res.hit.lat.toFixed(5) + ',' + res.hit.lon.toFixed(5));
  } else out.push('Sin punto sobre el terreno: solo rumbo.');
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
  const e = { id: res.id, t: res.t, obs: res.obs, az: res.az, el: res.el, how: res.how, dec: res.dec, calName: res.calName, ground: res.ground, h0: res.h0, hit: res.hit || null, near: res.near ?? null, far: res.far ?? null, farHz: res.farHz ?? null, behind: res.behind ?? null, above: res.above ?? null, maxD: res.maxD, poly: res.poly || null, sector: res.sector || null, ref: res.ref || null, road: res.road || null };
  S.log.unshift(e); saveLog(); toast('Guardado en la bitácora');
}

/* ---------- Mapas ---------- */
const BASE = {
  topo: () => L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, subdomains: 'abc', attribution: '© OpenStreetMap · © OpenTopoMap (CC-BY-SA)' }),
  sat: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: 'Esri, Maxar, Earthstar Geographics' })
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
  const endD = res.hit ? (res.hit.kind === 'horizonte' ? (res.behind || res.hit.d + 500) : (res.far || res.farHz || res.maxD)) : Math.min(res.maxD, res.cover || res.maxD), end = Geo.destination(o.lat, o.lon, res.az, endD);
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
  else if (!res.hit && !(res.cover != null && res.cover < (res.maxD || 0) - 1)) h += '<div class="warnbox">La línea de vista no toca el terreno dentro de ' + esc(km(res.maxD || num('range') * 1000)) + '. Puede que apuntaras sobre el horizonte o a la columna en vez de su base. Igual puedes guardar el rumbo para cruzarlo con otra visual.</div>';
  const isHz = res.hit && res.hit.kind === 'horizonte';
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
  h += '<div class="actions"><button class="btn" id="rCopy">Copiar reporte</button><button class="btn" id="rShare">Compartir</button>';
  h += '<button class="btn lime" id="rSave">Guardar</button><button class="btn ghost" id="rNew">Nueva visual</button></div>';
  b.innerHTML = h;
  $('#rCopy').onclick = () => copyText(report(res), 'Reporte copiado');
  $('#rShare').onclick = () => shareText(report(res));
  $('#rSave').onclick = () => saveEntry(res);
  $('#rNew').onclick = () => closeSheet();
  if ($('#clGo')) $('#clGo').onclick = () => {
    const v = parseNum($('#clEl').value);
    if (!isFinite(v) || Math.abs(v) > 89) return toast('Escribe el ángulo del clinómetro en grados, por ejemplo −1,8');
    fix({ az: res.az, el: v, keep: { how: res.how, dec: res.dec, calName: res.calName, anchorAge: res.anchorAge } });
  };
  if ($('#rCmp')) $('#rCmp').onclick = () => {
    const m = maps.resMap; if (!m) return;
    $('#rCmp').textContent = 'Toca el punto real en el mapa…';
    toast('Toca en el mapa dónde está realmente el objetivo', 3000);
    m.once('click', e => { $('#rCmp').textContent = 'Comparar con otro punto'; compareTruth(res, e.latlng.lat, e.latlng.lng); });
  };
  $('#baseT').onclick = e => { S.set.base = S.set.base === 'topo' ? 'sat' : 'topo'; saveSet(); maps.resMap && maps.resMap.setBase(S.set.base); e.target.textContent = S.set.base === 'topo' ? 'Ver satélite' : 'Ver topográfico'; };
  if (res.hit && (res.sector || res.ref || res.road || res.secErr)) renderSector(res);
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
  const rows = [];
  if (res.hit) {
    const e = Geo.distance(res.hit.lat, res.hit.lon, lat, lon), along = res.hit.d - dT, lat2 = dT * Math.sin(eAz * Geo.D2R);
    rows.push(['Error del punto', km(e) + ' (' + Math.round(e / dT * 100) + '% de la distancia)']);
    rows.push(['A lo largo', along >= 0 ? km(along) + ' más lejos que el real' : km(-along) + ' más cerca que el real']);
    rows.push(['Hacia el lado', km(Math.abs(lat2)) + (eAz >= 0 ? ' a la derecha del real' : ' a la izquierda del real')]);
  }
  rows.push(['Rumbo', 'medido ' + nf(res.az, 1) + '°, real ' + nf(azT, 1) + '°: error ' + sg(eAz, 1) + '°']);
  if (eEl != null) rows.push(['Ángulo', 'medido ' + sg(res.el, 1) + '°, esperado ' + sg(expEl, 1) + '°: error ' + sg(eEl, 1) + '°']);
  rows.push(['Distancia real', km(dT) + (isFinite(hT) ? ', cota ' + Math.round(hT) + ' m' : '')]);
  box.innerHTML = '<div class="sector" style="border-color:var(--vest)"><dl class="refs">' + rows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' +
    (res.how === 'manual' ? '' : '<button class="btn lime sm" id="cmpCal" style="margin-top:12px;width:100%">Calibrar con este punto</button><p class="note" style="margin-bottom:0">Corrige el rumbo' + (S.set.calEl && eEl != null ? ' y el ángulo' : '') + ' para las próximas mediciones. Úsalo solo si estás seguro del punto real.</p>') + '</div>';
  if ($('#cmpCal')) $('#cmpCal').onclick = () => applyTruthCal(res, eAz, S.set.calEl ? eEl : null, dT);
}
function applyTruthCal(res, eAz, eEl, dist) {
  const dEl = eEl != null ? eEl : 0;
  if (res.how === 'anchor') {
    if (!S.anchor || !vehicle()) return toast('El ancla ya no está activa; vuelve a anclar y medir.');
    S.anchor.dAz -= eAz; S.anchor.dEl = (S.anchor.dEl || 0) - dEl; S.anchor.t = Date.now(); S.anchor.name = 'punto conocido';
  } else {
    const dec = res.dec ?? declHere(res.obs);
    const base = (res.how === 'cal' && S.cal) ? S.cal : { dAz: dec, dEl: 0 };
    S.cal = { dAz: base.dAz - eAz, dEl: (base.dEl || 0) - dEl, name: 'punto conocido', t: Date.now(), dec, dist, src: activeSrc() };
    store.set('visor.cal', S.cal);
  }
  if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
  toast('Calibrado con el punto conocido: rumbo ' + sg(-eAz, 1) + '°' + (dEl ? ', ángulo ' + sg(-dEl, 1) + '°' : '') + '. Vuelve a medir para comprobar.', 4200);
  updStatus();
}

/* ---------- Calibración ---------- */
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
  $('#calTitle').textContent = vehicle() ? 'Anclar el rumbo' : 'Calibrar con un hito';
  $('#vehBox').classList.toggle('hidden', !vehicle());
  $('#bOcho').classList.toggle('hidden', vehicle());
  $('#calIntro').classList.toggle('hidden', vehicle());
  const o = observer();
  setTimeout(() => {
    const m = makeMap('calMap'); if (!m) return;
    const c = o ? [o.lat, o.lon] : [-41.47, -72.94];
    m.setView(c, 10); if (o) mk(m, o.lat, o.lon, '#d8f84a', 7, 'Tú');
    let pick = null;
    m.on('click', e => { $('#cLat').value = e.latlng.lat.toFixed(5); $('#cLon').value = e.latlng.lng.toFixed(5); if (pick) pick.remove(); pick = mk(m, e.latlng.lat, e.latlng.lng, '#ff5a1f', 7); });
    if (lmCache && lmCache.items) lmCache.items.slice(0, 25).forEach(x => mk(m, x.lat, x.lon, '#ff7a45', 4));
    m.invalidateSize();
  }, 300);
  if (!o) { $('#calList').innerHTML = '<div class="empty">Esperando tu posición para buscar hitos cercanos.</div>'; return; }
  if (lmCache && Geo.distance(o.lat, o.lon, lmCache.lat, lmCache.lon) < 3000) return renderLandmarks(lmCache.items, o);
  $('#calList').innerHTML = '<div class="empty"><span class="spin"></span> Buscando volcanes y cerros…</div>';
  try {
    const els = await overpass(`[out:json][timeout:25];(node(around:110000,${o.lat},${o.lon})[natural=volcano][name];node(around:60000,${o.lat},${o.lon})[natural=peak][name][ele];);out body 600;`);
    const items = els.map(e => ({ name: e.tags.name, kind: e.tags.natural, lat: e.lat, lon: e.lon, ele: parseNum(e.tags.ele), d: Geo.distance(o.lat, o.lon, e.lat, e.lon), b: Geo.bearing(o.lat, o.lon, e.lat, e.lon) }))
      .filter(x => x.kind === 'volcano' || x.ele >= 700);
    lmCache = { lat: o.lat, lon: o.lon, items };
    renderLandmarks(items, o);
  } catch (e) { $('#calList').innerHTML = '<div class="empty">No pude buscar hitos (¿sin señal?). Usa el mapa o escribe las coordenadas.</div>'; }
}
function renderLandmarks(items, o) {
  const vol = items.filter(x => x.kind === 'volcano').sort((a, b) => a.d - b.d).slice(0, 15);
  const pk = items.filter(x => x.kind !== 'volcano').sort((a, b) => a.d - b.d).slice(0, 25);
  const row = (x, i) => '<button class="item" data-i="' + i + '"><div class="t"><b>' + esc(x.name) + '</b><span>' + (x.kind === 'volcano' ? 'Volcán' : 'Cerro') + (isFinite(x.ele) ? ' · ' + Math.round(x.ele) + ' m' : '') + '</span></div><div class="n">' + esc(km(x.d)) + '<br><span class="sub">' + esc(nf(x.b, 0)) + '° ' + esc(Geo.cardinal(x.b)) + '</span></div></button>';
  const all = vol.concat(pk);
  if (!all.length) { $('#calList').innerHTML = '<div class="empty">No encontré hitos con nombre cerca. Usa el mapa.</div>'; return; }
  $('#calList').innerHTML = (vol.length ? '<div class="sub">Volcanes</div>' + vol.map((x, i) => row(x, i)).join('') : '') + (pk.length ? '<div class="sub" style="margin-top:8px">Cerros</div>' + pk.map((x, i) => row(x, i + vol.length)).join('') : '');
  $('#calList').querySelectorAll('.item').forEach(btn => btn.addEventListener('click', () => setTarget(all[+btn.dataset.i])));
}
async function setTarget(t) {
  const o = observer(); if (!o) return toast('Esperando posición GPS…');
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
  S.mode = 'fix'; S.target = null;
  $('#bFix').textContent = 'Fijar'; $('#bFix').classList.remove('cal'); $('#reticle').classList.remove('cal');
  $('#guide').classList.add('hidden'); $('#bCancel').classList.add('hidden');
}
function calibrate(o) {
  const m = meanVec(1200), t = S.target;
  if (!m || !t) return toast('Sin datos de orientación');
  if (m.spread > 1) return toast('El teléfono se mueve mucho. Apóyalo y vuelve a intentar.');
  const raw = rawOf(m), trueAz = Geo.bearing(o.lat, o.lon, t.lat, t.lon);
  const dAz = signed(trueAz - raw.az), dEl = S.set.calEl && t.expEl != null ? t.expEl - raw.el : 0;
  if (vehicle()) {
    S.anchor = { dAz, dEl, name: t.name, t: Date.now() };
    if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
    exitCal();
    return toast('Rumbo anclado con ' + t.name + '. Ahora apunta al humo y fija.', 3600);
  }
  const dec = declHere(o);
  S.cal = { dAz, dEl, name: t.name, t: Date.now(), dec, dist: Geo.distance(o.lat, o.lon, t.lat, t.lon), src: activeSrc() };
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
    const s = e.sector && (e.sector.loc || e.sector.comuna) ? [e.sector.loc, e.sector.comuna].filter(Boolean).join(', ') : (e.hit ? ll(e.hit.lat, e.hit.lon) : 'Solo rumbo');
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
    rows.push([new Date(e.t).toISOString(), e.obs.lat.toFixed(6), e.obs.lon.toFixed(6), e.az.toFixed(1), e.el.toFixed(2), e.hit ? e.hit.lat.toFixed(6) : '', e.hit ? e.hit.lon.toFixed(6) : '', e.hit ? Math.round(e.hit.d) : '', e.hit ? Math.round(e.hit.h) : '', e.sector ? [e.sector.loc, e.sector.comuna].filter(Boolean).join(' / ') : '']);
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
$('#calClear').addEventListener('click', () => { S.cal = null; store.set('visor.cal', null); renderCalInfo(); toast('Calibración borrada'); });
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
const OCHO = { on: false, bins: new Set(), t0: 0, need: 8, test: null };
function ochoUp(e) {
  if (!OCHO.on || e.beta == null || e.gamma == null) return;
  const b = e.beta * Geo.D2R, g = e.gamma * Geo.D2R, u = [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
  let bi = -1, bd = 0.82;
  OCHO_DIRS.forEach((d, i) => { const c = d[0] * u[0] + d[1] * u[1] + d[2] * u[2]; if (c > bd) { bd = c; bi = i; } });
  if (bi >= 0) OCHO.bins.add(bi);
}
addEventListener('deviceorientation', ochoUp);
function ochoStart() {
  OCHO.on = true; OCHO.bins = new Set(); OCHO.t0 = Date.now();
  $('#ochoGo').disabled = true; $('#ochoRes').innerHTML = '';
  $('#ochoMsg').textContent = 'Dibuja el 8 en el aire y gira la muñeca: pantalla hacia ti, hacia arriba, hacia abajo y de lado.';
  const iv = setInterval(() => {
    const p = Math.min(1, OCHO.bins.size / OCHO.need), tp = Math.min(1, (Date.now() - OCHO.t0) / 8000);
    $('#ochoBar').style.width = Math.round(Math.min(p, tp) * 100) + '%';
    if (p >= 1 && tp >= 1) {
      clearInterval(iv); OCHO.on = false; $('#ochoGo').disabled = false; $('#ochoGo').textContent = 'Repetir el 8';
      if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
      $('#ochoMsg').textContent = 'Listo. Ahora toca Probar la brújula para ver si quedó bien.';
      if (S.cal) $('#ochoRes').innerHTML = '<div class="warnbox">Tienes una calibración con hito anterior al 8. Como la brújula pudo cambiar, conviene repetirla. <button class="btn sm" id="ochoClr" style="margin-top:8px">Borrar la calibración anterior</button></div>';
      if ($('#ochoClr')) $('#ochoClr').onclick = () => { S.cal = null; store.set('visor.cal', null); $('#ochoRes').innerHTML = ''; toast('Calibración anterior borrada'); updStatus(); };
    } else if (Date.now() - OCHO.t0 > 45000) {
      clearInterval(iv); OCHO.on = false; $('#ochoGo').disabled = false;
      $('#ochoMsg').textContent = 'No alcanzó a cubrir todas las posiciones. Repite el 8 girando más la muñeca.';
    }
  }, 150);
}
function ochoTest() {
  const absK = fresh('q') ? 'q' : fresh('e') ? 'e' : null;
  if (!absK) return toast('Tu navegador no está entregando brújula');
  if (!fresh('g')) return toast('Falta el giroscopio para hacer la prueba');
  const T = OCHO.test = { diffs: [], bins: new Set(), t0: Date.now(), ref: null };
  $('#ochoTest').disabled = true;
  $('#ochoMsg').textContent = 'Sostén el teléfono apuntando al horizonte y da una vuelta completa sobre ti mismo, despacio (unos 20 segundos).';
  $('#ochoBar').style.width = '0%'; $('#ochoRes').innerHTML = '';
  const iv = setInterval(() => {
    const a = meanVec(150, absK), g = meanVec(150, 'g');
    if (a && g) {
      const A = Geo.vecToAngles(a.v), G = Geo.vecToAngles(g.v);
      if (Math.abs(A.el) < 35) {
        const d = signed(A.az - G.az);
        if (T.ref == null) T.ref = d;
        T.diffs.push(signed(d - T.ref));
        T.bins.add(Math.floor(A.az / 10));
      }
    }
    $('#ochoBar').style.width = Math.round(Math.min(1, T.bins.size / 32) * 100) + '%';
    const done = T.bins.size >= 32, late = Date.now() - T.t0 > 60000;
    if (done || late) {
      clearInterval(iv); $('#ochoTest').disabled = false; OCHO.test = null;
      if (T.diffs.length < 20) { $('#ochoMsg').textContent = 'No alcancé a medir. Repite la vuelta apuntando al horizonte.'; return; }
      const mean = T.diffs.reduce((x, y) => x + y, 0) / T.diffs.length, dev = T.diffs.map(x => x - mean);
      const half = (Math.max(...dev) - Math.min(...dev)) / 2;
      const cls = half <= 3 ? 'ok' : half <= 8 ? 'mid' : 'bad';
      const txt = cls === 'ok' ? 'Brújula bien: varía ±' + nf(half, 1) + '° al girar. Calibra con un hito para corregir lo que queda.'
        : cls === 'mid' ? 'Regular: varía ±' + nf(half, 1) + '° al girar. Repite el 8 más lejos de metales, o usa el modo vehículo con ancla.'
        : 'Mala: varía ±' + nf(half, 1) + '° al girar. Hay interferencia (vehículo, estructura, funda con imán) o falta calibrar. Repite el 8 o usa el modo vehículo con ancla.';
      $('#ochoMsg').textContent = late && !done ? 'La vuelta quedó incompleta (' + T.bins.size * 10 + '°), el resultado es aproximado.' : 'Vuelta completa.';
      $('#ochoRes').innerHTML = '<div class="sector" style="border-color:' + (cls === 'ok' ? 'var(--vest)' : cls === 'mid' ? 'var(--warn)' : 'var(--bad)') + '"><b>' + esc(txt) + '</b></div>';
    }
  }, 100);
}
function openOcho() {
  openSheet('sh-ocho');
  $('#ochoGo').textContent = 'Empezar el 8'; $('#ochoGo').disabled = false; $('#ochoBar').style.width = '0%';
  try { if (matchMedia('(prefers-reduced-motion: reduce)').matches) $('#ochoArt').pauseAnimations(); } catch (e) { }
}
$('#bOcho').addEventListener('click', openOcho);
$('#bOcho2').addEventListener('click', openOcho);
$('#ochoGo').addEventListener('click', ochoStart);
$('#ochoTest').addEventListener('click', ochoTest);

/* ---------- Inclinación tipo clinómetro: dos lecturas opuestas sobre una mesa ---------- */
let tilt1 = null;
function renderTilt() {
  $('#tiltInfo').textContent = S.tilt ? 'Corrección activa: el sensor marcaba ' + sg(S.tilt.b, 2) + '° de más (medido el ' + fmtT(S.tilt.t) + ').' : 'Sin corrección de inclinación.';
  $('#tilt2').disabled = tilt1 == null;
}
function tiltRead() {
  const m = meanVec(1500);
  if (!m) { toast('Sin datos de orientación'); return null; }
  if (m.spread > 0.3) { toast('El teléfono se mueve: déjalo quieto sobre la mesa'); return null; }
  const el = Geo.vecToAngles(m.v).el;
  if (Math.abs(el) > 10) { toast('Para el teléfono vertical, con la cámara mirando hacia adelante'); return null; }
  return el;
}
$('#tilt1').addEventListener('click', () => { const e = tiltRead(); if (e == null) return; tilt1 = e; renderTilt(); toast('Lectura 1: ' + sg(e, 2) + '°. Ahora gíralo para que mire al lado contrario y toca Medir 2.', 4200); });
$('#tilt2').addEventListener('click', () => {
  const e = tiltRead(); if (e == null || tilt1 == null) return;
  const b = (tilt1 + e) / 2;
  S.tilt = { b, t: Date.now(), mesa: (tilt1 - e) / 2 }; store.set('visor.tilt', S.tilt); tilt1 = null; renderTilt();
  /* La corrección vertical de un hito ya incluía este error: se deja solo la del clinómetro. */
  if (S.cal && S.cal.dEl) { S.cal.dEl = 0; store.set('visor.cal', S.cal); }
  if (S.anchor && S.anchor.dEl) S.anchor.dEl = 0;
  toast('Listo: el sensor marcaba ' + sg(b, 2) + '° de más (la mesa tenía ' + sg(S.tilt.mesa, 2) + '°). Corregido.', 4600);
});
$('#tiltClr').addEventListener('click', () => { S.tilt = null; tilt1 = null; store.set('visor.tilt', null); renderTilt(); toast('Corrección de inclinación borrada'); });

/* ---------- Arranque ---------- */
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
  startOrientation(); startGPS(); startCamera(); wake();
  if (S.set.fixed) updGround(true);
});
$('#bCalTxt').textContent = vehicle() ? 'Anclar' : 'Calibrar';
setInterval(tick, 80);
setInterval(updStatus, 1000);
updStatus();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { });

/* ---------- Actualización automática ---------- */
let updBusy = false;
async function checkUpdate(manual) {
  if (updBusy) return;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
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
vialIndex();
window.__visor = { S, Geo, DEM, autoPrefetch, fix, compute, castRay, report, kml, vialidad, compareTruth };
}
