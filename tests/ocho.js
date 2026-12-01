const puppeteer = require('puppeteer-core'); const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(8095);
fs.mkdirSync(path.join(__dirname, 'shots'), { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: require('./_chrome.js'), headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = b.defaultBrowserContext(); await ctx.overridePermissions('http://localhost:8095', ['geolocation', 'camera']);
  const pg = await b.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await pg.setGeolocation({ latitude: -41.47, longitude: -72.94, accuracy: 5 });
  await pg.setRequestInterception(true); pg.on('request', q => new URL(q.url()).hostname === 'localhost' ? q.continue() : q.abort());
  await pg.goto('http://localhost:8095/'); await sleep(400); await pg.click('#bStart'); await sleep(300);
  await pg.click('#bCal'); await sleep(500);
  await pg.$eval('#bOcho', e => e.click()); await sleep(500);
  await pg.screenshot({ path: path.join(__dirname, 'shots', '18_ocho.png') });
  await pg.$eval('#ochoGo', e => e.click());
  // figura 8: recorre beta/gamma variados
  await pg.evaluate(() => { let t = 0; window.__iv = setInterval(() => { t += 0.05; const beta = 80 * Math.sin(t * 1.3), gamma = 85 * Math.sin(t * 0.7 + 1); window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: (t * 40) % 360, beta, gamma, absolute: false })); }, 30); });
  await sleep(9500);
  console.log('OCHO', await pg.$eval('#ochoMsg', e => e.textContent), '| bar', await pg.$eval('#ochoBar', e => e.style.width));
  await pg.evaluate(() => clearInterval(window.__iv));
  // prueba: vuelta de ida y regreso con brújula de error sinusoidal 6°
  await pg.evaluate(() => { let h = 0, d = 0.9; window.__iv = setInterval(() => { h += d; if (h > 390) d = -0.9; const err = 6 * Math.sin(h * Math.PI / 180); const dec = 7.1;
    const mag = h - dec + err; window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: ((360 - mag) % 360 + 360) % 360, beta: 90, gamma: 0, absolute: true }));
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: ((360 - (h + 33)) % 360 + 360) % 360, beta: 90, gamma: 0, absolute: false })); }, 50); });
  await sleep(800);
  await pg.$eval('#ochoTest', e => e.click());
  await sleep(50000);
  console.log('TEST', await pg.$eval('#ochoMsg', e => e.textContent), '|', await pg.$eval('#ochoRes', e => e.innerText));
  await pg.screenshot({ path: path.join(__dirname, 'shots', '19_ocho_test.png') });
  console.log('ERRORS', errs);
  await b.close(); srv.close();
})();
