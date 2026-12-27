'use strict';
// The web preview can run offline. No API responses, downloads or profiles enter this cache.
const prefix='raven-home-'+self.registration.scope+'-';
const cacheName=prefix+'0.9.0';
const files=['index.html','style.css','homey.css','insights.css','model.js','commands.js','icons.js',
  'data.js','autolink.js','homey-ui.js','insights.js','flow.js','flow.css','weather.js','weather.css','suite.js','suite.css','app.js','assets/raven.svg','assets/icon-192.png',
  'assets/icon-512.png','assets/residence.png','assets/satellite.png','manifest.webmanifest'];
const paths=new Set(files.map(f=>new URL(f,self.registration.scope).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  await cache.addAll([...paths].map(url=>new Request(url,{cache:'reload',credentials:'omit',redirect:'error'})));
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith(prefix)&&name!==cacheName)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET'||req.headers.has('authorization'))return;
  const url=req.url===self.registration.scope?new URL('index.html',self.registration.scope).href:req.url;
  if(!paths.has(url))return;
  event.respondWith((async()=>{
    try{
      const response=await fetch(req);
      if(response.ok||response.status<500)return response;
    }catch{}
    return await (await caches.open(cacheName)).match(url)||Response.error();
  })());
});
