const CACHE='flightdeck-ipad-v6-aircraft-profiles';
const CORE=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./pdf.min.js','./pdf.worker.min.js'];
self.addEventListener('install', event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('flightdeck-ipad-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(url.origin!==self.location.origin || event.request.method!=='GET')return;
 event.respondWith(caches.match(event.request).then(hit=>hit||fetch(event.request).then(response=>{
  if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy));}
  return response;
 })).catch(()=>event.request.mode==='navigate'?caches.match('./index.html'):Response.error()));
});
