// Guarda la app en el teléfono para que abra sin señal. Los datos (/api) nunca se guardan aquí.
const CACHE = "grabador-v7";
const BASE = new URL("./", self.location).pathname;
const APP = ["", "dron.html", "colabora.html", "colabora.js", "grabadora.html", "grabadora.js", "envio.js", "app.js", "captura.js", "mp3.js", "lame.js", "estilo.css", "app.webmanifest", "icono.png"].map(x => BASE + x);
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("grabador-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !APP.includes(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), guardada = await c.match(u.pathname);
    const red = fetch(u.pathname, { cache: "no-cache" }) // sin esto, una versión nueva tarda en llegar
     .then(r => { if (r.ok) c.put(u.pathname, r.clone()); return r; });
    if (!guardada) return red;
    // con señal usa la versión nueva; si tarda más de 3 s, la guardada
    return Promise.race([red.then(r => r.ok ? r : guardada).catch(() => guardada), new Promise(r => setTimeout(r, 3000, guardada))]);
  })());
});
