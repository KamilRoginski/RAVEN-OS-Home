'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=file=>fs.readFileSync(require.resolve('../home/'+file+'.js'),'utf8');
function open(){
  const storage=new Map(),scope=vm.createContext({
    module:{exports:{}},location:{origin:'null'},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
  });
  const run=s=>vm.runInContext(s,scope);
  for(const name of ['model','data','autolink','homey-ui','connectivity'])run(source(name));
  return {api:scope.module.exports,storage,run};
}
const hub={session:'memory only',provider:'homey',hub:'a'.repeat(64)};
function form(){
  return {elements:{address:{value:'192.168.1.23'},rememberHub:{checked:true},secret:{value:'sensitive-value'}}};
}
test('relink endpoints match local-only connector policy and discard unrecognized fields',()=>{
  const {api}=open();
  for(const address of ['127.0.0.1','169.254.1.1','example.org','8.8.8.8','192.168.01.2','10.1.1.2:8080','10.0.0.256','172.32.0.1']){
    assert.equal(api.endpoint('homey',{address}),null);
  }
  for(const hostname of ['http://example.org','a.b:8','.invalid','bad..name','host/path','host name.example','127.0.0.1']){
    assert.equal(api.endpoint('assistant',{address:'10.0.0.1',hostname,port:8123}),null);
  }
  assert.equal(api.endpoint('assistant',{address:'10.0.0.1',hostname:'Ha.Example.org',port:443}).hostname,'ha.example.org');
  assert.equal(api.endpoint('assistant',{address:'10.0.0.1',port:80}),null);
  assert.equal(api.endpoint('assistant',{address:'127.0.0.1',port:443,hostname:'example.org'}).hostname,'');
  assert.equal(api.endpoint('apple',{address:'10.0.0.1'}),null);
  assert.equal(api.endpoint('homey',{address:'10.0.0.1',secret:'ignore'}).secret,undefined);
});
test('only opt-in, successfully connected endpoint details are remembered',()=>{
  const {api,storage}=open();
  const f=form();
  f.elements.rememberHub.checked=false;
  api.remember(f,'homey');api.connected(hub,f.elements);
  assert.equal(storage.size,0);
  f.elements.rememberHub.checked=true;
  api.remember(f,'homey');
  assert.equal(storage.size,0);
  f.elements.address.value='192.168.1.9';
  api.connected(hub,f.elements);
  assert.equal(api.load().address,'192.168.1.23');
  assert.doesNotMatch([...storage.values()].join(''),/sensitive-value|session|memory only/);
  api.clear();
  assert.equal(storage.size,0);
  api.remember(f,'homey');api.connected({...hub,sample:true},f.elements);
  assert.equal(storage.size,0);
  api.remember(f,'homey');api.connected({...hub,provider:'assistant'},f.elements);
  assert.equal(storage.size,0);
});
test('reusing a saved address clears any pasted key and requests confirmation without submitting',()=>{
  const {api}=open();
  const f=form(),status={};
  f.querySelector=()=>status;
  let focused=false;
  f.elements.address.focus=()=>{focused=true};
  api.fill(f,{provider:'homey',address:'10.0.0.2'});
  assert.equal(f.elements.secret.value,'');
  assert.equal(f.elements.address.value,'10.0.0.2');
  assert(focused);assert.match(status.textContent,/Confirm/);
});
test('room suggestions use recognized words and defer ambiguous labels',()=>{
  const {api}=open();
  assert.equal(api.suggestion({name:'Workshop plug'},'',false),'Workshop');
  assert.equal(api.suggestion({name:'Plug',id:'switch.laundry_plug'},'',true),'Laundry');
  assert.equal(api.suggestion({name:'Stairs and attic'},'',false),'');
  assert.equal(api.suggestion({name:'Kitchen stairs'},'Kitchen',false),'');
  assert.equal(api.suggestion({name:'Front door'},'',false),'Entry');
});
test('authorized sample inventory highlights unassigned, offline, low and invalid readings',()=>{
  const {run,api}=open();
  const data=run('hm={...hmBlank(),...hmSimulate(),sample:true};hmSyncMeters();hm');
  const at=Date.parse(data.at);
  const review=api.inspect(data,new Map(),at);
  assert.equal(review.items.length,6);
  assert.equal(review.items.find(item=>item.id==='plug').proposed,'Garage');
  assert.equal(review.items.filter(i=>i.issues.length).length,0);
  data.devices.find(d=>d.id==='pv').capabilities[0].value=-1;
  data.devices.find(d=>d.id==='load').available=false;
  data.devices.find(d=>d.id==='storage').capabilities[0].value=3;
  data.devices.push({id:'extra',name:'Workshop sensor',available:true,capabilities:[{id:'measure_battery',units:'%',value:4,title:'Battery'}]});
  data.devices=data.devices.filter(d=>d.id!=='grid');
  const bad=api.inspect(data,new Map([['extra','Existing room']]),at);
  assert.match(bad.items.find(i=>i.id==='pv').issues.join(''),/sign/);
  assert.match(bad.items.find(i=>i.id==='load').issues.join(''),/Offline/);
  assert.match(bad.items.find(i=>i.id==='extra').issues.join(''),/4%/);
  assert.equal(bad.items.find(i=>i.id==='extra').proposed,'');
  assert.equal(bad.items.find(i=>i.id==='storage').issues.length,0);
  assert.match(bad.unresolved.join(''),/no longer present/);
});
