const puppeteer = require('puppeteer-core'); const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(8097);
(async () => {
  const b = await puppeteer.launch({ executablePath: require('./_chrome.js'), headless: 'new', args: ['--no-sandbox'] });
  const pg = await b.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  let online = 0; await pg.setRequestInterception(true); pg.on('request', q => { const h = new URL(q.url()).hostname; if (h === 'services.arcgis.com') online++; h === 'localhost' ? q.continue() : q.abort(); });
  await pg.goto('http://localhost:8097/'); await new Promise(r => setTimeout(r, 800));
  for (const [name, lat, lon] of [['Captura Ruta 206', -39.86632, -73.16948], ['Pichirropulli Ruta 5', -40.172, -72.89954], ['Puerto Montt', -41.4717, -72.9367], ['Fuera (Temuco)', -38.74, -72.6]]) {
    const t0 = Date.now();
    const r = await pg.evaluate((a, o) => window.__visor.vialidad(a, o).then(x => x, e => ({ err: e.message })), lat, lon);
    console.log(name, (Date.now() - t0) + ' ms', JSON.stringify(r));
  }
  console.log('online queries', online, 'errors', errs);
  await b.close(); srv.close();
})();
