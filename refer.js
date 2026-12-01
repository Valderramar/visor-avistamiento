/* Referencias verbales de un punto: lugar, relieve, acceso por camino, agua y alertas, con la precisión de su zona. Sin DOM ni red. */
(function (root) {
  'use strict';
  const Geo = root.Geo || (typeof require !== 'undefined' ? require('./geo.js') : null);
  const D2R = Math.PI / 180, R2D = 180 / Math.PI, RT = 6371008.8;
  const ROSE8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const n360 = a => ((a % 360) + 360) % 360;
  const card8 = b => ROSE8[Math.round(n360(b) / 45) % 8];
  const card16 = b => Geo.cardinal(b);
  const dAng = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
  const brg = (x, y) => n360(Math.atan2(x, y) * R2D);
  const FMT = {};
  const nf = (v, d = 0) => (v < 0 ? '−' : '') + (FMT[d] || (FMT[d] = new Intl.NumberFormat('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d }))).format(Math.abs(v));
  const plano = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const may = s => s ? s[0].toUpperCase() + s.slice(1) : s;
  const uno = xs => xs.filter((x, i) => x && xs.indexOf(x) === i);

  /* ---------- Precisión: la redacción no puede ser más fina que la zona ---------- */
  const PASOS = [10, 50, 100, 200, 500, 1000, 2000, 5000];
  const paso = e => PASOS.find(p => p >= e * 0.5) || 10000;
  const largo = (m, p) => m >= 1000 ? nf(m / 1000, p >= 1000 || (p >= 500 && m % 1000 === 0) ? 0 : 1) + ' km' : nf(m) + ' m';
  function dist(d, e) {
    const p = Math.max(d >= 1000 ? 100 : 10, paso(e)), r = Math.round(d / p) * p;
    if (!r) return 'menos de ' + largo(p, p);
    return (e > 0.12 * d ? 'unos ' : '') + largo(r, p);
  }
  const techo = (d, e) => { const p = Math.max(100, paso(e)); return largo(Math.ceil((d + e) / p) * p, p); };
  /* Rumbo con 16 vientos si la zona lo permite, con 8 si es más gruesa, y nada si no da. */
  function rumbo(b, d, eAncho) {
    const a = Math.atan2(eAncho, d) * R2D;
    return a <= 11.3 ? card16(b) : a <= 30 ? card8(b) : '';
  }

  /* ---------- Nombres ---------- */
  const GEN = { cerro: 'm', volcan: 'm', cordon: 'm', puente: 'm', aerodromo: 'm', aeropuerto: 'm', hospital: 'm', cementerio: 'm', paso: 'm', portezuelo: 'm', lago: 'm', rio: 'm', estero: 'm', arroyo: 'm', salto: 'm', cruce: 'm', canal: 'm', morro: 'm', monte: 'm', parque: 'm', fundo: 'm', faro: 'm', valle: 'm', glaciar: 'm', estuario: 'm', seno: 'm', golfo: 'm', golfete: 'm', fiordo: 'm', embalse: 'm', tranque: 'm', santuario: 'm', monumento: 'm', termino: 'm', inicio: 'm', mirador: 'm', refugio: 'm', camping: 'm', cesfam: 'm', cecosf: 'm', liceo: 'm', colegio: 'm', cabo: 'm', humedal: 'm', sector: 'm', laguito: 'm', pico: 'm', cajon: 'm',
    laguna: 'f', punta: 'f', isla: 'f', bahia: 'f', posta: 'f', iglesia: 'f', capilla: 'f', escuela: 'f', caleta: 'f', playa: 'f', cordillera: 'f', sierra: 'f', quebrada: 'f', reserva: 'f', central: 'f', rampa: 'f', cascada: 'f', peninsula: 'f', loma: 'f', villa: 'f', poblacion: 'f', tenencia: 'f', comunidad: 'f', lagunita: 'f', barcaza: 'f', subestacion: 'f', piscicultura: 'f', estacion: 'f', termas: 'fp', islas: 'fp', cerros: 'mp', lagunas: 'fp', cascadas: 'fp', saltos: 'mp', banos: 'mp', ensenada: 'f' };
  const TIPO = { ciu: ['ciudad', 'f'], pue: ['pueblo', 'm'], loc: ['localidad', 'f'], cas: ['caserío', 'm'], par: ['sector', 'm'], viv: ['vivienda aislada', 'f'], bar: ['población', 'f'], fun: ['fundo', 'm'],
    vol: ['volcán', 'm'], cer: ['cerro', 'm'], cor: ['cordón', 'm'], paso: ['paso', 'm'], val: ['valle', 'm'], gla: ['glaciar', 'm'], lag: ['laguna', 'f'], isl: ['isla', 'f'], bah: ['bahía', 'f'], pun: ['punta', 'f'], pla: ['playa', 'f'], cal: ['caleta', 'f'], can: ['canal', 'm'], sal: ['salto', 'm'], ter: ['termas', 'fp'], hum: ['humedal', 'm'],
    pte: ['puente', 'm'], esc: ['escuela', 'f'], pos: ['posta', 'f'], hos: ['hospital', 'm'], igl: ['iglesia', 'f'], cem: ['cementerio', 'm'], aer: ['aeródromo', 'm'], bom: ['cuartel de bomberos', 'm'], car: ['retén', 'm'], ant: ['antena', 'f'], far: ['faro', 'm'], fer: ['rampa', 'f'], pow: ['central', 'f'], est: ['estación', 'f'], ind: ['planta', 'f'], tur: ['', ''], adu: ['aduana', 'f'], pis: ['piscicultura', 'f'], cru: ['cruce', 'm'], ini: ['inicio', 'm'], fin: ['término', 'm'],
    lago: ['lago', 'm'], laguna: ['laguna', 'f'], embalse: ['embalse', 'm'], rio: ['río', 'm'], estero: ['estero', 'm'], isla: ['isla', 'f'], estuario: ['estuario', 'm'] };
  const LUGAR = new Set(['ciu', 'pue', 'loc', 'cas', 'par', 'viv', 'bar', 'cal']);
  /* Nombres que por sí solos no ubican a nadie. */
  const GENERICO = /^(sin nombre|s\/?n|(camino|calle|callejon|pasaje|huella|acceso|senda|loteo|parcela|hijuela)s?( .*)?|parcelacion|sector|poblacion|fundo|predio|puente( peatonal)?|cruce|escuela|iglesia|capilla|posta|cementerio|antena|torre|mirador|camping|playa|isla|islote|laguna|lago|estero|rio|arroyo|canal|cerro|punto|.*de salud rural|\d+|[a-z])$/;
  const PORNOMBRE = /^(senda (central|sur|norte|nueva|chica)|calle larga)$/;
  const generico = n => { const p = plano(n); return GENERICO.test(p) && !PORNOMBRE.test(p); };
  const art = n => GEN[plano(n).split(/[ (]/)[0]];
  /* «Cerro La Picada» pasa a «cerro La Picada»; un poblado llamado «Puerto Montt» queda igual. */
  function nombre(c, n) {
    if (LUGAR.has(c)) return n;
    const g = art(n);
    if (g) return (/^.[A-ZÁÉÍÓÚÑ]/.test(n) ? n[0] : n[0].toLowerCase()) + n.slice(1).replace(/^io /, 'ío ');
    return (TIPO[c] && TIPO[c][0] ? TIPO[c][0] + ' ' : '') + n;
  }
  function genero(c, n) { if (LUGAR.has(c)) return ''; return art(n) || (TIPO[c] ? TIPO[c][1] : ''); }
  const ARTS = { m: 'el ', f: 'la ', mp: 'los ', fp: 'las ', '': '' };
  const el = (c, n) => ARTS[genero(c, n)] + nombre(c, n);
  const de = (c, n) => { const g = genero(c, n); return (g === 'm' ? 'del ' : 'de ' + ARTS[g]) + nombre(c, n); };
  const al = (c, n) => { const g = genero(c, n); return (g === 'm' ? 'al ' : 'a ' + ARTS[g]) + nombre(c, n); };
  const areaN = f => { const g = art(f.n) || (/^(parque|monumento|santuario)/.test(f.t) ? 'm' : 'f'); return [g === 'f' ? 'la ' : 'el ', g === 'f' ? 'de la ' : 'del ', art(f.n) ? f.n : f.t + ' ' + f.n]; };
  const yE = s => (/^h?i(?!e)/i.test(plano(s)) ? ' e ' : ' y ') + s;
  const lista = xs => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + yE(xs[xs.length - 1]);
  const palabras = s => s.split(/\s+/).filter(w => /[\p{L}\d]/u.test(w)).length;

  /* ---------- Lectura de las celdas (formato de data/ref y data/vial) ---------- */
  function claves(lat, lon, radio) {
    const a = radio / 111320, b = radio / (111320 * Math.cos(lat * D2R)), out = [];
    for (let i = Math.floor((lat - a) * 10); i <= Math.floor((lat + a) * 10); i++)
      for (let j = Math.floor((lon - b) * 10); j <= Math.floor((lon + b) * 10); j++) out.push(i + '_' + j);
    return out;
  }
  function decRing(g) {
    const o = new Float64Array(g.length); let x = g[0], y = g[1]; o[0] = x / 1e4; o[1] = y / 1e4;
    for (let i = 2; i < g.length; i += 2) { x += g[i]; y += g[i + 1]; o[i] = x / 1e4; o[i + 1] = y / 1e4; }
    return o;
  }
  /* f.g puede venir como lista de anillos o como lista de polígonos de anillos. */
  function anillos(f) {
    if (f._r) return f._r;
    const out = [], rec = a => { if (!a.length) return; if (typeof a[0] === 'number') out.push(decRing(a)); else a.forEach(rec); };
    rec(f.g);
    try { Object.defineProperty(f, '_r', { value: out }); } catch (e) { /* objeto congelado */ }
    return out;
  }
  function dentro(f, lat, lon) {
    const b = f.b, e = 1e4;
    if (b && (lon < b[0] / e || lat < b[1] / e || lon > b[2] / e || lat > b[3] / e)) return false;
    let c = false;
    for (const r of anillos(f)) for (let n = r.length, i = 0, j = n - 2; i < n; j = i, i += 2)
      if ((r[i + 1] > lat) !== (r[j + 1] > lat) && lon < (r[j] - r[i]) * (lat - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
    return c;
  }

  /* ---------- Red vial como grafo ---------- */
  const principal = rol => /^ruta\s*\d/i.test(rol);
  const troncal = rol => /^[A-Z]-\d{1,2}$/.test(rol);
  const rolN = r => /^ruta/i.test(r) ? r.replace(/^ruta/i, 'Ruta') : r.replace(/^URB([A-Z])(\d+)([A-Z])?$/, (m, a, b, c) => a + '-' + b + (c ? '-' + c : ''));
  function grafo(celdas) {
    const id = new Map(), LO = [], LA = [], eA = [], eB = [], eR = [], eM = [], eN = [], roads = [], rid = new Map(), vistos = new Set();
    const nodo = (x, y) => { const k = (x + 18e6) * 1e8 + (y + 9e6); let n = id.get(k); if (n === undefined) { n = LO.length; id.set(k, n); LO.push(x / 1e5); LA.push(y / 1e5); } return n; };
    for (const ck in celdas) {
      const c = celdas[ck]; if (!c || !c.l) continue;
      const loc = c.r.map(r => { const k = r.join('|'); let i = rid.get(k); if (i === undefined) { i = roads.length; rid.set(k, i); roads.push({ rol: r[0], desc: r[1] || '', cz: (r[2] || '').toUpperCase(), pr: principal(r[0]), tr: troncal(r[0]) }); } return i; });
      for (const l of c.l) {
        const r = loc[l[0]]; let p = nodo(l[1], l[2]);
        for (let i = 4; i < l.length; i += 3) {
          const q = nodo(l[i], l[i + 1]);
          if (q !== p) {
            /* El tramo que pisa dos celdas viene repetido en ambas. */
            const borde = Math.floor(l[i - 3] / 1e4) !== Math.floor(l[i] / 1e4) || Math.floor(l[i - 2] / 1e4) !== Math.floor(l[i + 1] / 1e4), k = borde ? (p * 1e6 + q) * 4096 + r : 0;
            if (!borde || !vistos.has(k)) { if (borde) vistos.add(k); eA.push(p); eB.push(q); eR.push(r); eM.push(l[i - 1]); eN.push(l[i + 2]); }
          }
          p = q;
        }
      }
    }
    const N = LO.length, E0 = eA.length, la0 = N ? LA[0] : 0, lo0 = N ? LO[0] : 0, kx = RT * D2R * Math.cos(la0 * D2R), ky = RT * D2R;
    const X = new Float64Array(N), Y = new Float64Array(N), grado = new Uint16Array(N);
    for (let i = 0; i < N; i++) { X[i] = (LO[i] - lo0) * kx; Y[i] = (LA[i] - la0) * ky; }
    for (let i = 0; i < E0; i++) { grado[eA[i]]++; grado[eB[i]]++; }
    /* Los extremos sueltos se unen al camino que tocan: en la red de Vialidad el ramal termina a pocos metros del eje. */
    const TOL = 60, C = 200, qx = v => Math.floor(v / C), ck = (a, b) => a * 100003 + b, inc = new Map(), prox = new Map();
    for (let i = 0; i < E0; i++) for (const n of [eA[i], eB[i]]) if (grado[n] === 1) inc.set(n, { e: i, best: new Map() });
    for (const n of inc.keys()) for (let a = qx(X[n] - TOL); a <= qx(X[n] + TOL); a++) for (let b = qx(Y[n] - TOL); b <= qx(Y[n] + TOL); b++) { const k = ck(a, b), v = prox.get(k); if (v) v.push(n); else prox.set(k, [n]); }
    for (let i = 0; i < E0; i++) {
      const a = eA[i], b = eB[i], x0 = Math.min(X[a], X[b]), x1 = Math.max(X[a], X[b]), y0 = Math.min(Y[a], Y[b]), y1 = Math.max(Y[a], Y[b]);
      for (let gx = qx(x0); gx <= qx(x1); gx++) for (let gy = qx(y0); gy <= qx(y1); gy++) {
        const v = prox.get(ck(gx, gy)); if (!v) continue;
        for (const n of v) {
          if (X[n] < x0 - TOL || X[n] > x1 + TOL || Y[n] < y0 - TOL || Y[n] > y1 + TOL) continue;
          const o = inc.get(n), r = roads[eR[i]], r0 = roads[eR[o.e]];
          if (i === o.e || (r.rol === r0.rol && r.cz === r0.cz)) continue;
          const ux = X[b] - X[a], uy = Y[b] - Y[a], L2 = ux * ux + uy * uy, t = L2 ? Math.max(0, Math.min(1, ((X[n] - X[a]) * ux + (Y[n] - Y[a]) * uy) / L2)) : 0, d = Math.hypot(X[a] + t * ux - X[n], Y[a] + t * uy - Y[n]);
          if (d > TOL) continue;
          const k = r.rol + r.cz, w = o.best.get(k);
          if (!w || d < w.d) o.best.set(k, { d, i, t, L: Math.sqrt(L2) });
        }
      }
    }
    const lk = [], cruces = new Map();
    for (const [n, o] of inc) for (const w of o.best.values()) {
      lk.push([n, eA[w.i], w.d + w.t * w.L, eR[w.i]], [n, eB[w.i], w.d + (1 - w.t) * w.L, eR[w.i]]);
      const r2 = roads[eR[w.i]], r0 = roads[eR[o.e]];
      if (r2.rol !== r0.rol) { const v = cruces.get(n) || []; v.push({ rol: r2.rol, propio: r0.rol, m: eM[w.i] + w.t * (eN[w.i] - eM[w.i]) }); cruces.set(n, v); }
    }
    const nl = lk.length, M = E0 + nl, cab = new Int32Array(N + 1);
    for (let i = 0; i < E0; i++) { cab[eA[i] + 1]++; cab[eB[i] + 1]++; }
    for (const l of lk) { cab[l[0] + 1]++; cab[l[1] + 1]++; }
    for (let i = 0; i < N; i++) cab[i + 1] += cab[i];
    const pos = cab.slice(), vec = new Int32Array(2 * M), ar = new Int32Array(2 * M), len = new Float64Array(M), rt = new Int32Array(M);
    for (let i = 0; i < E0; i++) { len[i] = Math.hypot(X[eA[i]] - X[eB[i]], Y[eA[i]] - Y[eB[i]]); rt[i] = eR[i]; }
    for (let i = 0; i < nl; i++) { len[E0 + i] = lk[i][2]; rt[E0 + i] = lk[i][3]; }
    const pon = (a, b, e) => { vec[pos[a]] = b; ar[pos[a]++] = e; vec[pos[b]] = a; ar[pos[b]++] = e; };
    for (let i = 0; i < E0; i++) pon(eA[i], eB[i], i);
    for (let i = 0; i < nl; i++) pon(lk[i][0], lk[i][1], E0 + i);
    return { N, E: E0, X, Y, eA, eB, eR, eM, eN, roads, cab, vec, ar, len, rt, cruces, kx, ky, la0, lo0, grado };
  }
  /* Distancias por camino desde un punto de una arista. hubs: poblados (la red de Vialidad no trae sus calles): une los caminos que llegan a él. */
  function rutas(g, e, t, tope, hubs) {
    const K0 = g.N, dd = new Float64Array(g.N + hubs.length).fill(Infinity), pv = new Int32Array(g.N + hubs.length).fill(-1), pe = new Int32Array(g.N + hubs.length).fill(-1), H = [], K = [], hm = new Map();
    hubs.forEach((h, i) => { for (const [n, d] of h.nodos) { const v = hm.get(n); if (v) v.push([i, d]); else hm.set(n, [[i, d]]); } });
    const push = (n, k) => { let i = H.length; H.push(n); K.push(k); while (i) { const p = (i - 1) >> 1; if (K[p] <= k) break; H[i] = H[p]; K[i] = K[p]; i = p; } H[i] = n; K[i] = k; };
    const pop = () => { const n = H[0], a = H.pop(), b = K.pop(), m = H.length; if (m) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= m) break; if (c + 1 < m && K[c + 1] < K[c]) c++; if (b <= K[c]) break; H[i] = H[c]; K[i] = K[c]; i = c; } H[i] = a; K[i] = b; } return n; };
    const L = g.len[e], A = g.eA[e], B = g.eB[e], rol0 = g.roads[g.eR[e]].rol, listo = new Uint8Array(g.N + hubs.length);
    dd[A] = t * L; dd[B] = (1 - t) * L; pe[A] = pe[B] = e; push(A, dd[A]); push(B, dd[B]);
    let meta = -1, meta2 = -1, hub = -1;
    while (H.length) {
      const n = pop(); if (listo[n]) continue; listo[n] = 1;
      const k = dd[n]; if (k > tope) break;
      if (n >= K0) { if (hub < 0 && hubs[n - K0].origen) hub = n; for (const [m, d] of hubs[n - K0].nodos) if (k + d < dd[m]) { dd[m] = k + d; pv[m] = n; pe[m] = -2; push(m, k + d); } continue; }
      if (meta < 0 || meta2 < 0) for (let i = g.cab[n]; i < g.cab[n + 1]; i++) { const r = g.roads[g.rt[g.ar[i]]]; if (meta < 0 && r.pr) meta = n; if (meta2 < 0 && r.tr && r.rol !== rol0) meta2 = n; }
      for (let i = g.cab[n]; i < g.cab[n + 1]; i++) { const m = g.vec[i], q = k + g.len[g.ar[i]]; if (q < dd[m]) { dd[m] = q; pv[m] = n; pe[m] = g.ar[i]; push(m, q); } }
      const h = hm.get(n); if (h) for (const [i, d] of h) if (k + d < dd[K0 + i]) { dd[K0 + i] = k + d; pv[K0 + i] = n; pe[K0 + i] = -2; push(K0 + i, k + d); }
    }
    return { dd, pv, pe, meta, meta2, hub };
  }
  const extremos = desc => {
    const t = String(desc || '').replace(/^.*?sector:\s*/i, ''), ps = t.split(/\s+[-–]\s+/); if (ps.length < 2) return null;
    const lim = p => { p = p.trim(); const m = p.match(/^(.*?)\s*\(([^)]*)\)\s*$/); if (m) return /l[ií]mite|cruce|acceso/i.test(m[2]) || !m[2].trim() ? m[1].trim() : m[2].trim(); return p; };
    const ns = ps.map(lim).filter(x => x && !/^(l[ií]mite|cruce|acceso)\b/i.test(x));
    return ns.length < 2 ? null : [ns[0], ns[ns.length - 1]];
  };
  /* Nombre del cruce según Vialidad: «Cruce Ruta 5 (Frutillar) - Tegualda» con Ruta 5 → Frutillar. */
  function nombreCruce(desc, rol) {
    const re = /cruce\s+([^()]+?)\s*\(([^)]*)\)/gi, k = s => plano(s).replace(/[\s-]/g, ''); let m;
    while ((m = re.exec(desc || ''))) if (k(m[1]) === k(rol)) return /l[ií]mite/i.test(m[2]) ? '' : m[2].trim().replace(/^enlace /i, '');
    return '';
  }

  /* ---------- Cálculo ---------- */
  const PESO = [0, 4, 3.2, 2.6, 2.1, 1.7, 1.4, 1.2, 1.05, 0.9];
  const PCLASE = { ciu: 1, pue: 1, loc: 1, cas: 1, vol: 1, cal: 1, bar: 0.9, isl: 0.8, cru: 0.8, par: 0.85, cer: 0.8, ter: 0.85, pun: 0.75, lag: 0.75, sal: 0.75, paso: 0.75, aer: 0.75, fer: 0.75, fun: 0.75, pte: 0.7, pla: 0.65, bah: 0.65, esc: 0.6, viv: 0.6, cor: 0.6 };
  const NOPRINC = new Set(['ant', 'est', 'ini', 'fin', 'hum', 'can', 'tur', 'pow', 'ind', 'igl', 'cem', 'bom', 'car', 'hos', 'pos', 'adu', 'gla', 'val', 'pis', 'far']);

  function refer(pt, datos, opt) {
    opt = opt || {}; datos = datos || {};
    const lat = pt.lat, lon = pt.lon, cx = RT * D2R * Math.cos(lat * D2R), cy = RT * D2R;
    const ex = lo => (lo - lon) * cx, ey = la => (la - lat) * cy;
    const dem = datos.dem || (() => NaN), demXY = (x, y) => dem(lat + y / cy, lon + x / cx);

    /* Zona en metros locales */
    let Z = (pt.poly || []).map(p => [ex(p[1]), ey(p[0])]);
    if (!Z.length && pt.err > 0) for (let i = 0; i < 8; i++) Z.push([pt.err * Math.sin(i * Math.PI / 4), pt.err * Math.cos(i * Math.PI / 4)]);
    const sup = b => { const ux = Math.sin(b * D2R), uy = Math.cos(b * D2R); let m = 0; for (const v of Z) m = Math.max(m, v[0] * ux + v[1] * uy); return m; };
    const eLargo = Z.reduce((m, v) => Math.max(m, Math.hypot(v[0], v[1])), 0);
    const eEn = b => Math.max(sup(b), sup(b + 180)), eAl = b => Math.max(sup(b + 90), sup(b - 90));
    const M = [[0, 0]]; for (let i = 0; i < Z.length; i++) { const a = Z[i], b = Z[(i + 1) % Z.length]; M.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); }
    const out = { err: eLargo, refs: [], alertas: [], ficha: [], lineas: [] };

    /* ---- Administración ---- */
    const adm = { region: '', provincia: '', comuna: '', limite: [], fuera: false };
    const AF = datos.admin ? datos.admin.f || datos.admin : [], COM = AF.filter(f => f.t === 'comuna');
    for (const f of AF) if (dentro(f, lat, lon)) { if (f.t === 'comuna') { adm.comuna = f.n; adm.provincia = f.pr || adm.provincia; adm.region = f.re || adm.region; } else if (f.t === 'provincia') adm.provincia = adm.provincia || f.n; else if (f.t === 'region') adm.region = adm.region || f.n; }
    for (const f of COM) if (f.n !== adm.comuna && Z.some(v => dentro(f, lat + v[1] / cy, lon + v[0] / cx))) adm.limite.push(f.n);
    adm.fuera = COM.length > 0 && !adm.comuna;
    out.admin = adm;

    /* ---- Celdas de referencias ---- */
    const PT = [], LN = [];
    for (const k in datos.ref || {}) {
      const c = datos.ref[k]; if (!c) continue;
      for (const p of c.p || []) { const x = ex(p[1] / 1e5), y = ey(p[2] / 1e5); PT.push({ c: p[0], x, y, d: Math.hypot(x, y), pr: p[3] || 9, n: p[4], cota: p[5] || 0, ext: p[6] || null }); }
      const [a, b] = k.split('_').map(Number);
      const cX = Math.max(ex(b / 10), 0, -ex((b + 1) / 10)), cY = Math.max(ey(a / 10), 0, -ey((a + 1) / 10));
      if (Math.hypot(cX, cY) < 12000) for (const l of c.l || []) LN.push({ n: l[0] >= 0 ? c.n[l[0]] : '', t: l[1], l });
    }
    const linea = o => { if (o.g) return o.g; const l = o.l, g = new Float64Array(l.length - 2); let a = l[2], b = l[3], x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < g.length; i += 2) { if (i) { a += l[i + 2]; b += l[i + 3]; } const x = g[i] = ex(a / 1e4), y = g[i + 1] = ey(b / 1e4); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } o.bb = [x0, y0, x1, y1]; return o.g = g; };
    const LG = [];
    for (const f of (datos.agua && (datos.agua.f || datos.agua)) || []) {
      const b = f.b, bb = [ex(b[0] / 1e4), ey(b[1] / 1e4), ex(b[2] / 1e4), ey(b[3] / 1e4)];
      if (bb[0] < 25000 && bb[1] < 25000 && bb[2] > -25000 && bb[3] > -25000) LG.push({ f, n: f.n, t: f.t, bb });
    }
    const ring = o => o.g || (o.g = anillos(o.f).map(r => { const g = new Float64Array(r.length); for (let i = 0; i < r.length; i += 2) { g[i] = ex(r[i]); g[i + 1] = ey(r[i + 1]); } return g; }));
    const toca = (bb, ax, ay, bx, by) => !(Math.max(ax, bx) < bb[0] || Math.min(ax, bx) > bb[2] || Math.max(ay, by) < bb[1] || Math.min(ay, by) > bb[3]);
    /* Cortes de la recta A→B con una línea: [posición 0..1, signo]. Signo + si la línea pasa de derecha a izquierda del avance. */
    function cortes(g, cerrado, ax, ay, bx, by, ts) {
      const ux = bx - ax, uy = by - ay, n = g.length; let px = cerrado ? g[n - 2] : g[0], py = cerrado ? g[n - 1] : g[1], s0 = ux * (py - ay) - uy * (px - ax);
      for (let i = cerrado ? 0 : 2; i < n; i += 2) {
        const x = g[i], y = g[i + 1], s1 = ux * (y - ay) - uy * (x - ax);
        if ((s0 > 0) !== (s1 > 0)) { const f = s0 / (s0 - s1), qx = px + f * (x - px), qy = py + f * (y - py), t = ((qx - ax) * ux + (qy - ay) * uy) / (ux * ux + uy * uy); if (t > 0 && t < 1) ts.push([t, s1 > 0 ? 1 : -1]); }
        px = x; py = y; s0 = s1;
      }
    }
    const enPoly = (o, x, y) => { if (x < o.bb[0] || x > o.bb[2] || y < o.bb[1] || y > o.bb[3]) return false; let c = false; for (const g of ring(o)) for (let n = g.length, i = 0, j = n - 2; i < n; j = i, i += 2) if ((g[i + 1] > y) !== (g[j + 1] > y) && x < (g[j] - g[i]) * (y - g[i + 1]) / (g[j + 1] - g[i + 1]) + g[i]) c = !c; return c; };
    const AGUAS = LG.filter(o => /lago|laguna|embalse|estuario/.test(o.t));
    /* Isla (menor que Chiloé) en que está el punto: cambia el acceso. */
    let isla = null;
    for (const o of LG) if (/^isl/.test(o.t)) { const ar = (o.bb[2] - o.bb[0]) * (o.bb[3] - o.bb[1]); if (ar < 2e9 && enPoly(o, 0, 0) && (!isla || ar < isla.ar)) isla = { n: o.n, ar }; }
    out.isla = isla ? isla.n : '';
    out.enAgua = null;
    if (!isla) for (const o of AGUAS) if (enPoly(o, 0, 0)) out.enAgua = { n: o.n, c: o.t };
    /* Agua que atraviesa la recta A→B: lagos y mar, y ríos con nombre. */
    function cruza(ax, ay, bx, by) {
      const L = Math.hypot(bx - ax, by - ay), r = { ancho: 0, n: '', c: '', rios: [] };
      if (L < 30) return r;
      let mx = 0; const suma = (m, n, c) => { if (m < 80) return; r.ancho += m; if (m > mx) { mx = m; r.n = n; r.c = c; } };
      for (const o of AGUAS) {
        if (!toca(o.bb, ax, ay, bx, by)) continue;
        const ts = []; for (const g of ring(o)) cortes(g, true, ax, ay, bx, by, ts);
        let inn = enPoly(o, ax, ay), ult = 0, m = 0;
        if (!ts.length) { if (inn) suma(L, o.n, o.t); continue; }
        ts.sort((a, b) => a[0] - b[0]);
        for (const t of ts) { if (inn) m += (t[0] - ult) * L; inn = !inn; ult = t[0]; }
        if (inn) m += (1 - ult) * L;
        suma(m, o.n, o.t);
      }
      const tc = [], rs = new Map();
      for (const o of LN) {
        if (o.t !== 0 && o.t !== 3) continue;
        const g = linea(o); if (!toca(o.bb, ax, ay, bx, by)) continue;
        if (o.t === 3) cortes(g, false, ax, ay, bx, by, tc);
        else if (o.n) { let v = rs.get(o.n); if (!v) rs.set(o.n, v = []); cortes(g, false, ax, ay, bx, by, v); }
      }
      const unicos = v => { v.sort((a, b) => a[0] - b[0]); return v.filter((t, i) => !i || t[0] - v[i - 1][0] > 1e-6); };
      for (const [n, v] of rs) if (unicos(v).length % 2) r.rios.push(n);
      if (tc.length) {
        /* En OSM la tierra queda a la izquierda de la costa: el signo del corte dice si se entra o se sale del mar. */
        const u = unicos(tc); let mar = u[0][1] < 0, m = 0, ult = 0;
        for (const t of u) { if (mar) m += (t[0] - ult) * L; mar = t[1] > 0; ult = t[0]; }
        if (mar) m += (1 - ult) * L;
        if (m >= 80) {
          let bd = 4000, bn = null; const x = (ax + bx) / 2, y = (ay + by) / 2;
          for (const p of PT) if (p.c === 'can' || p.c === 'bah') { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; bn = p; } }
          suma(m, bn ? bn.n : '', bn ? bn.c : 'mar');
        }
      }
      return r;
    }
    /* Lo mismo para toda la zona: sólo se afirma lo que vale en el centro y en la mayoría de los bordes. */
    const BZ = Z.filter((v, i) => i % 2 === 0);
    function cruzaZ(x, y) {
      const c = cruza(x, y, 0, 0); if (!c.ancho && !c.rios.length || !BZ.length) return c;
      const q = BZ.map(v => cruza(x, y, v[0], v[1])), si = f => q.filter(f).length >= Math.ceil(BZ.length * 0.75);
      c.rios = c.rios.filter(n => si(k => k.rios.includes(n)));
      if (c.ancho && !si(k => k.ancho > 0)) c.ancho = 0;
      return c;
    }
    const separa = (ag, d) => ag.ancho >= Math.max(200, 0.15 * d);
    const deAgua = r => r.n ? de(r.c, r.n) : 'del mar';
    const nomAgua = r => r.n ? el(r.c, r.n) : 'un brazo de mar';

    /* ---- Referencias con nombre ---- */
    const usa = [], vistos = new Set();
    for (const p of PT) {
      if (!p.n || generico(p.n) || p.d > 25000) continue;
      const k = p.c + plano(p.n) + Math.round(p.x / 800) + '_' + Math.round(p.y / 800);
      if (vistos.has(k)) continue; vistos.add(k);
      p.w = PESO[Math.min(9, Math.max(1, p.pr))] * (PCLASE[p.c] || 0.6);
      p.costo = (p.d + 250) / p.w; usa.push(p);
    }
    usa.sort((a, b) => a.costo - b.costo);
    const prep = p => {
      if (p.ok) return p; p.ok = 1;
      p.b = brg(-p.x, -p.y); p.en = eEn(p.b); p.anc = eAl(p.b);
      p.junto = p.d <= p.en * 1.05 + 60;
      p.ag = cruzaZ(p.x, p.y);
      p.sep = !p.junto && !out.enAgua && separa(p.ag, p.d);
      /* Del otro lado de la frontera no sirve como referencia de acceso. */
      const plo = lon + p.x / cx, pla = lat + p.y / cy;
      p.fuera = COM.length > 0 && plo > -72.6 && !COM.some(f => dentro(f, pla, plo));
      p.costo2 = p.costo * (p.sep ? 3.5 : 1) * (p.junto ? 1 : 1 + 0.12 * Math.min(2, p.ag.rios.length)) * (p.fuera ? 50 : 1);
      return p;
    };
    const cand = usa.filter(p => !NOPRINC.has(p.c)).slice(0, 16).map(prep).sort((a, b) => a.costo2 - b.costo2).filter(p => !p.fuera);
    const P1 = cand[0] || null;
    const frase = (p, corto, sinRio) => {
      const r = rumbo(p.b, p.d, p.anc);
      let t;
      if (p.junto) t = 'en ' + el(p.c, p.n) + ' o a menos de ' + techo(p.d, p.en);
      else t = (r ? dist(p.d, p.en) + ' al ' + r + ' ' : 'a ' + dist(p.d, p.en) + ' ') + de(p.c, p.n);
      if (p.sep) t += corto ? ', ribera opuesta' : p.ag.n ? ', en la ribera opuesta ' + deAgua(p.ag) : ', con un brazo de mar de por medio';
      else if (!sinRio && !corto && !p.junto && p.d < 6000 && p.ag.rios.length) t += ', al otro lado ' + de('rio', p.ag.rios[0]);
      return t;
    };
    const ref = (p, sinRio) => ({ c: p.c, tipo: TIPO[p.c] ? TIPO[p.c][0] : p.c, n: p.n, d: p.d, b: p.b, pr: p.pr, agua: p.sep ? nomAgua(p.ag) : '', rios: p.ag.rios, texto: frase(p, false, sinRio), corto: frase(p, true) });
    if (P1) {
      out.principal = ref(P1); out.refs.push(out.principal);
      const pick = [P1], far = P1.d;
      const ok = p => !p.fuera && !pick.some(q => q === p || plano(q.n) === plano(p.n) || dAng(q.b, p.b) < 55);
      const otros = usa.filter(p => !NOPRINC.has(p.c) && p.w >= 1).slice(0, 40);
      /* La segunda y la tercera: en otra dirección, conocidas y sin agua de por medio. */
      for (let v = 0; v < 2; v++) {
        let best = null, bs = Infinity;
        for (const p of otros) {
          if (pick.includes(p) || p.d > Math.max(6000, far * 4) || p.costo * 0.8 > bs) continue;
          prep(p); if (!ok(p) || (p.sep && !v) || p.sep && p.d > 4000) continue;
          const s = p.costo2 * (LUGAR.has(p.c) ? 1 : 1.3) * (dAng(P1.b, p.b) >= 120 ? 0.8 : 1);
          if (s < bs) { bs = s; best = p; }
        }
        if (best) pick.push(best); else break;
      }
      if (!pick.some(p => p.c === 'ciu' || p.c === 'pue')) {
        const mayor = usa.filter(p => p.c === 'ciu' || p.c === 'pue').sort((a, b) => a.d - b.d).slice(0, 4).map(prep).filter(p => !p.fuera).sort((a, b) => a.d * (a.sep ? 2 : 1) - b.d * (b.sep ? 2 : 1))[0];
        if (mayor) pick.push(mayor);
      }
      for (const p of pick.slice(1)) out.refs.push(ref(p, true));
      const op = P1.junto || P1.sep ? null : pick.slice(1).find(p => LUGAR.has(p.c) && LUGAR.has(P1.c) && dAng(p.b, P1.b) >= 130 && !p.sep && !p.junto && p.d < Math.max(6000, 4 * P1.d));
      out.entre = op ? [P1.n, op.n] : null;
      out.triang = op ? 'entre ' + P1.n + yE(op.n) + ', ' + frase(P1) : lista(pick.slice(0, 3).map(p => frase(p, true)));
    }

    /* ---- Relieve ---- */
    const h0 = dem(lat, lon);
    if (isFinite(h0) && !out.enAgua) {
      const rel = { cota: h0 }, hs = M.map(v => demXY(v[0], v[1])).filter(isFinite);
      rel.min = Math.min(...hs); rel.max = Math.max(...hs);
      const ajuste = (x0, y0, R) => { let sx = 0, sy = 0; const u = R / 3; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const h = demXY(x0 + i * u, y0 + j * u); if (!isFinite(h)) return null; sx += i * h; sy += j * h; } const q = u * 4 * 49; return [sx / q, sy / q]; };
      const R = Math.max(120, Math.min(350, eLargo * 0.6)), g0 = ajuste(0, 0, R);
      if (g0) {
        rel.pend = Math.hypot(g0[0], g0[1]) * 100; rel.expB = brg(-g0[0], -g0[1]);
        let vx = 0, vy = 0, n = 0;
        for (const v of [[0, 0]].concat(Z)) { const g = ajuste(v[0] * 0.7, v[1] * 0.7, Math.min(R, 200)); if (!g) continue; const m = Math.hypot(g[0], g[1]); if (m >= 0.03) { vx -= g[0] / m; vy -= g[1] / m; } n++; }
        rel.acuerdo = n ? Math.hypot(vx, vy) / n : 0;
        rel.plano = rel.pend < 5 && rel.max - rel.min < 60;
        rel.exp = !rel.plano && rel.pend >= 5 && rel.acuerdo >= 0.6 ? card8(rel.expB) : '';
      }
      /* Sube por la máxima pendiente hasta una cumbre y baja hasta el fondo del valle. */
      const anda = (sg, tope) => {
        let x = 0, y = 0, h = h0; const cam = [[0, 0]];
        for (let k = 0; k < 120; k++) {
          let bx = 0, by = 0, bs = 0;
          for (const r of [60, 120, 200, 280]) { for (let a = 0; a < 16; a++) { const px = x + r * Math.sin(a * Math.PI / 8), py = y + r * Math.cos(a * Math.PI / 8), s = sg * (demXY(px, py) - h); if (s > 0.8 && s / r > bs) { bs = s / r; bx = px; by = py; } } if (bs > 0) break; }
          if (!bs) break;
          x = bx; y = by; h = demXY(x, y); cam.push([x, y]);
          if (Math.hypot(x, y) > tope) return { x, y, h, d: Math.hypot(x, y), cam, corta: true };
        }
        return { x, y, h, d: Math.hypot(x, y), cam };
      };
      const alto = anda(1, 5000), bajo = anda(-1, 5000), des = alto.h - bajo.h;
      rel.alto = alto; rel.bajo = bajo;
      const firme = rel.max - rel.min < 0.45 * des;
      if (des >= 60 && !rel.plano && firme) { const f = (h0 - bajo.h) / des; rel.f = f; rel.pos = f < 0.2 ? 'al pie' : f < 0.4 ? 'parte baja' : f < 0.65 ? 'a media ladera' : f < 0.9 ? 'parte alta' : 'cerca de la cumbre'; }
      /* Cerro o volcán al que pertenece la ladera: sin valle más bajo que el punto entre medio y con la caída hacia el mismo lado. */
      let cum = null;
      if (!rel.plano) for (const p of PT) {
        if ((p.c !== 'cer' && p.c !== 'vol') || !p.n || generico(p.n) || p.d > (p.c === 'vol' ? 14000 : 6000)) continue;
        const hp = Math.max(p.cota || 0, demXY(p.x, p.y) || 0); if (!(hp > h0 + 40)) continue;
        const b = brg(-p.x, -p.y);
        if (rel.exp && p.d > 400 && dAng(rel.expB, b) > (p.c === 'vol' && rel.pend < 20 ? 100 : 75)) continue;
        let mn = Infinity; const n = Math.max(6, Math.ceil(p.d / 150)); for (let i = 1; i < n; i++) { const q = demXY(p.x * i / n, p.y * i / n); if (q < mn) mn = q; }
        if (!(mn >= h0 - Math.max(20, 0.04 * (hp - h0)))) continue;
        prep(p); if (p.ag.ancho || p.ag.rios.length || p.fuera) continue;
        const s = p.d / (p.c === 'vol' ? 2.2 : 1) / Math.min(1.5, Math.max(0.3, (hp - h0) / 400));
        if (!cum || s < cum.s) cum = { s, p, hp, b };
      }
      if (cum) rel.cumbre = { n: cum.p.n, c: cum.p.c, d: cum.p.d, h: cum.hp, falda: cum.p.d > cum.p.en * 1.3 ? card8(cum.b) : '', texto: frase(cum.p, true) };
      const proxC = usa.filter(p => p.c === 'cer' || p.c === 'vol').sort((a, b) => a.d - b.d)[0];
      if (proxC && proxC.d < 10000) rel.cercana = { n: proxC.n, c: proxC.c, d: proxC.d, texto: frase(prep(proxC), false, true) };
      const esp = rel.max - rel.min;
      rel.cotaT = esp > 60 ? 'cota entre ' + nf(Math.round(rel.min / 20) * 20) + ' y ' + nf(Math.round(rel.max / 20) * 20) + ' m' : 'cota ' + nf(Math.round(h0 / 10) * 10) + ' m';
      rel.pendT = rel.pend == null ? '' : rel.plano ? 'terreno plano' : (des < 150 && rel.pend < 15 ? 'lomaje, ' : '') + 'pendiente ' + nf(rel.pend < 15 ? Math.max(1, Math.round(rel.pend)) : Math.round(rel.pend / 5) * 5) + ' %';
      rel.ladera = rel.plano ? '' : rel.cumbre ? (rel.cumbre.falda ? 'falda ' + rel.cumbre.falda + ' ' + de(rel.cumbre.c, rel.cumbre.n) : 'en ' + el(rel.cumbre.c, rel.cumbre.n)) : rel.exp ? 'ladera ' + rel.exp : des >= 100 ? 'laderas en varias direcciones' : '';
      rel.texto = may(uno([rel.ladera, rel.pos, rel.cotaT, rel.cumbre && rel.exp && rel.exp !== rel.cumbre.falda ? 'exposición ' + rel.exp : '', rel.pendT]).join(', '));
      out.relieve = rel;
    }

    /* ---- Ríos, lagos y mar ---- */
    const segD = (ax, ay, bx, by, x, y) => { const ux = bx - ax, uy = by - ay, L2 = ux * ux + uy * uy, t = L2 ? Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / L2)) : 0; return [Math.hypot(ax + t * ux - x, ay + t * uy - y), ax + t * ux, ay + t * uy]; };
    const aLinea = (g, cerrado, x, y, o) => { const n = g.length; for (let i = cerrado ? 0 : 2, px = cerrado ? g[n - 2] : g[0], py = cerrado ? g[n - 1] : g[1]; i < n; px = g[i], py = g[i + 1], i += 2) { const s = segD(px, py, g[i], g[i + 1], x, y); if (s[0] < o[0]) { o[0] = s[0]; o[1] = s[1]; o[2] = s[2]; } } return o; };
    const bbD = bb => Math.hypot(Math.max(bb[0], 0, -bb[2]), Math.max(bb[1], 0, -bb[3]));
    const AG = [], porN = new Map(), co = [Infinity, 0, 0];
    for (const o of LN) {
      if (o.t === 3) { const g = linea(o); if (bbD(o.bb) < Math.min(6000, co[0])) aLinea(g, false, 0, 0, co); continue; }
      if (o.t > 1 || !o.n || generico(o.n)) continue;
      const g = linea(o); if (bbD(o.bb) > 5000) continue;
      const q = aLinea(g, false, 0, 0, [Infinity, 0, 0]), k = plano(o.n), v = porN.get(k);
      if (!v) porN.set(k, { n: o.n, c: o.t ? 'estero' : 'rio', d: q[0], x: q[1], y: q[2], ls: [o] }); else { v.ls.push(o); if (q[0] < v.d) { v.d = q[0]; v.x = q[1]; v.y = q[2]; } }
    }
    for (const v of porN.values()) if (v.d <= 5000) AG.push(v);
    for (const o of AGUAS) {
      if (!o.n || generico(o.n) || bbD(o.bb) > 8000) continue;
      const q = [Infinity, 0, 0]; for (const g of ring(o)) aLinea(g, true, 0, 0, q);
      if (q[0] <= 8000) AG.push({ n: o.n, c: o.t, d: out.enAgua && out.enAgua.n === o.n ? 0 : q[0], x: q[1], y: q[2], orilla: q, lago: 1 });
    }
    for (const p of PT) if (p.c === 'lag' && p.n && !generico(p.n) && p.d < 6000 && !AG.some(a => plano(a.n) === plano(p.n))) AG.push({ n: p.n, c: 'lag', d: p.d, x: p.x, y: p.y, lago: 1 });
    AG.sort((a, b) => a.d - b.d);
    const agT = a => {
      const b = brg(a.x, a.y), e = eEn(b);
      if (a.c === 'mar') return 'mar a ' + dist(a.d, e) + (a.d > e ? ' al ' + card8(b) : '');
      if (a.d <= e + 30) return nombre(a.c, a.n) + ' en la zona';
      const r = rumbo(b, a.d, eAl(b)); return nombre(a.c, a.n) + ' a ' + dist(a.d, e) + (r ? ' al ' + r : '');
    };
    /* Para abastecer: el cauce más cercano y el lago o laguna más cercano. */
    const cauce = AG.find(a => !a.lago), lagoC = AG.find(a => a.lago);
    out.agua = [cauce, lagoC].filter(Boolean).sort((a, b) => a.d - b.d);
    if (co[0] < 4000) out.agua.push({ n: '', c: 'mar', d: co[0], x: co[1], y: co[2] });
    out.aguaT = out.agua.map(agT).join('; ');
    if (out.enAgua) { const a = AG.find(q => q.n === out.enAgua.n && q.orilla); if (a) { const b = brg(a.orilla[1], a.orilla[2]); out.enAgua.orilla = dist(a.orilla[0], eEn(b)) + ' al ' + card8(b); } }
    /* A qué lado del río queda: sólo si toda la zona está del mismo lado. */
    const rio = cauce && cauce.d < 4000 && !out.enAgua ? cauce : null;
    if (rio) {
      const b = brg(-rio.x, -rio.y), ds = []; let un = true;
      for (const v of M) { const q = [Infinity, 0, 0]; for (const o of rio.ls) aLinea(o.g, false, v[0], v[1], q); ds.push(q[0]); if (q[0] < 30 || dAng(brg(v[0] - q[1], v[1] - q[2]), b) >= 85) un = false; }
      rio.lado = un ? card8(b) : ''; rio.min = Math.min(...ds); rio.max = Math.max(...ds);
      const dentroZ = rio.d <= sup(brg(rio.x, rio.y)) + 30;
      out.rio = { n: rio.n, c: rio.c, d: rio.d, lado: rio.lado, texto: rio.lado ? 'al ' + rio.lado + ' ' + de(rio.c, rio.n) + ', a ' + dist(rio.d, eEn(b)) : dentroZ ? 'la zona abarca las dos riberas ' + de(rio.c, rio.n) : 'a ' + dist(rio.d, eLargo) + ' ' + de(rio.c, rio.n) };
      if (out.relieve) for (const q of out.relieve.bajo.cam) { let hit = null; for (const a of AG) { if (a.lago || a.d > 3500) continue; const z = [Infinity, 0, 0]; for (const o of a.ls) aLinea(o.g, false, q[0], q[1], z); if (z[0] < 110 && (!hit || z[0] < hit.z)) hit = { z: z[0], a }; } if (hit) { out.relieve.drena = { n: hit.a.n, c: hit.a.c }; break; } }
    }

    /* ---- Acceso por camino ---- */
    const g = datos.grafo;
    if (g && g.E) {
      const ox = ex(g.lo0), oy = ey(g.la0), fx = cx / g.kx, best = new Map(), gx = i => ox + g.X[i] * fx, gy = i => oy + g.Y[i];
      const buscar = radio => {
        const x0 = (-radio - ox) / fx, x1 = (radio - ox) / fx, y0 = -radio - oy, y1 = radio - oy, X = g.X, Y = g.Y;
        for (let i = 0; i < g.E; i++) {
          const a = g.eA[i], b = g.eB[i], xa = X[a], xb = X[b], ya = Y[a], yb = Y[b];
          if ((xa > x1 && xb > x1) || (xa < x0 && xb < x0) || (ya > y1 && yb > y1) || (ya < y0 && yb < y0)) continue;
          const ax = ox + xa * fx, ay = oy + ya, ux = (xb - xa) * fx, uy = yb - ya, L2 = ux * ux + uy * uy; if (!L2) continue;
          const t = Math.max(0, Math.min(1, -(ax * ux + ay * uy) / L2)), qx = ax + t * ux, qy = ay + t * uy, d = Math.hypot(qx, qy), r = g.roads[g.eR[i]], o = best.get(r.rol);
          if (!o || d < o.d) best.set(r.rol, { d, i, t, x: qx, y: qy, ux, uy, r, m: g.eM[i] + t * (g.eN[i] - g.eM[i]) });
        }
      };
      for (const r of [4000, 12000, 40000]) { buscar(r); if (best.size) break; }
      const cs = [...best.values()].sort((a, b) => a.d - b.d).slice(0, 5);
      for (const c of cs) { c.ag = cruzaZ(c.x, c.y); c.sep = separa(c.ag, c.d); c.s = c.d * (c.sep ? 4 : 1) + (c.ag.rios.length ? 400 : 0); }
      cs.sort((a, b) => a.s - b.s);
      const A = cs[0];
      if (A) {
        const inc = A.r.rol, segs = [], lim = A.d + eLargo * 2 + 1500;
        for (let i = 0; i < g.E; i++) if (g.roads[g.eR[i]].rol === inc) { const a = g.eA[i], b = g.eB[i], x1 = gx(a), y1 = gy(a); if (Math.abs(x1) < lim && Math.abs(y1) < lim) segs.push([x1, y1, gx(b), gy(b), g.eM[i], g.eN[i]]); }
        const kms = [], ds = [], bQ = brg(-A.x, -A.y); let unL = true;
        for (const v of M) { let bd = Infinity, km = A.m, bx = A.x, by = A.y; for (const s of segs) { const q = segD(s[0], s[1], s[2], s[3], v[0], v[1]); if (q[0] < bd) { bd = q[0]; const L = Math.hypot(s[2] - s[0], s[3] - s[1]); km = s[4] + (L ? Math.hypot(q[1] - s[0], q[2] - s[1]) / L : 0) * (s[5] - s[4]); bx = q[1]; by = q[2]; } } ds.push(bd); kms.push(km / 1000); if (dAng(brg(v[0] - bx, v[1] - by), bQ) >= 85) unL = false; }
        const dMin = Math.min(...ds), dMax = Math.max(...ds), unLado = A.d >= 25 && dMin > 15 && unL;
        const ac = { rol: inc, nombre: rolN(inc), desc: A.r.desc, d: A.d, min: dMin, max: dMax, km: A.m / 1000, lado: unLado ? card8(bQ) : '', lat: lat + A.y / cy, lon: lon + A.x / cx, rios: A.ag.rios, agua: A.sep ? nomAgua(A.ag) : '' };
        ac.enZona = [...best.values()].filter(c => c !== A && c.d < sup(brg(c.x, c.y)) && c.d < 2500).sort((a, b) => a.d - b.d).slice(0, 2).map(c => rolN(c.r.rol));
        const ext = extremos(A.r.desc), lm = /l[ií]mite/i.test(A.r.desc);
        ac.tramo = ext && !lm ? ext[0] + '–' + ext[1] : '';
        const k0 = Math.min(...kms), k1 = Math.max(...kms), an = k1 - k0;
        ac.kmT = an <= 0.3 ? 'km ' + nf(ac.km, 1) : an <= 1 ? 'cerca del km ' + nf(Math.round(ac.km * 2) / 2, 1).replace(/,0$/, '') : Math.floor(k0) === Math.floor(k1) ? 'cerca del km ' + nf(Math.round(ac.km)) : 'entre km ' + nf(Math.floor(k0)) + ' y ' + nf(Math.ceil(k1));
        ac.sobre = A.d < 25 && eLargo < 100 || (eLargo > 0 && (dMin <= 15 || A.d <= sup(brg(A.x, A.y))));
        ac.posT = ac.sobre ? (eLargo < 100 ? 'sobre el camino' : 'sobre el camino o a menos de ' + techo(dMax, 0)) : 'a ' + dist(A.d, eEn(bQ)) + (unLado ? ' al ' + ac.lado : '') + ' del camino';
        /* La pista o calzada sólo se dice pegado al camino y con zona chica. */
        if (A.d >= 5 && A.d <= 120 && eLargo < A.d && unLado) { const cz = A.r.cz, sg = g.eN[A.i] >= g.eM[A.i] ? 1 : -1, vx = A.ux * sg, vy = A.uy * sg, f = cz[0] === 'D' ? true : cz[0] === 'I' ? false : (vx * -A.y - vy * -A.x) < 0, dv = f ? [vx, vy] : [-vx, -vy]; ac.pista = (cz[0] === 'D' || cz[0] === 'I' ? 'calzada' : 'pista') + ' hacia el ' + card8(brg(dv[0], dv[1])) + (ext && !lm ? ' (' + (f ? ext[1] : ext[0]) + ')' : ''); }
        if (A.d > 150 && isFinite(h0)) { const hq = demXY(A.x, A.y); if (isFinite(hq)) { ac.desnivel = h0 - hq; if (!ac.sobre) ac.pieT = 'desde el camino ' + (Math.abs(ac.desnivel) < 20 ? 'casi a nivel' : (ac.desnivel > 0 ? 'se sube ' : 'se baja ') + nf(Math.round(Math.abs(ac.desnivel) / 10) * 10) + ' m'); } }

        /* Poblados como cruces de la red: sus calles no están en Vialidad. */
        const hubs = [];
        for (const p of usa) {
          const R = p.c === 'ciu' ? 2500 : p.c === 'pue' ? 1500 : p.c === 'loc' && p.pr <= 3 ? 700 : 0; if (!R || p.fuera) continue;
          const nb = new Map(); for (let i = 0; i < g.N; i++) { const dx = gx(i) - p.x; if (dx > R || dx < -R) continue; const dy = gy(i) - p.y; if (dy > R || dy < -R) continue; const d = Math.hypot(dx, dy); if (d > R) continue; for (let j = g.cab[i]; j < g.cab[i + 1]; j++) { const e = g.ar[j]; if (e >= g.E) continue; const k = g.eR[e], o = nb.get(k); if (!o || d < o[1]) nb.set(k, [i, d]); } }
          if (nb.size) hubs.push({ p, nodos: [...nb.values()].map(([n, d]) => [n, d * 1.3]), origen: p.c === 'ciu' || p.c === 'pue' });
          if (hubs.length >= 12) break;
        }
        const rr = rutas(g, A.i, A.t, opt.tope || 60000, hubs), kmL = m => m < 950 ? nf(Math.max(50, Math.round(m / 50) * 50)) + ' m' : nf(m / 1000, 1) + ' km';
        /* Origen: lo primero que se alcanza entre una ruta nacional y una ciudad o pueblo; si no hay, un camino troncal. */
        let or = -1, tipo = '';
        if (principal(inc)) { if (rr.hub >= 0) { or = rr.hub; tipo = 'hub'; } }
        else if (rr.meta >= 0 && !(rr.hub >= 0 && rr.dd[rr.hub] < rr.dd[rr.meta])) { or = rr.meta; tipo = 'ruta'; }
        else if (rr.hub >= 0) { or = rr.hub; tipo = 'hub'; }
        else if (rr.meta2 >= 0 && !troncal(inc)) { or = rr.meta2; tipo = 'ruta'; }
        ac.conectado = or >= 0 || principal(inc);
        if (or >= 0 && rr.dd[or] > 60) {
          const tr = []; let n = or, desde = null;
          if (tipo === 'hub') { const h = hubs[or - g.N].p; desde = { n: h.n, hub: 1 }; }
          else for (let i = g.cab[n]; i < g.cab[n + 1] && !desde; i++) { const e = g.ar[i], r = g.roads[g.rt[e]]; if (!(r.pr || (or === rr.meta2 && rr.meta < 0 && r.tr && r.rol !== inc))) continue; const q = (g.cruces.get(n) || []).find(z => z.rol === r.rol); desde = { rol: r.rol, m: q ? q.m : e < g.E ? (g.eA[e] === n ? g.eM[e] : g.eN[e]) : NaN }; }
          while (n >= 0) {
            const e = rr.pe[n], p = rr.pv[n], px = p < 0 ? A.x : p < g.N ? gx(p) : hubs[p - g.N].p.x, py = p < 0 ? A.y : p < g.N ? gy(p) : hubs[p - g.N].p.y, x0 = n < g.N ? gx(n) : hubs[n - g.N].p.x, y0 = n < g.N ? gy(n) : hubs[n - g.N].p.y;
            const L = p >= 0 ? rr.dd[n] - rr.dd[p] : rr.dd[n], rol = e === -2 ? '' : g.roads[g.rt[e]].rol, u = tr[tr.length - 1];
            if (u && (u.rol === rol || L < 1)) { u.L += L; u.x1 = px; u.y1 = py; } else tr.push({ rol, via: e === -2 ? (n >= g.N ? hubs[n - g.N] : hubs[p - g.N]).p.n : '', L, x0, y0, x1: px, y1: py });
            n = p;
          }
          const tt = [];
          for (const t of tr) { const u = tt[tt.length - 1]; if (u && (u.rol === t.rol || (t.L < 120 && t !== tr[tr.length - 1]) || (!t.rol && t.L < 400))) { u.L += t.L; u.x1 = t.x1; u.y1 = t.y1; } else if (!u && ((t.rol !== inc && t.L < 120) || (!t.rol))) { if (tr.length > 1) continue; tt.push(t); } else tt.push(t); }
          const tf = tt.filter(t => t.rol), total = rr.dd[or];
          if (desde && tf.length) {
            const d0 = g.roads.find(r => r.rol === tf[0].rol);
            const nm = desde.rol ? nombreCruce(tf[0].rol === inc ? A.r.desc : d0 && d0.desc, desde.rol) : '';
            ac.desde = { rol: desde.rol || '', km: isFinite(desde.m) && desde.m > 0 ? desde.m / 1000 : null, nombre: desde.n || nm, total };
            ac.tramos = tf.map(t => ({ rol: t.rol, L: t.L, hacia: card8(brg(t.x1 - t.x0, t.y1 - t.y0)) }));
            const oT = desde.n ? desde.n : rolN(desde.rol) + (ac.desde.km ? ' km ' + nf(ac.desde.km, 1) : '') + (nm ? ' (' + nm + ')' : '');
            ac.llegarT = 'Desde ' + oT + (ac.tramos.length <= 3 ? ': ' + ac.tramos.map((t, i) => (i ? 'cruce ' + rolN(t.rol) + ', ' : 'por ' + rolN(t.rol) + ', ') + kmL(t.L) + ' al ' + t.hacia).join('; ') : ' por ' + lista(uno(ac.tramos.map(t => rolN(t.rol)))) + ': ' + kmL(total));
          }
        }
        /* Cruce más cercano por camino, si no es el último del recorrido ya dicho */
        let cb = null;
        for (const [n, v] of g.cruces) { const d = rr.dd[n]; if (!(d < 8000) || (cb && d >= cb.d)) continue; const z = v.find(q => (q.propio === inc || q.rol === inc) && !/^URB/.test(q.rol + q.propio) ); if (z) cb = { d, otro: z.propio === inc ? z.rol : z.propio, x: gx(n), y: gy(n) }; }
        const ult = ac.tramos && ac.tramos[ac.tramos.length - 1];
        if (cb) {
          ac.cruce = { rol: cb.otro, d: cb.d, hacia: card8(brg(A.x - cb.x, A.y - cb.y)) };
          if (cb.d < Math.max(80, eLargo)) ac.cruceT = 'junto al cruce ' + rolN(inc) + ' con ' + rolN(cb.otro);
          else if (!(ult && ult.rol === inc && Math.abs(ult.L - cb.d) < 300)) ac.cruceT = 'a ' + dist(cb.d, eLargo) + ' del cruce con ' + rolN(cb.otro) + ', hacia el ' + ac.cruce.hacia;
        }
        let pb = null; hubs.forEach((h, i) => { const d = rr.dd[g.N + i]; if (d < 60000 && (!pb || d < pb.d)) pb = { n: h.p.n, d }; });
        if (pb && pb.d > 800 && !(ac.desde && ac.desde.nombre === pb.n)) { ac.poblado = pb; ac.pobladoT = pb.n + ' queda a ' + nf(pb.d / 1000, pb.d < 9950 ? 1 : 0) + ' km por camino'; }
        /* Isla: se llega por mar o lago */
        if (isla) { const f = usa.filter(p => p.c === 'fer' && Math.hypot(p.x, p.y) < 15000).map(prep).filter(p => !p.ag.ancho).sort((a, b) => a.d - b.d)[0]; ac.islaT = 'isla' + (f ? '; embarcadero más cercano: ' + nombre('fer', f.n) + ', a ' + dist(f.d, eLargo) : ''); }
        ac.texto = ac.nombre + (ac.tramo ? ' (' + ac.tramo + ')' : '') + ', ' + ac.kmT + ': ' + ac.posT + (ac.agua ? ', cruzando ' + ac.agua : ac.rios.length && A.d > 200 && !ac.sobre ? ', cruzando ' + lista(ac.rios.slice(0, 2).map(n => el('rio', n))) : '');
        out.acceso = ac;
      }
    }

    /* ---- Alertas ---- */
    const al1 = (t, n) => out.alertas.push({ t, n });
    if (out.enAgua) al1('El punto cae en ' + el(out.enAgua.c, out.enAgua.n) + (out.enAgua.orilla ? '; orilla más cercana a ' + out.enAgua.orilla : ''), 4);
    if (adm.fuera) al1('Fuera de las comunas cargadas: revisa si es mar o territorio argentino', 4);
    else if (adm.limite.length) al1('La zona toca también la comuna de ' + lista(adm.limite), 2);
    for (const f of (datos.areas && (datos.areas.f || datos.areas)) || []) {
      if (!f.n || /bi[oó]sfera|ind[ií]gena|rhrap|urbano/i.test(f.n)) continue;
      const sn = /^(parque nacional|reserva nacional|reserva forestal|monumento natural)/.test(f.t) || /^(parque|reserva) nacional|^monumento natural/i.test(f.n);
      const b = f.b, bb = [ex(b[0] / 1e4), ey(b[1] / 1e4), ex(b[2] / 1e4), ey(b[3] / 1e4)]; if (bbD(bb) > 3000 + eLargo) continue;
      const a = areaN(f);
      if (dentro(f, lat, lon)) al1('Dentro ' + a[1] + a[2], sn ? 3 : 2);
      else if (Z.some(v => dentro(f, lat + v[1] / cy, lon + v[0] / cx))) al1('La zona toca ' + a[0] + a[2], sn ? 3 : 2);
      else { const q = [Infinity, 0, 0]; for (const r of ring({ f })) aLinea(r, true, 0, 0, q); if (q[0] < (sn ? 2000 : 500) + eLargo) al1('A ' + dist(q[0], eLargo) + ' ' + a[1] + a[2], sn ? 2 : 0); }
    }
    const cerca = p => nombre(p.c, p.n) + (p.d <= eEn(brg(p.x, p.y)) ? ' (en la zona)' : ' (' + dist(p.d, eEn(brg(p.x, p.y))) + ')');
    const pobl = usa.filter(p => /^(ciu|pue|loc|cas|bar)$/.test(p.c) && p.d < 1200 + eLargo && !/^(parque|reserva)/i.test(p.n)).sort((a, b) => a.d - b.d).slice(0, 3);
    if (pobl.length) al1('Población cerca: ' + lista(pobl.map(cerca)), 2);
    const inf = usa.filter(p => /^(hos|pos|esc|pow|ter|aer|ind|tur|pis|ant)$/.test(p.c) && p.d < 800 + eLargo).sort((a, b) => a.d - b.d).slice(0, 3);
    if (inf.length) al1('Instalaciones: ' + lista(inf.map(cerca)), 1);
    out.alertas.sort((a, b) => b.n - a.n);

    /* ---- Frase de radio ---- */
    const ac = out.acceso, rel = out.relieve, pz = [], com = adm.comuna || opt.comuna || '', tope = opt.palabras || 30;
    const mete = s => { if (s && palabras(pz.join(', ')) + palabras(s) <= tope) { pz.push(s); return true; } return false; };
    if (com) pz.push('comuna de ' + com);
    if (isla && !(P1 && plano(P1.n).includes(plano(isla.n)))) mete(nombre('isla', isla.n));
    if (out.enAgua) mete('el punto cae en ' + el(out.enAgua.c, out.enAgua.n));
    if (opt.horizonte) mete('en el horizonte, el foco puede estar detrás');
    if (P1) mete((out.entre ? 'entre ' + out.entre[0] + yE(out.entre[1]) + ', ' : '') + out.principal.corto) || mete(out.principal.corto);
    const lejos = ac && ac.d - eLargo > 2500;
    if (ac && !out.enAgua) mete(lejos ? 'sin camino público a menos de ' + nf(Math.floor((ac.d - eLargo) / 1000)) + ' km' : 'acceso por ' + ac.nombre + ' ' + ac.kmT);
    if (rel && rel.ladera && (rel.exp || rel.cumbre)) mete(rel.cumbre && P1 && P1.n === rel.cumbre.n ? (rel.cumbre.falda ? 'falda ' + rel.cumbre.falda : '') : rel.ladera) || mete(rel.exp ? 'ladera ' + rel.exp : '');
    if (eLargo >= 300) mete('error ' + largo(Math.max(paso(eLargo), Math.round(eLargo / paso(eLargo)) * paso(eLargo)), paso(eLargo)));
    if (!out.entre && out.refs[1]) mete(out.refs[1].corto);
    if (rel) mete(rel.cotaT);
    out.radio = may(pz.join(', ')) + (pz.length ? '.' : ''); out.radioN = palabras(out.radio);

    /* ---- Ficha ---- */
    const F = (k, v) => { if (v) out.ficha.push([k, may(v)]); };
    F('Sector', com ? (isla ? may(nombre('isla', isla.n)) + ', comuna de ' : 'Comuna de ') + com + (adm.provincia ? ', provincia de ' + adm.provincia : '') : '');
    if (P1) F('Referencia', out.entre ? out.triang : out.principal.texto);
    F('También', out.refs.slice(1).map(r => r.texto).join('; '));
    if (rel) F('Relieve', rel.texto + (rel.drena ? '. Escurre ' + al(rel.drena.c, rel.drena.n) : ''));
    if (out.rio) F('Río', out.rio.texto);
    if (ac && !out.enAgua) {
      F('Acceso', ac.texto + (ac.pista ? ', del lado de la ' + ac.pista : '') + (ac.pieT ? '; ' + ac.pieT : '') + (ac.enZona.length ? '. También pasa por la zona ' + lista(ac.enZona) : '') + (ac.d > 2500 ? '. Sólo red de Vialidad: puede haber caminos interiores' : ''));
      F('Cómo llegar', [ac.islaT, ac.llegarT, ac.cruceT, ac.pobladoT].filter(Boolean).map(may).join('. '));
    }
    F('Agua', out.aguaT);
    if (out.alertas.length) F('Ojo', out.alertas.slice(0, 5).map(a => a.t).join('. '));
    out.lineas = out.ficha.map(([k, v]) => k + ': ' + v);
    return out;
  }

  const Refer = { refer, grafo, claves, dentro, generico, dist, techo, rumbo, palabras, extremos, nombreCruce, nombre, de, el, rolN };
  if (typeof module !== 'undefined' && module.exports) module.exports = Refer; else root.Refer = Refer;
})(typeof window !== 'undefined' ? window : globalThis);
