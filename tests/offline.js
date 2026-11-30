const puppeteer = require('puppeteer-core'); const { PNG } = require('pngjs'); const http = require('http'), fs = require('fs'), path = require('path');
const Geo = require('../geo.js');
const ROOT = path.resolve(__dirname, '..'), OBS = { lat: -41.47, lon: -72.94 };
const [HLAT, HLON] = Geo.destination(OBS.lat, OBS.lon, 45, 6000);
const terrain = (lat, lon) => 50 + 420 * Math.exp(-(Geo.distance(lat, lon, HLAT, HLON) ** 2) / (2 * 1500 ** 2));
function tilePng(z, x, y) { const png = new PNG({ width: 256, height: 256 }), n = 2 ** z; for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) { const lon = (x + (i + 0.5) / 256) / n * 360 - 180, yy = (y + (j + 0.5) / 256) / n, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * yy))) * 180 / Math.PI; const v = terrain(lat, lon) + 32768, k = (j * 256 + i) * 4; png.data[k] = Math.floor(v / 256); png.data[k + 1] = Math.floor(v % 256); png.data[k + 2] = Math.floor((v % 1) * 256); png.data[k + 3] = 255; } return PNG.sync.write(png); }
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(8096);
fs.mkdirSync(path.join(__dirname, 'shots'), { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: require('./_chrome.js'), headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = b.defaultBrowserContext(); await ctx.overridePermissions('http://localhost:8096', ['geolocation', 'camera']);
  const pg = await b.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await pg.setGeolocation({ latitude: OBS.lat, longitude: OBS.lon, accuracy: 5 });
  const [ox, oy] = Geo.tileXY(OBS.lat, OBS.lon, 12).map(Math.floor);
  let mode = 'online', tileReq = 0, served = new Set();
  await pg.setRequestInterception(true);
  pg.on('request', q => { const u = new URL(q.url()); if (u.hostname === 'localhost') return q.continue();
    if (u.hostname === 's3.amazonaws.com') { tileReq++; const [z, x, y] = u.pathname.split('/').slice(-3).map(s => parseInt(s));
      if (mode === 'online' || (Math.abs(x - ox) <= 0 && Math.abs(y - oy) <= 0)) { served.add(x + '/' + y); return q.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'image/png', body: tilePng(z, x, y) }); }
      return q.abort('internetdisconnected'); }
    return q.abort('internetdisconnected'); });
  await pg.goto('http://localhost:8096/'); await sleep(500);
  // 1) precarga automática con señal
  await pg.click('#bStart'); await sleep(6000);
  console.log('PREFETCH tiles requested', tileReq, 'preAt', JSON.stringify(await pg.evaluate(() => window.__visor.S.preAt && { r: window.__visor.S.preAt.r })));
  // 2) sin señal y sin caché fuera de la tesela propia: rayo largo hacia el SW (sin cerro), el suelo no se toca antes del hueco
  mode = 'offline';
  await pg.evaluate(() => { window.__visor.DEM.tiles.clear(); window.__visor.DEM.ready.clear(); });
  await pg.evaluate(() => window.__visor.fix({ az: 225, el: -0.02 }));
  await pg.waitForFunction(() => window.__visor.S.last && (window.__visor.S.last.hit || window.__visor.S.last.err || window.__visor.S.last.cover) && document.querySelector('#resBody .warnbox, #resBody .note'), { timeout: 20000 });
  await sleep(600);
  const r = await pg.evaluate(() => { const x = window.__visor.S.last; return { err: x.err, cover: x.cover, hit: !!x.hit, warn: [...document.querySelectorAll('#resBody .warnbox')].map(e => e.textContent) }; });
  console.log('OFFLINE', JSON.stringify(r));
  await pg.screenshot({ path: path.join(__dirname, 'shots', '17_offline.png') });
  // 3) sin señal pero con intersección dentro del terreno guardado (mira hacia abajo cerca)
  await pg.evaluate(() => window.__visor.fix({ az: 225, el: -1.5 }));
  await pg.waitForFunction(() => window.__visor.S.last && window.__visor.S.last.el === -1.5 && (window.__visor.S.last.hit || window.__visor.S.last.err), { timeout: 20000 });
  const r2 = await pg.evaluate(() => { const x = window.__visor.S.last; return { hit: x.hit && Math.round(x.hit.d), cover: x.cover, src: x.demSrc, note: [...document.querySelectorAll('#resBody p.note')].map(e => e.textContent)[0] }; });
  console.log('OFFLINE near hit', JSON.stringify(r2));
  console.log('ERRORS', errs);
  await b.close(); srv.close();
})();
