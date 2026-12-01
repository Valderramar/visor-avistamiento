const puppeteer = require('puppeteer-core');
const { PNG } = require('pngjs');
const http = require('http'), fs = require('fs'), path = require('path');
const Geo = require('../geo.js');
const ROOT = path.resolve(__dirname, '..'), SHOTS = path.join(__dirname, 'shots');
const OBS = { lat: -41.47, lon: -72.94 };
const [HLAT, HLON] = Geo.destination(OBS.lat, OBS.lon, 45, 6000);
const terrain = (lat, lon) => 50 + 420 * Math.exp(-(Geo.distance(lat, lon, HLAT, HLON) ** 2) / (2 * 1500 ** 2));
function tilePng(z, x, y) {
  const png = new PNG({ width: 256, height: 256 }), n = 2 ** z;
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const lon = (x + (i + 0.5) / 256) / n * 360 - 180;
    const yy = (y + (j + 0.5) / 256) / n, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * yy))) * 180 / Math.PI;
    const v = terrain(lat, lon) + 32768, k = (j * 256 + i) * 4;
    png.data[k] = Math.floor(v / 256); png.data[k + 1] = Math.floor(v % 256); png.data[k + 2] = Math.floor((v % 1) * 256); png.data[k + 3] = 255;
  }
  return PNG.sync.write(png);
}
const solid = (() => { const p = new PNG({ width: 256, height: 256 }); for (let k = 0; k < p.data.length; k += 4) { p.data[k] = 200; p.data[k + 1] = 214; p.data[k + 2] = 190; p.data[k + 3] = 255; } return PNG.sync.write(p); })();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.startsWith('/data/ref/')) { r.writeHead(404); return r.end(); } if (p.endsWith('/')) p += 'index.html'; const f = p.startsWith('/data/vial/') ? path.join(__dirname, '.vialout', p.slice(11)) : path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(8099);
const HIT = { lat: -41.44623, lon: -72.90830 };
function roadMock() {
  const line = (offE, from, to) => { const g = []; for (let s = from; from < to ? s <= to : s >= to; s += from < to ? 500 : -500) { const p = Geo.destination(HIT.lat, HIT.lon, 0, s), q = Geo.destination(p[0], p[1], 90, offE); g.push({ lat: q[0], lon: q[1] }); } return g; };
  const els = [{ type: 'node', lat: -41.45, lon: -72.92, tags: { name: 'Localidad A', place: 'hamlet' } }, { type: 'node', lat: -41.42, lon: -72.86, tags: { name: 'Pueblo B', place: 'village' } }];
  els.push({ type: 'way', tags: { highway: 'motorway', ref: '5', name: 'Ruta 5 Sur', oneway: 'yes' }, geometry: line(150, 4000, -4000) });
  els.push({ type: 'way', tags: { highway: 'motorway', ref: '5', name: 'Ruta 5 Sur', oneway: 'yes' }, geometry: line(175, -4000, 4000) });
  els.push({ type: 'way', tags: { highway: 'unclassified', name: 'Camino vecinal' }, geometry: [{ lat: HIT.lat - 0.002, lon: HIT.lon - 0.01 }, { lat: HIT.lat - 0.002, lon: HIT.lon - 0.004 }] });
  for (let k = -3; k <= 2; k++) { const sN = k * 1000 + 400, p = Geo.destination(HIT.lat, HIT.lon, 0, sN), q = Geo.destination(p[0], p[1], 90, 162); els.push({ type: 'node', lat: q[0], lon: q[1], tags: { highway: 'milestone', distance: String(905 - sN / 1000) } }); }
  return els;
}
// Red vial de prueba: se construye con el mismo script de producción a partir de un fixture
require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'tools', 'build-vial.mjs')], { stdio: 'inherit', env: { ...process.env, MOCK: path.join(__dirname, 'fixtures', 'mock-vial.json'), OUT: path.join(__dirname, '.vialout') } });
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const errors = [];
  const browser = await puppeteer.launch({ executablePath: require('./_chrome.js'), headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-gpu'] });
  const ctx = browser.defaultBrowserContext();
  await ctx.overridePermissions('http://localhost:8099', ['geolocation', 'camera', 'accelerometer', 'gyroscope', 'magnetometer']);
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setGeolocation({ latitude: OBS.lat, longitude: OBS.lon, accuracy: 6 });
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    const u = new URL(req.url());
    if (u.hostname === 'localhost') return req.continue();
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (u.hostname === 's3.amazonaws.com') { const [z, x, y] = u.pathname.split('/').slice(-3).map(s => parseInt(s)); return req.respond({ status: 200, headers: cors, contentType: 'image/png', body: tilePng(z, x, y) }); }
    if (u.hostname === 'nominatim.openstreetmap.org') return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ display_name: 'Sector prueba, Comuna prueba, Región de Los Lagos', address: { village: 'Sector prueba', city: 'Comuna prueba', state: 'Región de Los Lagos' } }) });
    if (u.hostname === 'overpass-api.de') {
      const body = decodeURIComponent((req.postData() || '').replace(/\+/g, ' '));
      const els = body.includes('volcano') ? [
        { lat: HLAT, lon: HLON, tags: { name: 'Cerro de prueba', natural: 'volcano', ele: '470' } },
        { lat: -41.2, lon: -72.6, tags: { name: 'Volcán lejano de prueba', natural: 'volcano', ele: '2000' } },
        { lat: -41.6, lon: -72.8, tags: { name: 'Cerro sur de prueba', natural: 'peak', ele: '900' } }]
        : roadMock();
      return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ elements: els }) });
    }
    if (u.hostname === 'services.arcgis.com' && process.env.NO_ONLINE) return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: { code: 500 } }) });
    if (u.hostname === 'services.arcgis.com') {
      const path = (offE, m0) => { const g = []; for (let sN = 4000; sN >= -4000; sN -= 250) { const p = Geo.destination(HIT.lat, HIT.lon, 0, sN), q = Geo.destination(p[0], p[1], 90, offE); g.push([+q[1].toFixed(6), +q[0].toFixed(6), m0 - sN]); } return g; };
      const tp = []; for (let x = -3000; x <= 0; x += 500) { const p = Geo.destination(HIT.lat, HIT.lon, 0, 400), q = Geo.destination(p[0], p[1], 90, x); tp.push([+q[1].toFixed(6), +q[0].toFixed(6), 5000 + x]); }
      const feats = [
        { attributes: { ROL: 'Ruta 5', NOMBRE_CAMINO: 'Longitudinal Sur, Sector: Lanco (Límite Regional) - Pichirropulli (Límite Regional)', CALZADA: 'D', KM_I: 896000, KM_F: 904000 }, geometry: { paths: [path(150, 900000)] } },
        { attributes: { ROL: 'Ruta 5', NOMBRE_CAMINO: 'Longitudinal Sur, Sector: Lanco (Límite Regional) - Pichirropulli (Límite Regional)', CALZADA: 'I', KM_I: 896000, KM_F: 904000 }, geometry: { paths: [path(175, 900000)] } },
        { attributes: { ROL: 'T-732', NOMBRE_CAMINO: 'Camino de prueba', CALZADA: 'Única', KM_I: 2000, KM_F: 5000 }, geometry: { paths: [tp] } }];
      return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ hasM: true, features: feats }) });
    }
    if (/opentopomap|arcgisonline/.test(u.hostname)) return req.respond({ status: 200, headers: cors, contentType: 'image/png', body: solid });
    if (u.hostname === 'fonts.googleapis.com') return req.respond({ status: 200, contentType: 'text/css', body: '' });
    return req.abort();
  });
  await page.goto('http://localhost:8099/', { waitUntil: 'load' });
  await page.screenshot({ path: SHOTS + '/1_start.png' });
  await page.click('#bStart');
  // orientación sintética: teléfono vertical, sin giro lateral
  const aim = async (trueAz, el, bias = 0) => {
    const dec = Geo.declination(await page.evaluate(() => window.DECL), OBS.lat, OBS.lon, Geo.decimalYear(new Date()));
    const mag = trueAz - dec + bias;
    await page.evaluate((alpha, beta) => {
      clearInterval(window.__iv);
      window.__iv = setInterval(() => {
        const n = () => (Math.random() - 0.5) * 0.15;
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: (alpha + n() + 360) % 360, beta: beta + n(), gamma: n(), absolute: true }));
      }, 30);
    }, ((360 - mag) % 360 + 360) % 360, 90 + el);
  };
  await aim(45, 2.0);
  await sleep(3200);
  const hud = await page.evaluate(() => ({ az: document.querySelector('#az').textContent, el: document.querySelector('#el').textContent, src: window.__visor.S.src, fixDisabled: document.querySelector('#bFix').disabled, gps: document.querySelector('#sGps').textContent, alt: document.querySelector('#sAlt').textContent }));
  console.log('HUD', hud);
  await page.screenshot({ path: SHOTS + '/2_hud.png' });
  await page.click('#bFix');
  await page.waitForFunction(() => window.__visor.S.last && (window.__visor.S.last.hit || window.__visor.S.last.err) && document.querySelector('#resMap'), { timeout: 15000 });
  await sleep(900);
  const r1 = await page.evaluate(() => { const r = window.__visor.S.last; return { hit: r.hit, near: r.near, far: r.far, h0: r.h0, az: r.az, el: r.el, err: r.err, demSrc: r.demSrc, sector: r.sector, ref: r.ref, road: r.road, report: window.__visor.report(r) }; });
  console.log('ROAD', JSON.stringify(r1.road), '\nREPORT\n' + r1.report);
  // esperado en Node con el terreno analítico
  const pts = Geo.profilePoints(OBS.lat, OBS.lon, r1.az, 30000, 15), H = pts.map(p => terrain(p.p[0], p.p[1]));
  const exp = Geo.intersectProfile(pts, H, r1.h0, r1.el, 0.13, 60);
  console.log('EXPECTED d', exp.d.toFixed(1), 'h', exp.h.toFixed(1), '| app d', r1.hit && r1.hit.d.toFixed(1), 'h', r1.hit && r1.hit.h.toFixed(1));
  await page.screenshot({ path: SHOTS + '/3_result_top.png' });
  await page.evaluate(() => document.querySelector('#resBody').scrollTo(0, 560));
  await sleep(400);
  await page.screenshot({ path: SHOTS + '/4_result_map.png' });
  await page.evaluate(() => document.querySelector('#resBody').scrollTo(0, 99999));
  await sleep(300);
  await page.screenshot({ path: SHOTS + '/5_result_bottom.png' });
  await page.click('#rSave');
  await page.click('#rNew'); await sleep(500);
  // segunda visual desde 6 km al norte
  const O2 = Geo.destination(OBS.lat, OBS.lon, 0, 6000);
  await page.setGeolocation({ latitude: O2[0], longitude: O2[1], accuracy: 5 });
  await sleep(2500);
  const pos2 = await page.evaluate(() => window.__visor.S.pos);
  console.log('POS2', pos2);
  const az2 = Geo.bearing(O2[0], O2[1], r1.hit.lat, r1.hit.lon);
  await aim(az2, 1.0); await sleep(1500);
  await page.click('#bFix');
  await page.waitForFunction(id => window.__visor.S.last && window.__visor.S.last.obs.lat < -41.42 === false && (window.__visor.S.last.hit || window.__visor.S.last.err), { timeout: 15000 });
  await sleep(600);
  await page.click('#rSave'); await page.click('#rNew'); await sleep(500);
  await page.click('#bLog'); await sleep(500);
  const boxes = await page.$$('#logList input[type=checkbox]');
  for (const b of boxes.slice(0, 2)) await b.click();
  await page.click('#lCross'); await sleep(900);
  const cross = await page.evaluate(() => document.querySelector('#crossOut').innerText);
  const cp = (await page.evaluate(() => (document.querySelector('#crossOut').innerText.match(/(-?\d+\.\d+), (-?\d+\.\d+)/) || []).slice(1).map(Number)));
  console.log('CROSS', cross.split('\n').slice(0, 4).join(' | '), '| err vs hit1 (m):', Geo.distance(cp[0], cp[1], r1.hit.lat, r1.hit.lon).toFixed(1));
  await page.screenshot({ path: SHOTS + '/6_log_cross.png' });
  const kml = await page.evaluate(() => window.__visor.kml());
  fs.writeFileSync(path.join(__dirname, 'test.kml'), kml);
  await page.click('#sh-log [data-close]'); await sleep(500);
  // calibración con sesgo de +3°
  await page.setGeolocation({ latitude: OBS.lat, longitude: OBS.lon, accuracy: 5 }); await sleep(2000);
  await page.click('#bCal'); await sleep(1500);
  await page.screenshot({ path: SHOTS + '/7_cal_list.png' });
  await page.evaluate(() => [...document.querySelectorAll('#calList .item')].find(b => b.innerText.includes('Cerro de prueba')).click()); await sleep(1500);
  const tAz = Geo.bearing(OBS.lat, OBS.lon, HLAT, HLON);
  const tEl = await page.evaluate(() => window.__visor.S.target.expEl);
  await aim(tAz + 1.2, tEl - 0.4, 3); await sleep(1200);
  await page.screenshot({ path: SHOTS + '/8_cal_guide.png' });
  await aim(tAz, tEl, 3); await sleep(1500);
  await page.click('#bFix'); await sleep(600);
  const cal = await page.evaluate(() => window.__visor.S.cal);
  console.log('CAL', JSON.stringify(cal), 'sensor bias (expect -3):', ((cal.dAz - cal.dec + 540) % 360 - 180).toFixed(2), 'dEl (expect ~0):', cal.dEl.toFixed(3));
  await page.click('#bSet'); await sleep(600);
  await page.screenshot({ path: SHOTS + '/9_settings.png' });
  await page.click('#sh-set [data-close]'); await sleep(500);
  // ---- Modo vehículo: brújula desviada 180°, giroscopio con yaw arbitrario (+57°)
  const decV = Geo.declination(await page.evaluate(() => window.DECL), OBS.lat, OBS.lon, Geo.decimalYear(new Date()));
  const aimVeh = async (trueAz, el) => {
    await page.evaluate((aAbs, aRel, beta) => {
      clearInterval(window.__iv);
      window.__iv = setInterval(() => {
        const n = () => (Math.random() - 0.5) * 0.15;
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: (aAbs + n() + 360) % 360, beta: beta + n(), gamma: n(), absolute: true }));
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: (aRel + n() + 360) % 360, beta: beta + n(), gamma: n(), absolute: false }));
      }, 30);
    }, ((360 - (trueAz - decV + 180)) % 360 + 360) % 360, ((360 - (trueAz + 57)) % 360 + 360) % 360, 90 + el);
  };
  await page.click('#sMode'); await sleep(400);
  await aimVeh(45, 2.0); await sleep(1200);
  const vh0 = await page.evaluate(() => ({ az: document.querySelector('#az').textContent, card: document.querySelector('#card').textContent, chip: document.querySelector('#sCal').textContent, fixDisabled: document.querySelector('#bFix').disabled, calTxt: document.querySelector('#bCalTxt').textContent }));
  console.log('VEH no anchor', vh0);
  await page.click('#bCal'); await sleep(1200);
  await page.screenshot({ path: SHOTS + '/10_veh_anchor_sheet.png' });
  await page.evaluate(() => [...document.querySelectorAll('#calList .item')].find(b => b.innerText.includes('Cerro de prueba')).click()); await sleep(1200);
  const tEl2 = await page.evaluate(() => window.__visor.S.target.expEl);
  await aimVeh(tAz, tEl2); await sleep(1500);
  await page.click('#bFix'); await sleep(600);
  const anc = await page.evaluate(() => window.__visor.S.anchor);
  console.log('ANCHOR landmark dAz (expect -57):', anc && anc.dAz.toFixed(2));
  await aimVeh(45, 2.0); await sleep(1500);
  await page.screenshot({ path: SHOTS + '/11_veh_hud.png' });
  await page.click('#bFix');
  await page.waitForFunction(() => window.__visor.S.last && window.__visor.S.last.how === 'anchor' && (window.__visor.S.last.hit || window.__visor.S.last.err), { timeout: 15000 });
  await sleep(500);
  const rv = await page.evaluate(() => { const r = window.__visor.S.last; return { az: r.az, hit: r.hit, how: window.__visor.report(r).split('\n').pop() }; });
  console.log('VEH fix az', rv.az.toFixed(2), 'dist to hit1 (m):', Geo.distance(rv.hit.lat, rv.hit.lon, r1.hit.lat, r1.hit.lon).toFixed(1), '|', rv.how);
  await page.click('#rNew'); await sleep(500);
  // anclaje con el rumbo del camino: avanzar a 20 m/s con rumbo 10°
  await aimVeh(10, 0);
  await page.click('#bCal'); await sleep(800);
  for (let i = 0; i <= 8; i++) { const p = Geo.destination(OBS.lat, OBS.lon, 10, i * 10); await page.setGeolocation({ latitude: p[0], longitude: p[1], accuracy: 4 }); await sleep(500); }
  await page.click('#bCourse'); await sleep(500);
  const anc2 = await page.evaluate(() => window.__visor.S.anchor);
  console.log('ANCHOR course', anc2 && anc2.name, 'dAz (expect -57):', anc2 && anc2.dAz.toFixed(2));
  // flujo de un toque: sin ancla, detenido -> abre hitos; en movimiento -> ancla con el camino
  await page.evaluate(() => { window.__visor.S.anchor = null; window.__visor.S.track = []; });
  await sleep(600);
  const st1 = await page.evaluate(() => ({ btn: document.querySelector('#bFix').textContent, dis: document.querySelector('#bFix').disabled, g: document.querySelector('#gDelta').textContent, info: document.querySelector('#gInfo').textContent }));
  console.log('UNANCHORED stopped', st1);
  await page.screenshot({ path: SHOTS + '/12_veh_unanchored.png' });
  await page.click('#bFix'); await sleep(700);
  console.log('tap stopped opens sheet:', await page.evaluate(() => document.querySelector('#sh-cal').classList.contains('open')));
  await page.click('#sh-cal [data-close]'); await sleep(400);
  const B = Geo.destination(OBS.lat, OBS.lon, 10, 200);
  for (let i = 0; i <= 8; i++) { const p = Geo.destination(B[0], B[1], 10, i * 12); await page.setGeolocation({ latitude: p[0], longitude: p[1], accuracy: 4 }); await sleep(500); }
  const st2 = await page.evaluate(() => ({ btn: document.querySelector('#bFix').textContent, g: document.querySelector('#gDelta').textContent }));
  console.log('UNANCHORED moving', st2);
  await page.screenshot({ path: SHOTS + '/13_veh_moving.png' });
  await page.click('#bFix'); await sleep(500);
  const st3 = await page.evaluate(() => ({ anchor: window.__visor.S.anchor && window.__visor.S.anchor.dAz.toFixed(2), btn: document.querySelector('#bFix').textContent, guideHidden: document.querySelector('#guide').classList.contains('hidden'), az: document.querySelector('#az').textContent }));
  console.log('AFTER one-tap anchor (expect dAz -57, Fijar, az 10,0°)', st3);
  // horizonte: mira por encima del cerro
  await page.evaluate(() => { const v = window.__visor; v.S.set.rumbo = 'brujula'; });
  await page.evaluate(() => window.__visor.fix({ az: 45, el: 5 }));
  await page.waitForFunction(() => window.__visor.S.last && window.__visor.S.last.how === 'manual' && (window.__visor.S.last.hit || window.__visor.S.last.err) && document.querySelector('#resMap'), { timeout: 15000 });
  await sleep(1200);
  const hz = await page.evaluate(() => { const r = window.__visor.S.last; return { hit: r.hit, above: r.above, behind: r.behind, near: r.near, poly: r.poly, rep: window.__visor.report(r).split('\n').filter(l => /Punto|Distancia/.test(l)) }; });
  console.log('HORIZON', JSON.stringify(hz));
  await page.screenshot({ path: SHOTS + '/14_horizon_top.png' });
  await page.evaluate(() => document.querySelector('#resBody').scrollTo(0, 700)); await sleep(500);
  await page.screenshot({ path: SHOTS + '/15_horizon_map.png' });
  // comparar con punto real y calibrar con él
  await page.evaluate(() => { const v = window.__visor; v.S.cal = null; v.S.set.rumbo = 'brujula'; });
  await page.click('#rNew').catch(() => {}); await sleep(400);
  await aim(45, 2.0); await sleep(1500);
  await page.click('#bFix');
  await page.waitForFunction(() => window.__visor.S.last && window.__visor.S.last.how === 'decl' && window.__visor.S.last.hit && document.querySelector('#rCmp'), { timeout: 15000 });
  await sleep(800);
  const T = Geo.destination(OBS.lat, OBS.lon, 47, 3900);
  await page.evaluate((a, b) => window.__visor.compareTruth(window.__visor.S.last, a, b), T[0], T[1]); await sleep(800);
  console.log('CMP', (await page.$eval('#cmpBox', e => e.innerText)).replace(/\n/g, ' | '));
  await page.evaluate(() => document.querySelector('#cmpBox').scrollIntoView()); await sleep(300);
  await page.screenshot({ path: SHOTS + '/16_compare.png' });
  await page.click('#cmpCal'); await sleep(400);
  await page.click('#rNew'); await sleep(400);
  await page.click('#bFix');
  await page.waitForFunction(() => window.__visor.S.last && window.__visor.S.last.how === 'cal' && (window.__visor.S.last.hit || window.__visor.S.last.err), { timeout: 15000 });
  const after = await page.evaluate(() => { const r = window.__visor.S.last; return { az: r.az, el: r.el, hit: r.hit }; });
  console.log('AFTER CAL az', after.az.toFixed(2), 'el', after.el.toFixed(2), 'dist to truth (m):', Geo.distance(after.hit.lat, after.hit.lon, T[0], T[1]).toFixed(1));
  // inclinación por visuales recíprocas: sensor con +0,4° de error, desnivel de 0,3° entre las marcas
  await page.$eval('#rNew', e => e.click()).catch(() => {}); await sleep(400);
  await page.$eval('#bSet', e => e.click()); await sleep(500);
  await aim(0, 0.3 + 0.4); await sleep(1700);
  await page.$eval('#tilt1', e => e.click()); await sleep(300);
  await aim(180, -0.3 + 0.4); await sleep(1700);
  await page.$eval('#tilt2', e => e.click()); await sleep(300);
  const tl = await page.evaluate(() => ({ tilt: window.__visor.S.tilt, info: document.querySelector('#tiltInfo').textContent }));
  console.log('TILT (expect b 0.40, desn 0.30)', tl.tilt.b.toFixed(3), tl.tilt.desn.toFixed(3), '|', tl.info);
  await page.$eval('#sh-set [data-close]', e => e.click()); await sleep(400);
  await aim(45, 2.0 + 0.4); await sleep(1500);
  const hudEl = await page.$eval('#el', e => e.textContent);
  console.log('HUD el with bias corrected (expect +2,0°):', hudEl);
  // ángulo de clinómetro en el resultado
  await page.click('#bFix');
  await page.waitForFunction(() => window.__visor.S.last && !window.__visor.S.last.clino && (window.__visor.S.last.hit || window.__visor.S.last.err) && document.querySelector('#clGo'), { timeout: 15000 });
  await sleep(500);
  await page.$eval('#clEl', e => { e.value = '1,5'; }); await page.$eval('#clGo', e => e.click());
  await page.waitForFunction(() => window.__visor.S.last && window.__visor.S.last.clino && (window.__visor.S.last.hit || window.__visor.S.last.err), { timeout: 15000 });
  const cl = await page.evaluate(() => { const r = window.__visor.S.last; return { az: r.az, el: r.el, how: window.__visor.report(r).split('\n').pop() }; });
  console.log('CLINO', cl.az.toFixed(1), cl.el, '|', cl.how);
  console.log('ERRORS', errors);
  await browser.close(); srv.close();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
