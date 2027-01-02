'use strict';
// The web preview can run offline. No API responses, downloads or profiles enter this cache.
const prefix='raven-home-'+self.registration.scope+'-';
const cacheName=prefix+'3.2.0';
const files=['index.html','style.css','homey.css','insights.css','model.js','commands.js','icons.js',
  'continuity.js',
  'connectivity.js',
  'visuals.js','visuals.css',
  'powerlab.js','powerlab.css',
  'caretaker.js',
  'monitor.js','monitor.css','access.js','access.css',
  'readiness.js','readiness.css',
  'studio.js','studio.css','replay.js','replay.css',
  'guide.js','guide.css',
  'utilities.js',
  'lens.js','lens.css',
  'blackout.js','blackout.css',
  'climate.js','climate.css',
  'renovate.js','renovate.css',
  'vehicles.js','vehicles.css',
  'maintenance.js','maintenance.css',
  'companion.js','companion.css','intelligence.js','intelligence.css',
  'reasoning.js','assistant.js','voice.js','core.js','conversation.js','conversation.css',
  'optics.js',
  'data.js','autolink.js','homey-ui.js','insights.js','flow.js','flow.css','weather.js','weather.css','family.js','capture.js','capture.css','planner.js','advisor.js','planner.css','vault.js','suite.js','suite.css','updates.js','app.js','assets/raven.svg','assets/icon-192.png',
  'assets/icon-512.png','assets/residence.png','assets/satellite.png','manifest.webmanifest'];
const scope=self.registration.scope,href=f=>new URL(f,scope).href;
const paths=new Set(files.map(href));
const metadata='raven-update-state-'+scope;
const shellURL=href('index.html');
const endpoint=k=>href('__raven_'+k);
async function read(k){
  const record=await (await caches.open(metadata)).match(endpoint(k));
  return record?record.json():null;
}
async function write(k,record){
  await (await caches.open(metadata)).put(endpoint(k),new Response(JSON.stringify(record)));
}
function accepted(url,response){
  if(response?.status!==200||response.redirected||response.type==='opaque')return false;
  const type=(response.headers.get('content-type')||'').split(';')[0].trim();
  return url.endsWith('.html')?type==='text/html':
    url.endsWith('.css')?type==='text/css':
    url.endsWith('.js')?/^(?:text|application)\/(?:java|ecma)script$/.test(type):
    url.endsWith('.png')?type==='image/png':
    url.endsWith('.svg')?type==='image/svg+xml':
    url.endsWith('.webmanifest')?/^application\/(?:manifest\+json|json|octet-stream)$/.test(type):false;
}
async function complete(record){
  if(!record?.name?.startsWith(prefix)||!Array.isArray(record.files)||
     !['index.html','app.js','updates.js'].every(f=>record.files.includes(f))||
     !record.files.every(f=>paths.has(href(f)))||!(await caches.has(record.name)))return false;
  const cache=await caches.open(record.name);
  return (await Promise.all(record.files.map(async f=>accepted(href(f),await cache.match(href(f)))))).every(Boolean);
}
async function install(){
  // Distinct immutable candidates also protect against a failed reissue
  // with the same version. No current asset is overwritten during download.
  const next={name:cacheName+'-'+crypto.randomUUID(),version:cacheName.slice(prefix.length),files};
  const cache=await caches.open(next.name);
  try{
    await cache.addAll([...paths].map(url=>new Request(url,{cache:'reload',credentials:'omit',redirect:'error'})));
    if(!await complete(next))throw Error('Missing or invalid app files.');
    const html=await (await cache.match(shellURL)).text();
    if(!html.includes('src="app.js"')||!html.includes('src="updates.js"')||
       [...html.matchAll(/(?:src|href)="([^"#]+)"/g)].some(([,file])=>!paths.has(href(file))))
      throw Error('The public app and its file list do not match.');
    await write('pending',next);
  }catch(error){await caches.delete(next.name);throw error}
}
let operations=Promise.resolve();
function serialize(fn){
  const pending=operations.then(fn);
  operations=pending.catch(()=>{});
  return pending;
}
async function activate(){
  const next=await read('pending'),previous=await read('selected');
  if(!next?.name.startsWith(cacheName+'-')||!await complete(next))return;
  const backup=await complete(previous?.active)?previous.active:await complete(previous?.backup)?previous.backup:null;
  await write('selected',{active:next,backup,restored:false});
  // Cleanup happens after the single switch. Only trim this worker's own
  // version names, never nested scopes, other apps or household storage.
  for(const name of await caches.keys()){
    if(name.startsWith(prefix)&&/^\d+\.\d+\.\d+(?:-[a-f0-9-]+)?$/.test(name.slice(prefix.length))&&
       name!==next.name&&name!==backup?.name)await caches.delete(name).catch(()=>{});
  }
  await self.clients.claim();
}
async function switchVersion(expected){
  const state=await read('selected');
  if(!state||expected!==state.active.name||!await complete(state.backup))throw Error('Backup unavailable.');
  await write('selected',{active:state.backup,backup:state.active,restored:!state.restored});
}
async function status(){
  const state=await read('selected');
  if(!state)return {};
  return {version:state.active.version,expected:state.active.name,restored:state.restored,
    backup:await complete(state.backup)?state.backup.version:null};
}
self.addEventListener('install',event=>event.waitUntil(install()));
self.addEventListener('activate',event=>event.waitUntil(serialize(activate)));
self.addEventListener('message',event=>{
  const port=event.ports?.[0],source=event.source?.url?.split(/[?#]/)[0];
  if(!port||![scope,shellURL].includes(source))return;
  const {type,expected}=event.data||{};
  if(!['raven:status','raven:restore','raven:apply'].includes(type))return;
  // Activation also takes the version lock. Never hold it while waiting for
  // a browser that finishes activation before resolving skipWaiting.
  if(type==='raven:apply'){
    event.waitUntil((async()=>{
      const candidate=await read('pending');
      if(!candidate?.name.startsWith(cacheName+'-')||!await complete(candidate))throw Error('Incomplete update.');
      await self.skipWaiting();
      port.postMessage({ok:true});
    })().catch(()=>port.postMessage({ok:false})));
    return;
  }
  event.waitUntil(serialize(async()=>{
    if(type==='raven:restore')await switchVersion(expected);
    port.postMessage({ok:true,...await status()});
  }).catch(()=>port.postMessage({ok:false})));
});
async function serve(req,url){
  try{
    let versions=await read('selected');
    if(url===shellURL&&versions&&!await complete(versions.active)&&await complete(versions.backup)){
      await serialize(()=>switchVersion(versions.active.name));
      versions=await read('selected');
    }
    if(versions?.active?.name?.startsWith(prefix)&&versions.active.files.some(f=>href(f)===url)){
      const response=await (await caches.open(versions.active.name)).match(url);
      if(accepted(url,response))return response;
    }
  }catch{}
  // No network response enters storage outside an explicit install.
  return fetch(req);
}
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET'||['authorization','x-raven-session','range'].some(h=>req.headers.has(h)))return;
  const url=req.url===scope?shellURL:req.url;
  if(paths.has(url))event.respondWith(serve(req,url));
});
