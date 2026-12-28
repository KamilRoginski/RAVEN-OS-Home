'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
function load(){
  const storage=new Map();
  const c=vm.createContext({crypto,TextEncoder,TextDecoder,Uint8Array,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}});
  for(const name of ['suite','vault'])vm.runInContext(fs.readFileSync(require.resolve('../home/'+name+'.js'),'utf8'),c);
  return {api:c.RavenVault,storage};
}
test('Passphrase file round trip keeps the profile confidential and detects corruption',async()=>{
  const {api}=load(),phrase='a long test phrase',input={name:'Household number 1'};
  const a=await api.seal(input,phrase),b=await api.seal(input,phrase);
  assert.notDeepEqual(a,b);assert.equal(Buffer.from(a).includes(input.name),false);
  assert.equal((await api.unseal(a,phrase)).name,input.name);
  await assert.rejects(api.unseal(b,'wrong passphrase'));
  a[a.length-1]^=1;await assert.rejects(api.unseal(a,phrase));
  await assert.rejects(api.seal(input,'short'));
});
test('Restore rebuilds limited settings into a fresh slot, keeping identifiers and devices out',async()=>{
  const {api,storage}=load();
  const original='raven:home:v2';
  storage.set(original,'original');
  const profile={name:'New',design:false,deviceRooms:{secret:'remove'},bindings:{hub:'remove'},windowLinks:{ref:'remove'},
    weatherLocation:{name:'A',latitude:42.123456,longitude:10.12345},log:['remove'],session:'remove',view:'bad'};
  const parsed=await api.inspect({format:1,profile,photos:{}});
  const id=await api.install(parsed);
  assert.equal(storage.get(original),'original');
  const str=storage.get(original+':'+id);
  assert.doesNotMatch(str,/remove|session|secret/);
  const saved=JSON.parse(str);assert.equal(saved.weatherLocation.latitude,42.12);
  assert.equal(saved.design,false);assert.equal(saved.view,'residence');assert.equal(saved.household,true);
  await assert.rejects(api.inspect({format:1,profile,design:{invalid:true}}));
  await assert.rejects(api.inspect({format:1,profile,photos:{residence:'https://example.org/a.png'}}));
});
