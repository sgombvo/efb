const CACHE='flightdeck-ipad-v30-structured-routing';
const CORE=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./pdf.min.js','./pdf.worker.min.js','./enroute-map.jpg','./enroute-map.pdf','./enroute-hotspots.json','./routing-engine.js','./v30-routing.js','./v24-airport.js','./v24-navlog.js'];
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{const cache=await caches.open(CACHE);try{await cache.addAll(CORE.map(url=>new Request(new URL(url,self.registration.scope),{cache:'reload'})));}catch(e){await caches.delete(CACHE);throw e;}await self.skipWaiting();})());
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('flightdeck-ipad-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})());
});
self.addEventListener('fetch',event=>{
 const req=event.request;const url=new URL(req.url);
 if(url.origin!==self.location.origin||req.method!=='GET'||!url.href.startsWith(self.registration.scope))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  if(req.mode==='navigate'){
   try{const response=await fetch(req,{cache:'no-store'});if(response.ok)return response;}catch(e){}
   return (await cache.match(new URL('./index.html',self.registration.scope)))||Response.error();
  }
  const hit=await cache.match(req);if(hit)return hit;
  return fetch(req);
 })());
});