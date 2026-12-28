'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync(require.resolve('../home/sw.js'),'utf8');
const scope='https://example.invalid/home/';
const type=path=>path.endsWith('.html')?'text/html':path.endsWith('.js')?'text/javascript':
  path.endsWith('.css')?'text/css':path.endsWith('.svg')?'image/svg+xml':path.endsWith('.png')?'image/png':'application/manifest+json';
function storage(){
  const records=new Map();
  return {records,keys:async()=>[...records.keys()],delete:async key=>records.delete(key),has:async key=>records.has(key),
    async open(key){
      if(!records.has(key))records.set(key,new Map());
      const files=records.get(key);
      return {
        match:async url=>files.get(url)?.clone(),
        put:async(url,response)=>files.set(url,response),
        addAll:async requests=>{
          for(const req of requests){
            assert.equal(req.credentials,'omit');
            assert.equal(req.redirect,'error');
            assert.ok(req.url.startsWith(scope));
            assert.doesNotMatch(req.url,/personal|office|homey\/|property-renderer|network-info/);
            if(this.fail===true)throw Error('Network failed');
            const html='<script src="updates.js"></script><script src="app.js"></script>';
            const content=req.url.endsWith('index.html')?html:this.version;
            const mime=this.fail==='mime'&&req.url.endsWith('app.js')?'text/html':type(req.url);
            files.set(req.url,new Response(content,{headers:{'content-type':mime}}));
          }
        }
      };
    }};
}
function worker(caches,version){
  const events={},self={clients:{claim:async()=>{}},registration:{scope},skipWaiting:async()=>self.skipped=true,
    addEventListener:(name,fn)=>events[name]=fn};
  caches.version=version;
  vm.runInNewContext(script.replace(/cacheName=prefix\+'[^']+'/,"cacheName=prefix+'"+version+"'"),{
    crypto:globalThis.crypto,caches,self,Response,Request,URL,fetch:()=>assert.fail('Unwanted network fallback')
  });
  const lifecycle=async name=>{let work;events[name]({waitUntil:p=>work=p});await work};
  function request(file,opts={}){
    let result;
    events.fetch({request:new Request(scope+file,opts),respondWith:p=>result=p});
    return result;
  }
  async function send(type,expected,from=scope){
    let work,response;
    events.message({source:{url:from},ports:[{postMessage:m=>response=m}],data:{type:'raven:'+type,expected},waitUntil:p=>work=p});
    await work;return response;
  }
  return {lifecycle,request,send,self};
}
test('An interrupted or invalid candidate leaves the complete offline app untouched',async()=>{
  const caches=storage(),first=worker(caches,'1.0.0');
  await first.lifecycle('install');await first.lifecycle('activate');
  assert.equal(await (await first.request('app.js')).text(),'1.0.0');
  for(const failure of [true,'mime']){
    caches.fail=failure;
    const broken=worker(caches,'1.1.0');
    await assert.rejects(broken.lifecycle('install'));
    assert.equal(await (await first.request('app.js')).text(),'1.0.0');
    assert.equal((await first.send('status')).backup,null);
  }
  assert.equal(caches.records.size,2);
});
test('A complete update waits for activation, restores the prior release, and rejects stale confirmations',async()=>{
  const caches=storage(),first=worker(caches,'1.0.0');
  await first.lifecycle('install');await first.lifecycle('activate');
  const next=worker(caches,'1.1.0');
  await next.lifecycle('install');
  assert.equal(await (await first.request('app.js')).text(),'1.0.0');
  assert.equal(next.self.skipped,undefined);
  await next.send('apply');
  assert.equal(next.self.skipped,true);
  await next.lifecycle('activate');
  const current=await next.send('status');
  assert.equal(current.version,'1.1.0');assert.equal(current.backup,'1.0.0');
  assert.equal((await next.send('restore',current.expected)).restored,true);
  assert.equal((await next.send('restore',current.expected)).ok,false);
  assert.equal(await (await next.request('app.js')).text(),'1.0.0');
  const resumed=worker(caches,'1.1.0');
  const old=await resumed.send('status');
  assert.equal(old.version,'1.0.0');
  assert.equal((await resumed.send('restore',old.expected)).restored,false);
  assert.equal(await (await resumed.request('app.js')).text(),'1.1.0');
  caches.records.get(old.expected).delete(scope+'app.js');
  assert.equal((await resumed.send('restore',current.expected)).ok,false);
  assert.equal(await (await resumed.request('app.js')).text(),'1.1.0');
});
test('An apply request permits activation to finish before skipWaiting resolves',{timeout:3000},async()=>{
  const caches=storage(),first=worker(caches,'1.1.0');
  await first.lifecycle('install');await first.lifecycle('activate');
  const next=worker(caches,'1.2.0');
  await next.lifecycle('install');
  next.self.skipWaiting=()=>next.lifecycle('activate');
  assert.equal((await next.send('apply')).ok,true);
  const current=await next.send('status');
  assert.equal(current.version,'1.2.0');
  assert.equal(current.backup,'1.1.0');
});
test('API, authorization, private and query requests bypass storage and cannot issue a restore',async()=>{
  const w=worker(storage(),'1.0.0');
  await w.lifecycle('install');await w.lifecycle('activate');
  assert.equal((await w.request('')).status,200);
  for(const url of ['personal.html','personal.js','property-renderer.js','app.js?private=1','homey/discover','network-info','../office/'])assert.equal(w.request(url),undefined);
  for(const header of ['Authorization','X-Raven-Session','Range'])assert.equal(w.request('app.js',{headers:{[header]:'anything'}}),undefined);
  assert.equal(w.request('app.js',{method:'POST'}),undefined);
  assert.equal(await w.send('restore','test',scope+'personal.html'),undefined);
});
test('Loading Settings directly mounts the update tools after registration',()=>{
  const slot={tagName:'TEMPLATE'},document={getElementById:id=>id==='rvUpdateSlot'?slot:null,addEventListener(){}};
  const env=vm.createContext({document,heading:String,panel:String,esc:String,navigator:{serviceWorker:{addEventListener(){}}}});
  vm.runInContext(fs.readFileSync(require.resolve('../home/updates.js'),'utf8'),env);
  env.RavenUpdates.start({addEventListener(){}});
  assert.match(slot.outerHTML,/Check for updates/);
});
test('Settings requires a second click before rollback. Cancel and status checks never reload',async()=>{
  const calls=[],view={},events={};
  let reloads=0;
  const document={getElementById:()=>view,addEventListener:(name,fn)=>events[name]=fn};
  const worker={postMessage({type},[port]){
    calls.push(type);
    port.postMessage({ok:true,version:'1.1.0',backup:'1.0.0',expected:'current'});
  }};
  class Channel{
    constructor(){
      this.port1={close(){}};
      this.port2={postMessage:data=>queueMicrotask(()=>this.port1.onmessage({data}))};
    }
  }
  const env=vm.createContext({document,location:{reload:()=>reloads++},MessageChannel:Channel,
    setTimeout,clearTimeout,esc:String,navigator:{serviceWorker:{addEventListener(){}}}});
  vm.runInContext(fs.readFileSync(require.resolve('../home/updates.js'),'utf8'),env);
  assert.equal(env.RavenUpdates.panel(),'');
  env.RavenUpdates.start({addEventListener(){},active:worker});
  await new Promise(resolve=>setImmediate(resolve));
  const click=op=>events.click({target:{closest:()=>({dataset:{ravenUpdate:op}})}});
  assert.match(view.innerHTML,/Restore 1.0.0/);
  await click('restore');assert.match(view.innerHTML,/Confirm and reload/);
  await click('cancel');assert.deepEqual(calls,['raven:status']);
  await click('restore');assert.equal(reloads,0);
  await click('confirm');assert.equal(reloads,1);
  assert.deepEqual(calls,['raven:status','raven:restore']);
});

