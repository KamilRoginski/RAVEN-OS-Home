'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const script=fs.readFileSync(require.resolve('../home/continuity.js'),'utf8');
const lib=require('../home/continuity.js');
const active=()=>({provider:'homey',hub:'a',session:'session-in-memory',bindings:{solar:{id:'inverter',reverse:false}},samples:[]});

test('recording decisions ignore disconnected, failed, preview and Apple connections',()=>{
  const hub=active();
  assert(lib.real(hub));
  assert(lib.real({...hub,provider:'assistant'}));
  for(const override of [{provider:'apple'},{sample:true},{session:''},{error:'offline'},{provider:'unknown'},{hub:''}]){
    assert(!lib.real({...hub,...override}));
  }
});
test('source continuity requires the same provider, hub, binding and direction but not a credential',async()=>{
  const hub=active(), source=await lib.fingerprint(hub);
  assert.equal(await lib.fingerprint({...hub,session:'new'}),source);
  for(const override of [{provider:'assistant'},{hub:'b'},{bindings:{solar:{id:'inverter',reverse:true}}},{bindings:{solar:{id:'other'}}}]){
    assert.notEqual(await lib.fingerprint({...hub,...override}),source);
  }
  assert.equal((await lib.fingerprint({...hub,bindings:{gridNet:{id:'grid'},...hub.bindings}})),
    await lib.fingerprint({...hub,bindings:{...hub.bindings,gridNet:{id:'grid'}}}));
});
test('replays keep signed readings and break lines across restarts or long gaps',()=>{
  const rows=[0,30000,60000,200000,200000].map((time,i)=>({time,source:'a',run:i<2?'r1':'r2',values:{gridNet:-82,solar:Infinity,secret:'ignore'}}));
  const result=lib.timeline(rows);
  assert.deepEqual(result.map(x=>x.gap||false),[false,false,true,false,true,false]);
  assert.equal(result[2].values.gridNet,null);
  assert.equal(result[0].values.gridNet,-82);
  assert.equal(result[0].values.solar,null);
  assert.equal(result[0].values.secret,undefined);
});
test('calendar slices do not overlap and they cover the full retention range',()=>{
  for(const now of [new Date(2026,3,7,23,48),new Date(2026,10,7,0,9),new Date(2026,5,12,12,2)]){
    let last=+now+1;
    for(let i=0;i<33;i++){
      const [a,b]=lib.bounds(i,now);
      if(a===b)continue;
      assert.equal(last,b);assert(a<b);last=a;
    }
    assert.equal(last,+now-31*86400000);
  }
});
// An asynchronous structured-clone store exercising only the operations used
// here. Each new VM simulates a fresh application process.
function storage(){
  const files=new Map(),settings=new Map();
  const localStorage={getItem:k=>settings.get(k),setItem:(k,v)=>settings.set(k,v),removeItem:k=>settings.delete(k)};
  function asyncRequest(result){
    const req={result};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }
  const indexedDB={
    deleteDatabase(name){files.delete(name);return asyncRequest()},
    open(name){
      if(!files.has(name))files.set(name,new Map());
      const file=files.get(name);
      const store={
        put(row){file.set(row.time+row.source,structuredClone(row))},
        delete([cutoff]){for(const [k,v] of file)if(v.time<cutoff)file.delete(k)},
        openCursor(){return {result:{value:[...file.values()].sort((a,b)=>b.time-a.time)[0]}}},
        index(){return {getAll([[s,from],[,to]]){return {result:[...file.values()].filter(r=>r.time>=from&&r.time<=to&&s===r.source)}}}}
      };
      return asyncRequest({close(){},transaction(){
        const tx={objectStore:()=>store};
        queueMicrotask(()=>tx.oncomplete());
        return tx;
      }});
    }
  };
  let id=0;
  function open(profileStore){
    const env={hm:active(),imported:null,module:{exports:{}},localStorage,indexedDB,profileStore,
      crypto:webcrypto,TextEncoder,RavenSuite:{makeId:()=>String(++id)},
      IDBKeyRange:{bound:(a,b)=>[a,b],upperBound:a=>a}};
    vm.runInNewContext(script,env);
    return {hub:env.hm,api:env.module.exports};
  }
  return {files,settings,open};
}
test('consent, restart, reassignment, profile isolation, redaction and erasure',async()=>{
  const db=storage();
  const {hub,api}=db.open('first');
  hub.samples.push({at:new Date(Date.now()-60000).toISOString(),values:{solar:1500,key:'omit'}});
  await api.record(hub);
  assert.equal(db.files.size,0);
  await api.enable();
  assert.equal((await api.read()).length,1);
  const reopened=db.open('first'),other=db.open('second');
  assert.equal((await reopened.api.read())[0].values.solar,1500);
  reopened.hub.samples.push({at:new Date(Date.now()-30000).toISOString(),values:{solar:2100}});
  await reopened.api.record(reopened.hub);
  assert.equal((await reopened.api.read())[1].gap,true);
  reopened.hub.bindings.solar.reverse=true;
  assert.equal((await reopened.api.read()).length,0);
  reopened.hub.session='';
  assert.equal((await reopened.api.read()).length,3);
  assert.equal((await other.api.read()).length,0);
  await other.api.enable();
  assert.equal((await other.api.read()).length,0);
  const payload=JSON.stringify([...db.files.values()].flatMap(x=>[...x.values()]));
  assert.doesNotMatch(payload,/inverter|session-in-memory|omit/);
  await other.api.clear();
  assert.equal((await api.read()).length,3);
  await api.clear();
  assert.equal(db.files.size,0);
  assert.equal(db.settings.size,0);
});
