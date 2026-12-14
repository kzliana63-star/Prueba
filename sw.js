const files = ["./", "./model.js", "./cloud.js", "./index.html", "./sales.js", "./sales.css", "./app.js", "./excel.js", "./styles.css", "./media/stockroom.webp", "./media/manrope.woff2", "./media/demo-1.webp", "./media/demo-3.webp", "./media/demo-0.webp", "./media/favicon.svg", "./media/manrope-ext.woff2", "./media/demo-2.webp", "./vendor/lucide.min.js", "./vendor/fflate.min.js", "./vendor/Fflate-LICENSE.txt", "./vendor/SheetJS-LICENSE.txt", "./vendor/Manrope-OFL.txt", "./vendor/qr.min.js", "./vendor/Lucide-LICENSE.txt", "./vendor/QR-LICENSE.txt", "./vendor/xlsx.min.js"];
const cacheName = 'andre-app-2';
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)).then(()=>self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== 'GET') return;
  event.respondWith(caches.open(cacheName).then(async cache => {
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request,response.clone());
      return response;
    } catch {
      return (await cache.match(event.request,{ignoreSearch:true})) || Response.error();
    }
  }));
});
