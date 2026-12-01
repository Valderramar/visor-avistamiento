/* Service worker: la app abre y mide sin señal. */
const V = 'visor-v1.15.1';
const SHELL = ['./', 'index.html', 'version.json', 'app.js', 'geo.js', 'decl.js', 'refer.js', 'desvio.js', 'sol.js', 'leaflet.js', 'leaflet.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'data/vial/index.json', 'data/ref/index.json'];
const VIGENTES = [V, 'visor-vial', 'visor-dem', 'visor-mapa', 'visor-fuentes'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('visor-') && !VIGENTES.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});
/* Guardar nunca tumba la respuesta; si no hay espacio se sacrifica el mapa, no el terreno. */
async function guarda(name, req, r, max) {
  try {
    const c = await caches.open(name);
    try { await c.put(req, r.clone()); } catch (e) { if (name === 'visor-mapa') return; await caches.delete('visor-mapa'); await c.put(req, r); }
    const u = new URL(req.url);
    if (u.search && name === 'visor-vial') for (const k of await c.keys()) { const o = new URL(k.url); if (o.pathname === u.pathname && o.search !== u.search) await c.delete(k); }
    if (max && Math.random() < 0.05) { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - max))) await c.delete(k); }
  } catch (e) { /* sin espacio */ }
}
async function cacheFirst(e, name, max) {
  const req = e.request, c = await caches.open(name), hit = await c.match(req);
  if (hit) return hit;
  try {
    const r = await fetch(req);
    if (r.ok || (r.type === 'opaque' && name === 'visor-fuentes')) e.waitUntil(guarda(name, req, r.clone(), max));
    return r;
  } catch (err) { const old = await c.match(req, { ignoreSearch: true }); if (old) return old; throw err; }
}
/* Cada versión abre completa desde su propia caché; la siguiente se instala por detrás. */
async function propia(e) {
  const req = e.request, c = await caches.open(V);
  const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await c.match('index.html') : null);
  return hit || fetch(req);
}
async function indice(e) {
  const req = e.request, c = await caches.open(V), hit = await c.match(req, { ignoreSearch: true });
  const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) e.waitUntil(c.put(req, r.clone())); return r; });
  if (!hit) return net;
  return Promise.race([net.catch(() => hit), new Promise(r => setTimeout(() => r(hit), 2500))]);
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    if (u.pathname.endsWith('/version.json') && u.search) return;
    if (/\/data\/(vial|ref)\/index\.json$/.test(u.pathname)) return e.respondWith(indice(e));
    if (/\/data\/(vial|ref)\//.test(u.pathname)) return e.respondWith(cacheFirst(e, 'visor-vial'));
    return e.respondWith(propia(e));
  }
  if (u.hostname === 's3.amazonaws.com' && u.pathname.startsWith('/elevation-tiles-prod/')) return e.respondWith(cacheFirst(e, 'visor-dem'));
  if (/(^|\.)tile\.opentopomap\.org$|(^|\.)arcgisonline\.com$/.test(u.hostname)) return e.respondWith(cacheFirst(e, 'visor-mapa', 3000));
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return e.respondWith(cacheFirst(e, 'visor-fuentes'));
});
