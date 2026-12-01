// Descarga la Red Vial de Vialidad (MOP) para las regiones indicadas y la guarda en celdas de 0,1°.
// Uso: REGIONES="Los Lagos,Los Ríos" node tools/build-vial.mjs   (MOCK=archivo.json para pruebas sin red)
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://services.arcgis.com/r7t1P5pnkoOLRdhr/ArcGIS/rest/services/Red_Vial/FeatureServer/0/query';
const OUT = process.env.OUT || 'data/vial';
const PAGE = 400;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const wanted = (process.env.REGIONES || 'Los Lagos,Los Ríos').split(',').map(norm).filter(Boolean);

async function q(params) {
  const body = new URLSearchParams({ ...params, f: 'json' });
  for (let a = 0; a < 5; a++) {
    try {
      const r = await fetch(BASE, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error));
      return j;
    } catch (e) { console.warn('reintento', a + 1, e.message.slice(0, 200)); await sleep(3000 * (a + 1)); }
  }
  throw new Error('La consulta falló varias veces');
}

async function fetchRegion(region) {
  const where = `REGION = '${region.replace(/'/g, "''")}'`;
  const { count } = await q({ where, returnCountOnly: true });
  console.log(`${region}: ${count} tramos`);
  const feats = [];
  for (let off = 0; off < count; off += PAGE) {
    const base = { where, outFields: 'ROL,NOMBRE_CAMINO,CALZADA,KM_I,KM_F', returnGeometry: true, returnM: true, outSR: 4326, geometryPrecision: 6, orderByFields: 'OBJECTID', resultOffset: off, resultRecordCount: PAGE };
    let j;
    try { j = await q({ ...base, maxAllowableOffset: 0.00005 }); } catch (e) { j = await q(base); }
    feats.push(...(j.features || []));
    console.log(`  ${Math.min(off + PAGE, count)}/${count}`);
  }
  return feats;
}

const R = 6371008.8, D2R = Math.PI / 180;
const dist = (a, b) => { const x = (b[0] - a[0]) * D2R * Math.cos((a[1] + b[1]) / 2 * D2R), y = (b[1] - a[1]) * D2R; return Math.hypot(x, y) * R; };
const cellKey = (lon, lat) => Math.floor(lat * 10) + '_' + Math.floor(lon * 10);

function build(regionFeats) {
  const cells = new Map(), regions = [];
  const getCell = k => { if (!cells.has(k)) cells.set(k, { roads: new Map(), r: [], l: [], cur: new Map() }); return cells.get(k); };
  let fid = 0, nv = 0;
  for (const [name, feats] of regionFeats) {
    const bb = [90, 180, -90, -180];
    for (const f of feats) {
      fid++;
      const a = f.attributes || {}, rol = String(a.ROL || '').trim();
      if (!rol || /^S\/R/i.test(rol) || !f.geometry || !f.geometry.paths) continue;
      const desc = String(a.NOMBRE_CAMINO || '').replace(/^-$/, ''), cz = String(a.CALZADA || ''), rkey = rol + '|' + desc + '|' + cz;
      f.geometry.paths.forEach((p, pi) => {
        if (p.length < 2) return;
        // M faltante: se interpola linealmente con KM_I/KM_F a lo largo del trazado
        if (p.some(v => !Number.isFinite(v[2]))) {
          const cum = [0]; for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + dist(p[i - 1], p[i]));
          const tot = cum[cum.length - 1] || 1;
          p.forEach((v, i) => { v[2] = (a.KM_I || 0) + ((a.KM_F || 0) - (a.KM_I || 0)) * cum[i] / tot; });
        }
        const pid = fid + '_' + pi;
        for (const v of p) { bb[0] = Math.min(bb[0], v[1]); bb[1] = Math.min(bb[1], v[0]); bb[2] = Math.max(bb[2], v[1]); bb[3] = Math.max(bb[3], v[0]); }
        const enc = v => [Math.round(v[0] * 1e5), Math.round(v[1] * 1e5), Math.round(v[2])];
        for (let i = 0; i < p.length - 1; i++) {
          const A = p[i], B = p[i + 1];
          for (const k of new Set([cellKey(A[0], A[1]), cellKey(B[0], B[1])])) {
            const c = getCell(k), st = c.cur.get(pid);
            if (st && st.last === i - 1) { st.line.push(...enc(B)); st.last = i; nv++; continue; }
            if (!c.roads.has(rkey)) { c.roads.set(rkey, c.r.length); c.r.push([rol, desc, cz]); }
            const line = [c.roads.get(rkey), ...enc(A), ...enc(B)]; nv += 2;
            c.l.push(line); c.cur.set(pid, { line, last: i });
          }
        }
      });
    }
    regions.push({ name, bbox: bb.map(x => +x.toFixed(4)) });
  }
  return { cells, regions, nv };
}

const regionFeats = [];
if (process.env.MOCK) {
  const m = JSON.parse(fs.readFileSync(process.env.MOCK, 'utf8'));
  for (const [name, feats] of Object.entries(m)) regionFeats.push([name, feats]);
} else {
  const d = await q({ where: '1=1', outFields: 'REGION', returnDistinctValues: true, returnGeometry: false });
  const all = (d.features || []).map(f => f.attributes.REGION).filter(Boolean);
  console.log('Regiones disponibles:', all.join(' | '));
  const regs = all.filter(r => wanted.some(w => norm(r).includes(w)));
  if (!regs.length) throw new Error('Ninguna región coincide con ' + wanted.join(', '));
  for (const r of regs) regionFeats.push([r, await fetchRegion(r)]);
}

const { cells, regions, nv } = build(regionFeats);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'c'), { recursive: true });
let bytes = 0;
for (const [k, c] of cells) {
  const s = JSON.stringify({ r: c.r, l: c.l });
  fs.writeFileSync(path.join(OUT, 'c', k + '.json'), s);
  bytes += s.length;
}
const index = { v: new Date().toISOString().slice(0, 16).replace(/\D/g, ''), date: new Date().toISOString(), source: 'Dirección de Vialidad, MOP (Red_Vial, ArcGIS Online)', cell: 0.1, regions, cells: [...cells.keys()].sort() };
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
fs.writeFileSync(path.join(OUT, 'pack.json'), JSON.stringify(Object.fromEntries([...cells].map(([k, c]) => [k, { r: c.r, l: c.l }]))));
console.log(`Listo: ${cells.size} celdas, ${nv} vértices, ${(bytes / 1048576).toFixed(1)} MB`);
