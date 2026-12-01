/* Geometría del visor: destinos, rumbos, UTM, declinación, rayo sobre terreno, cruce de rumbos. */
(function (root) {
  'use strict';
  const R = 6371008.8;
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const norm360 = a => ((a % 360) + 360) % 360;

  function destination(lat, lon, brg, d) {
    const p1 = lat * D2R, l1 = lon * D2R, t = brg * D2R, dl = d / R;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(dl) + Math.cos(p1) * Math.sin(dl) * Math.cos(t));
    const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(dl) * Math.cos(p1), Math.cos(dl) - Math.sin(p1) * Math.sin(p2));
    return [p2 * R2D, ((l2 * R2D + 540) % 360) - 180];
  }
  function distance(lat1, lon1, lat2, lon2) {
    const p1 = lat1 * D2R, p2 = lat2 * D2R, dp = p2 - p1, dl = (lon2 - lon1) * D2R;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  function bearing(lat1, lon1, lat2, lon2) {
    const p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lon2 - lon1) * D2R;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return norm360(Math.atan2(y, x) * R2D);
  }
  const ROSE = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const cardinal = b => ROSE[Math.round(norm360(b) / 22.5) % 16];

  /* Curvatura terrestre con refracción: cuánto "sube" un rayo horizontal sobre el terreno a distancia d. */
  const curvature = (d, k) => (1 - k) * d * d / (2 * R);
  const rayHeight = (h0, elDeg, d, k) => h0 + d * Math.tan(elDeg * D2R) + curvature(d, k);
  function expectedElevation(h0, ht, d, k) {
    return Math.atan2(ht - h0 - curvature(d, k), d) * R2D;
  }

  /* UTM WGS84 (Snyder). zone opcional para forzar huso. */
  function toUTM(lat, lon, zone) {
    const a = 6378137, f = 1 / 298.257223563, e2 = f * (2 - f), ep2 = e2 / (1 - e2), k0 = 0.9996;
    zone = zone || Math.floor((lon + 180) / 6) + 1;
    const l0 = ((zone - 1) * 6 - 180 + 3) * D2R;
    const p = lat * D2R, l = lon * D2R;
    const sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
    const N = a / Math.sqrt(1 - e2 * sp * sp), T = tp * tp, C = ep2 * cp * cp, A = cp * (l - l0);
    const e4 = e2 * e2, e6 = e4 * e2;
    const M = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * p
      - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * p)
      + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * p)
      - (35 * e6 / 3072) * Math.sin(6 * p));
    const x = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
    let y = k0 * (M + N * tp * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24
      + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
    if (lat < 0) y += 10000000;
    return { zone, hemi: lat < 0 ? 'S' : 'N', e: x, n: y };
  }
  function toDMS(v, pos, neg) {
    const s = v < 0 ? neg : pos; v = Math.abs(v);
    let d = Math.floor(v), m = Math.floor((v - d) * 60), sec = ((v - d) * 60 - m) * 60;
    if (sec >= 59.95) { sec = 0; m += 1; } if (m >= 60) { m = 0; d += 1; }
    return d + '°' + String(m).padStart(2, '0') + "'" + sec.toFixed(1).padStart(4, '0') + '" ' + s;
  }

  /* Declinación magnética (WMM2025) por interpolación bilineal en grilla de 1° y lineal en el tiempo. */
  function declination(grid, lat, lon, year) {
    if (!grid) return 0;
    const fi = (lat - grid.lat0) / grid.dlat, fj = (lon - grid.lon0) / grid.dlon;
    const i = Math.max(0, Math.min(grid.nlat - 2, Math.floor(fi))), j = Math.max(0, Math.min(grid.nlon - 2, Math.floor(fj)));
    const u = Math.max(0, Math.min(1, fi - i)), v = Math.max(0, Math.min(1, fj - j));
    const at = arr => {
      const g = (a, b) => arr[a * grid.nlon + b];
      return g(i, j) * (1 - u) * (1 - v) + g(i + 1, j) * u * (1 - v) + g(i, j + 1) * (1 - u) * v + g(i + 1, j + 1) * u * v;
    };
    const w = Math.max(0, Math.min(1.5, (year - grid.t0) / (grid.t1 - grid.t0)));
    return at(grid.d0) * (1 - w) + at(grid.d1) * w;
  }
  const decimalYear = (dt) => {
    const y = dt.getUTCFullYear(), s = Date.UTC(y, 0, 1), e = Date.UTC(y + 1, 0, 1);
    return y + (dt.getTime() - s) / (e - s);
  };

  /* Dirección de la cámara trasera (eje -Z del equipo) en marco Este-Norte-Arriba. */
  function camFromEuler(alpha, beta, gamma) {
    const a = alpha * D2R, b = beta * D2R, g = gamma * D2R;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
    return [-ca * sg - sa * sb * cg, -sa * sg + ca * sb * cg, -cb * cg];
  }
  function camFromQuat(q) {
    const [x, y, z, w] = q;
    return [-2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y))];
  }
  function vecToAngles(v) {
    const h = Math.hypot(v[0], v[1]);
    return { az: norm360(Math.atan2(v[0], v[1]) * R2D), el: Math.atan2(v[2], h) * R2D };
  }

  /* Perfil del terreno a lo largo de un rumbo: distancias y puntos de muestreo. */
  function profilePoints(lat, lon, az, maxD, step) {
    const pts = [];
    for (let d = 0; d <= maxD + 1e-6; d += step) pts.push({ d, p: destination(lat, lon, az, d) });
    return pts;
  }
  /* Primer cruce del rayo con el terreno. heights[i] corresponde a pts[i]. */
  function intersectProfile(pts, heights, h0, el, k, minD) {
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const d = pts[i].d, H = heights[i];
      if (!isFinite(H)) { prev = null; continue; }
      const diff = rayHeight(h0, el, d, k) - H;
      if (d >= minD && diff <= 0) {
        if (prev && prev.diff > 0) {
          const t = prev.diff / (prev.diff - diff);
          const dd = prev.d + t * (d - prev.d);
          return { d: dd, h: prev.H + t * (H - prev.H), i };
        }
        return { d, h: H, i };
      }
      prev = { d, H, diff };
    }
    return null;
  }

  /* Cruce de dos rumbos en plano local (válido para distancias de decenas de km). */
  function crossBearings(a, b) {
    const latm = (a.lat + b.lat) / 2, lonm = (a.lon + b.lon) / 2, c = Math.cos(latm * D2R);
    const P = o => [(o.lon - lonm) * D2R * R * c, (o.lat - latm) * D2R * R];
    const p1 = P(a), p2 = P(b);
    const u1 = [Math.sin(a.az * D2R), Math.cos(a.az * D2R)], u2 = [Math.sin(b.az * D2R), Math.cos(b.az * D2R)];
    const det = -u1[0] * u2[1] + u2[0] * u1[1];
    if (Math.abs(det) < 1e-6) return null;
    const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    const t1 = (-dx * u2[1] + u2[0] * dy) / det;
    const t2 = (u1[0] * dy - u1[1] * dx) / det;
    if (t1 <= 0 || t2 <= 0) return null;
    const x = p1[0] + t1 * u1[0], y = p1[1] + t1 * u1[1];
    let angle = Math.abs(a.az - b.az) % 360; if (angle > 180) angle = 360 - angle;
    return { lat: latm + y / (R * D2R), lon: lonm + x / (R * D2R * c), d1: t1, d2: t2, angle };
  }

  /* ---------- Ventana del disparo ---------- */
  /* buf: [{t, v}], tToque: momento en que el dedo tocó la pantalla. Crece hacia atrás desde 150 ms antes del toque mientras la mira siga quieta. */
  function ventana(buf, tToque, o) {
    o = Object.assign({ guarda: 150, minimo: 350, maximo: 1500, corta: 0.45 }, o);
    const t1 = tToque - o.guarda, xs = [];
    for (let i = 0; i < buf.length; i++) if (buf[i].t <= t1 && buf[i].t >= t1 - o.maximo) xs.push({ t: buf[i].t, v: buf[i].v, i });
    if (xs.length < 4) { for (let i = xs.length = 0; i < buf.length; i++) if (buf[i].t <= tToque + 30 && buf[i].t >= tToque - 1000) xs.push({ t: buf[i].t, v: buf[i].v, i }); }
    if (!xs.length) return null;
    const fin = xs[xs.length - 1].t, base = media(xs.filter(s => s.t >= fin - o.minimo)), lim = Math.max(o.corta, 3 * base.spread);
    let k = xs.length - 1, fuera = 0;
    for (let i = xs.length - 1; i >= 0; i--) {
      const d = angEntre(xs[i].v, base.v);
      if (fin - xs[i].t <= o.minimo) { k = i; continue; }
      if (d > lim) { if (++fuera >= 3) break; } else { fuera = 0; k = i; }
    }
    const usa = xs.slice(k), m = media(usa);
    return { v: m.v, spread: m.spread, n: usa.length, t0: usa[0].t, t1: fin, i: usa[usa.length - 1].i };
  }
  const angEntre = (a, b) => { const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; return Math.atan2(Math.hypot(...c), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * R2D; };
  /* Media direccional robusta, pesada por el tiempo que duró cada lectura. */
  function media(xs) {
    const w = xs.map((s, i) => { const a = i ? s.t - xs[i - 1].t : 33, b = i < xs.length - 1 ? xs[i + 1].t - s.t : 33; return Math.min(200, Math.max(1, (a + b) / 2)); });
    let r = xs.map(() => 1), m = [0, 0, 0], sp = 0;
    for (let it = 0; it < 4; it++) {
      let x = 0, y = 0, z = 0;
      xs.forEach((s, i) => { const k = w[i] * r[i]; x += k * s.v[0]; y += k * s.v[1]; z += k * s.v[2]; });
      const n = Math.hypot(x, y, z) || 1; m = [x / n, y / n, z / n];
      const d = xs.map(s => angEntre(s.v, m)), o = d.slice().sort((p, q) => p - q), md = o[o.length >> 1] || 1e-6;
      sp = d.reduce((p, q) => p + q, 0) / d.length;
      r = d.map(v => v <= 2 * md ? 1 : 2 * md / v);
    }
    return { v: m, spread: sp, n: xs.length };
  }

  /* Teselas Terrarium (Mapzen/AWS). */
  function tileXY(lat, lon, z) {
    const n = 2 ** z, la = lat * D2R;
    return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2 * n];
  }
  const terrarium = (r, g, b) => r * 256 + g + b / 256 - 32768;

  const Geo = { R, D2R, R2D, norm360, destination, distance, bearing, cardinal, curvature, rayHeight, expectedElevation,
    toUTM, toDMS, declination, decimalYear, camFromEuler, camFromQuat, vecToAngles, profilePoints, intersectProfile,
    crossBearings, tileXY, terrarium, ventana };
  if (typeof module !== 'undefined' && module.exports) module.exports = Geo; else root.Geo = Geo;
})(typeof window !== 'undefined' ? window : globalThis);
