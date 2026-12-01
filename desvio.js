/* Curva de desvío de la brújula (como la tabla de desvíos náutica): se mide con una vuelta de ida y otra de regreso contra el giroscopio. */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const n360 = a => ((a % 360) + 360) % 360;
  const sg = a => ((a % 360) + 540) % 360 - 180;

  /* ---------- Álgebra mínima ---------- */
  function resuelve(A, b) {
    const n = b.length, M = A.map((r, i) => r.concat(b[i]));
    for (let i = 0; i < n; i++) {
      let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
      if (Math.abs(M[p][i]) < 1e-14) return null;
      [M[i], M[p]] = [M[p], M[i]];
      for (let k = 0; k < n; k++) if (k !== i) { const f = M[k][i] / M[i][i]; if (f) for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  function inversa(A) {
    const n = A.length, cols = [];
    for (let j = 0; j < n; j++) { const e = new Array(n).fill(0); e[j] = 1; const c = resuelve(A, e); if (!c) return null; cols.push(c); }
    return A.map((_, i) => cols.map(c => c[i]));
  }

  /* ---------- Vuelta completa: curva de desvío por mínimos cuadrados ---------- */
  /* pares: [{t (s), az (rumbo brújula), g (rumbo giroscopio)}]. Ajusta además deriva, escala del giroscopio y retardo tau de la brújula. A no es observable. */
  function curva(pares, o) {
    o = Object.assign({ taus: [0, 0.5, 1, 2, 3, 5, 8, 12, 18], sB: 8, sD: 3, sDer: 0.05, sEsc: 0.006, sR: 0.8, tCor: 2 }, o);
    if (pares.length < 20) return { error: 'pocos datos' };
    const p0 = pares[0]; let u = 0, gp = p0.g;
    const P = pares.map(p => { u += sg(p.g - gp); gp = p.g; return { t: p.t - p0.t, u, d: sg(p.az - p.g - (p0.az - p0.g)) }; });
    let psi0 = p0.az - p0.g; const umin = Math.min(...P.map(p => p.u)), umax = Math.max(...P.map(p => p.u));
    const bins = new Set(P.map(p => Math.floor(n360(p.u) / 15)));
    let ajustes = [];
    for (let it = 0; it < 2; it++) {
      ajustes = [];
      for (const tau of o.taus) {
        const f = [0, 0, 0, 0]; let tp = null;
        const filas = P.map(p => {
          const a = (p0.g + p.u + psi0) * D2R, r = [Math.sin(a), Math.cos(a), Math.sin(2 * a), Math.cos(2 * a)];
          if (tp == null || tau === 0) r.forEach((v, i) => { f[i] = v; }); else { const k = 1 - Math.exp(-(p.t - tp) / tau); for (let i = 0; i < 4; i++) f[i] += (r[i] - f[i]) * k; }
          tp = p.t; return [1, ...f, p.t, p.u];
        });
        const n = 7, N = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
        const wt = Math.min(1, (P[P.length - 1].t / o.tCor + 1) / P.length) / o.sR ** 2;
        filas.forEach((h, k) => { for (let i = 0; i < n; i++) { b[i] += wt * h[i] * P[k].d; for (let j = 0; j < n; j++) N[i][j] += wt * h[i] * h[j]; } });
        const pr = [1e-6, o.sB ** -2, o.sB ** -2, o.sD ** -2, o.sD ** -2, o.sDer ** -2, o.sEsc ** -2];
        pr.forEach((v, i) => { N[i][i] += v; });
        const x = resuelve(N, b); if (!x) continue;
        const res = P.map((p, k) => p.d - filas[k].reduce((s, v, i) => s + v * x[i], 0)), ss = res.reduce((s, v) => s + v * v, 0);
        ajustes.push({ tau, x, rms: Math.sqrt(ss / P.length), costo: wt * ss + pr.reduce((s, v, i) => s + (i ? v * x[i] * x[i] : 0), 0), C: inversa(N) });
      }
      ajustes.sort((p, q) => p.costo - q.costo);
      psi0 = p0.az - p0.g + ajustes[0].x[0];
    }
    ajustes.forEach(m => { m.w = Math.exp(-(m.costo - ajustes[0].costo) / 2); });
    const sw = ajustes.reduce((s, m) => s + m.w, 0), mix = new Array(7).fill(0);
    ajustes.forEach(m => m.x.forEach((v, i) => { mix[i] += m.w / sw * v; }));
    const [, B, Cc, Dd, Ee] = mix, mejor = { tau: ajustes.reduce((s, m) => s + m.w / sw * m.tau, 0), rms: ajustes[0].rms, x: mix };
    let amp = 0, err = 0;
    const del = a => B * Math.sin(a * D2R) + Cc * Math.cos(a * D2R) + Dd * Math.sin(2 * a * D2R) + Ee * Math.cos(2 * a * D2R);
    for (let a = 0; a < 360; a += 10) {
      amp = Math.max(amp, Math.abs(del(a)));
      const h = [0, Math.sin(a * D2R), Math.cos(a * D2R), Math.sin(2 * a * D2R), Math.cos(2 * a * D2R), 0, 0]; let v = 0;
      for (const m of ajustes) { let q = 0, d = 0; for (let i = 0; i < 7; i++) { d += h[i] * (m.x[i] - mix[i]); for (let j = 0; j < 7; j++) q += h[i] * h[j] * m.C[i][j]; } v += m.w / sw * (q + d * d); }
      err = Math.max(err, Math.sqrt(v));
    }
    const dd = P.map(p => p.d);
    return { B, C: Cc, D: Dd, E: Ee, tau: mejor.tau, deriva: mejor.x[5] * 60, amp, error: err, rms: mejor.rms, cruda: (Math.max(...dd) - Math.min(...dd)) / 2, vuelta: umax - umin, cobertura: bins.size / 24, suficiente: bins.size >= 20 && umax - umin >= 330 && err < 2 && mejor.rms < 2, delta: del };
  }

  const delta = (c, a) => c.B * Math.sin(a * D2R) + c.C * Math.cos(a * D2R) + c.D * Math.sin(2 * a * D2R) + c.E * Math.cos(2 * a * D2R);
  /* La curva está en función del rumbo sin desvío: se despeja por iteración. */
  function quita(c, az) { let m = az; for (let i = 0; i < 12; i++) m = az - delta(c, m); return n360(m); }
  const pone = (c, m) => n360(m + delta(c, m));

  const Desvio = { curva, delta, quita, pone };
  if (typeof module !== 'undefined' && module.exports) module.exports = Desvio; else root.Desvio = Desvio;
})(typeof window !== 'undefined' ? window : globalThis);
