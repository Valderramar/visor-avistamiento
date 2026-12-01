/* Sol y luna sin red: azimut y altura para calibrar el rumbo. Meeus, Astronomical Algorithms, cap. 25 y 47. */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI, n360 = a => ((a % 360) + 360) % 360;
  const sin = d => Math.sin(d * D2R), cos = d => Math.cos(d * D2R);
  const DT = 69.2; /* TT − UTC en segundos; un error de 5 s mueve la luna 0,0008° */
  const jd = t => t / 86400000 + 2440587.5;

  function nutation(T) {
    const om = 125.04452 - 1934.136261 * T, L = 280.4665 + 36000.7698 * T, l = 218.3165 + 481267.8813 * T;
    return {
      psi: (-17.2 * sin(om) - 1.32 * sin(2 * L) - 0.23 * sin(2 * l) + 0.21 * sin(2 * om)) / 3600,
      eps: 23.4392911 - 0.0130042 * T + (9.2 * cos(om) + 0.57 * cos(2 * L) + 0.1 * cos(2 * l) - 0.09 * cos(2 * om)) / 3600
    };
  }
  function sunEcl(T) {
    const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T, M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
    const e = 0.016708634 - 0.000042037 * T;
    const C = (1.914602 - 0.004817 * T) * sin(M) + (0.019993 - 0.000101 * T) * sin(2 * M) + 0.000289 * sin(3 * M);
    const v = M + C, r = 1.000001018 * (1 - e * e) / (1 + e * cos(v));
    return { lon: L0 + C - 0.005692 / r, lat: 0, r: r * 149597870.7 };
  }
  /* D, M, M', F, Σl (1e-6 °), Σr (m) */
  const ML = [0,0,1,0,6288774,-20905355, 2,0,-1,0,1274027,-3699111, 2,0,0,0,658314,-2955968, 0,0,2,0,213618,-569925, 0,1,0,0,-185116,48888,
    0,0,0,2,-114332,-3149, 2,0,-2,0,58793,246158, 2,-1,-1,0,57066,-152138, 2,0,1,0,53322,-170733, 2,-1,0,0,45758,-204586, 0,1,-1,0,-40923,-129620,
    1,0,0,0,-34720,108743, 0,1,1,0,-30383,104755, 2,0,0,-2,15327,10321, 0,0,1,2,-12528,0, 0,0,1,-2,10980,79661, 4,0,-1,0,10675,-34782,
    0,0,3,0,10034,-23210, 4,0,-2,0,8548,-21636, 2,1,-1,0,-7888,24208, 2,1,0,0,-6766,30824, 1,0,-1,0,-5163,-8379, 1,1,0,0,4987,-16675,
    2,-1,1,0,4036,-12831, 2,0,2,0,3994,-10445, 4,0,0,0,3861,-11650, 2,0,-3,0,3665,14403, 0,1,-2,0,-2689,-7003, 2,0,-1,2,-2602,0,
    2,-1,-2,0,2390,10056, 1,0,1,0,-2348,6322, 2,-2,0,0,2236,-9884, 0,1,2,0,-2120,5751, 0,2,0,0,-2069,0, 2,-2,-1,0,2048,-4950,
    2,0,1,-2,-1773,4130, 2,0,0,2,-1595,0, 4,-1,-1,0,1215,-3958, 0,0,2,2,-1110,0, 3,0,-1,0,-892,3258, 2,1,1,0,-810,2616, 4,-1,-2,0,759,-1897,
    0,2,-1,0,-713,-2117, 2,2,-1,0,-700,2354, 2,1,-2,0,691,0, 2,-1,0,-2,596,0, 4,0,1,0,549,-1423, 0,0,4,0,537,-1117, 4,-1,0,0,520,-1571];
  const MB = [0,0,0,1,5128122, 0,0,1,1,280602, 0,0,1,-1,277693, 2,0,0,-1,173237, 2,0,-1,1,55413, 2,0,-1,-1,46271, 2,0,0,1,32573, 0,0,2,1,17198,
    2,0,1,-1,9266, 0,0,2,-1,8822, 2,-1,0,-1,8216, 2,0,-2,-1,4324, 2,0,1,1,4200, 2,1,0,-1,-3359, 2,-1,-1,1,2463, 2,-1,0,1,2211, 2,-1,-1,-1,2065,
    0,1,-1,-1,-1870, 4,0,-1,-1,1828, 0,1,0,1,-1794, 0,0,0,3,-1749, 0,1,-1,1,-1565, 1,0,0,1,-1491, 0,1,1,1,-1475, 0,1,1,-1,-1410, 0,1,0,-1,-1344,
    1,0,0,-1,-1335, 0,0,3,1,1107, 4,0,0,-1,1021, 4,0,-1,1,833];
  function moonEcl(T) {
    const T2 = T * T, T3 = T2 * T;
    const Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T2 + T3 / 538841;
    const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868;
    const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T2;
    const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699;
    const F = 93.272095 + 483202.0175233 * T - 0.0036539 * T2;
    const A1 = 119.75 + 131.849 * T, A2 = 53.09 + 479264.29 * T, A3 = 313.45 + 481266.484 * T, E = 1 - 0.002516 * T;
    const ef = m => m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E;
    let l = 0, r = 0, b = 0;
    for (let i = 0; i < ML.length; i += 6) { const a = ML[i] * D + ML[i + 1] * M + ML[i + 2] * Mp + ML[i + 3] * F, k = ef(ML[i + 1]); l += ML[i + 4] * k * sin(a); r += ML[i + 5] * k * cos(a); }
    for (let i = 0; i < MB.length; i += 5) b += MB[i + 4] * ef(MB[i + 1]) * sin(MB[i] * D + MB[i + 1] * M + MB[i + 2] * Mp + MB[i + 3] * F);
    l += 3958 * sin(A1) + 1962 * sin(Lp - F) + 318 * sin(A2);
    b += -2235 * sin(Lp) + 382 * sin(A3) + 175 * sin(A1 - F) + 175 * sin(A1 + F) + 127 * sin(Lp - Mp) - 115 * sin(Lp + Mp);
    return { lon: Lp + l / 1e6, lat: b / 1e6, r: 385000.56 + r / 1000 };
  }
  /* Refracción en grados para la altura geométrica h; presión según la cota. */
  function refraction(h, alt, temp) {
    if (h < -1.5) return 0;
    const P = 1010 * Math.pow(1 - 2.2557e-5 * (alt || 0), 5.2559), t = temp == null ? 10 : temp;
    return Math.max(0, 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * D2R)) / 60 * P / 1010 * 283 / (273 + t);
  }
  /* Coordenadas horizontales topocéntricas sobre el elipsoide WGS84. */
  function horizontal(t, lat, lon, alt, ecl) {
    const j = jd(t), T = (j + DT / 86400 - 2451545) / 36525, Tu = (j - 2451545) / 36525, nu = nutation(T), e = ecl(T);
    const lam = e.lon + nu.psi, ce = cos(nu.eps), se = sin(nu.eps);
    const x = e.r * cos(e.lat) * cos(lam), y = e.r * (cos(e.lat) * sin(lam) * ce - sin(e.lat) * se), z = e.r * (cos(e.lat) * sin(lam) * se + sin(e.lat) * ce);
    const th = n360(280.46061837 + 360.98564736629 * (j - 2451545) + 0.000387933 * Tu * Tu + nu.psi * ce + lon);
    const a = 6378.137, f = 1 / 298.257223563, e2 = f * (2 - f), N = a / Math.sqrt(1 - e2 * sin(lat) ** 2), h = (alt || 0) / 1000;
    const dx = x - (N + h) * cos(lat) * cos(th), dy = y - (N + h) * cos(lat) * sin(th), dz = z - (N * (1 - e2) + h) * sin(lat);
    const E = -sin(th) * dx + cos(th) * dy, Nn = -sin(lat) * (cos(th) * dx + sin(th) * dy) + cos(lat) * dz, U = cos(lat) * (cos(th) * dx + sin(th) * dy) + sin(lat) * dz;
    return { az: n360(Math.atan2(E, Nn) * R2D), el0: Math.atan2(U, Math.hypot(E, Nn)) * R2D, dist: Math.hypot(dx, dy, dz) };
  }
  function body(ecl, rad) {
    return (date, lat, lon, opt) => {
      opt = opt || {};
      const p = horizontal(+date, lat, lon, opt.alt, ecl);
      return { az: p.az, el: p.el0 + (opt.refr === false ? 0 : refraction(p.el0, opt.alt, opt.temp)), elGeom: p.el0, radio: Math.asin(rad / p.dist) * R2D, dist: p.dist };
    };
  }
  const sol = body(sunEcl, 695700), luna0 = body(moonEcl, 1737.4);
  function luna(date, lat, lon, opt) {
    const m = luna0(date, lat, lon, opt), T = (jd(+date) + DT / 86400 - 2451545) / 36525, s = sunEcl(T), e = moonEcl(T);
    m.ilum = (1 - cos(e.lat) * cos(e.lon - s.lon)) / 2;
    return m;
  }

  /* Límites de uso. Un calce de σ grados en la mira deja σ/cos(altura) de rumbo. */
  const LIM = { min: 1, elMin: 3, max: 35, maxPoste: 55 };
  function uso(cuerpo, p, metodo) {
    const n = cuerpo === 'sol' ? 'El sol' : 'La luna', m = metodo || 'mira';
    if (p.el < LIM.min) return { ok: false, motivo: n + ' está bajo el horizonte o pegado a él.' };
    if (m !== 'mira' && cuerpo !== 'sol') return { ok: false, motivo: 'La sombra solo sirve con el sol.' };
    if (m === 'poste' && p.el > LIM.maxPoste) return { ok: false, motivo: 'Sol muy alto para usar un poste: cada grado de poste chueco daría más de 1,4° de rumbo.' };
    if (m !== 'poste' && p.el > LIM.max) return { ok: false, motivo: n + ' está muy alto (más de ' + LIM.max + '°). Espera a que baje' + (cuerpo === 'sol' ? ' o usa un poste y su sombra.' : '.') };
    if (cuerpo === 'luna' && p.ilum < 0.05) return { ok: false, motivo: 'Luna casi nueva: no se distingue el disco.' };
    return { ok: true, calEl: m !== 'poste' && p.el >= LIM.elMin, f: 1 / cos(p.el) };
  }
  /* Rumbo y altura que debe marcar la mira: cuerpo en la mira, sombra del propio teléfono, o poste que tapa el sol. */
  function objetivo(p, metodo) {
    if (metodo === 'sombra') return { az: n360(p.az + 180), el: -p.el };
    if (metodo === 'poste') return { az: p.az, el: null };
    return { az: p.az, el: p.el };
  }
  /* Azimut verdadero (elipsoide) pasado a la esfera de geo.js, que es la vara con que se dibuja el punto. */
  function aEsfera(az, lat) {
    const e2 = 0.00669437999, r = (1 - e2) / (1 - e2 * sin(lat) ** 2);
    return n360(Math.atan2(sin(az) * r, cos(az)) * R2D);
  }
  const Sol = { sol, luna, uso, objetivo, refraction, aEsfera, LIM };
  if (typeof module !== 'undefined' && module.exports) module.exports = Sol; else root.Sol = Sol;
})(typeof window !== 'undefined' ? window : globalThis);
