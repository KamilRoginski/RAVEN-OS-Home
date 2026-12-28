'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs'),vm=require('node:vm');
const {prepare}=require('./prepare.cjs');
test('desktop and mobile packages share a release version and an integer mobile build number',()=>{
  const {version,ravenBuild}=require('./package.json');
  assert.match(version,/^\d+\.\d+\.\d+$/);
  assert.equal(version,require('../desktop/package.json').version);
  assert(Number.isSafeInteger(ravenBuild)&&ravenBuild>0);
});
function load(t,{platform='android',plugin={}}={}){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'raven-mobile-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const www=path.join(tmp,'www');
  prepare(path.resolve(__dirname,'../..'),www);
  const read=file=>fs.readFileSync(path.join(www,file),'utf8');
  let release,answer;
  const context=vm.createContext({crypto:globalThis.crypto,TextEncoder,setTimeout,clearTimeout,
    addEventListener:(event,handler)=>{if(event==='pagehide')release=handler},
    Capacitor:{getPlatform:()=>platform,isNativePlatform:()=>platform!=='web',
      Plugins:{RavenHub:{read:async payload=>answer(payload),...plugin}}}});
  vm.runInContext(read('mobile.js'),context);
  const ui=read('homey-ui.js');
  vm.runInContext(ui.slice(ui.indexOf('function hmPrivateIP('),ui.indexOf('function hmAddressChanged(')),context);
  t.after(release);
  return {www,ui,read,api:context.RavenNative,set:fn=>{answer=fn},release,context};
}
test('mobile staging includes only the clean household web client and its native adapter',t=>{
  const {www,read,ui}=load(t);
  assert(!fs.existsSync(path.join(www,'personal.js')));
  assert(!fs.existsSync(path.join(www,'personal.html')));
  assert.doesNotMatch(ui,/fetch\('\/homey\//);
  const scripts=Array.from(read('index.html').matchAll(/<script defer src="([^"]+)"/g),m=>m[1]);
  assert(scripts.includes('mobile.js')&&scripts.indexOf('mobile.js')<scripts.indexOf('homey-ui.js'));
  assert(scripts.includes('autolink.js')&&scripts.indexOf('autolink.js')<scripts.indexOf('app.js'));
  for(const name of scripts)assert(fs.existsSync(path.join(www,name)),name);
  const manifest=JSON.parse(read('manifest.webmanifest'));
  for(const {src} of manifest.icons)assert(fs.existsSync(path.join(www,src)),src);
  for(const name of fs.readdirSync(www).filter(s=>s.endsWith('.js')))new vm.Script(read(name));
});
test('mobile house designer keeps file selection separate from optional camera capture',t=>{
  const {read,ui}=load(t);
  const html=read('index.html'),capture=read('capture.js');
  assert.match(html,/img-src 'self' blob: data:; media-src blob:;/);
  assert.match(html,/id="photo" accept="image\/png,image\/webp,image\/jpeg"/);
  assert.match(capture,/const accept='image\/jpeg,image\/png,image\/webp'/);
  assert.match(capture,/multiple hidden class="capBatch"/);
  assert.match(capture,/accept="image\/jpeg" capture="environment" hidden class="capCamera"/);
  assert.match(capture,/accept="video\/\*" hidden class="capFile"/);
  assert.match(capture,/accept="video\/\*" capture="environment" hidden class="capRecord"/);
  assert.match(capture,/v\.muted=true;v\.playsInline=true/);
  assert.match(capture,/v\.load\(\);URL\.revokeObjectURL\(url\)/);
  assert.doesNotMatch(capture,/getUserMedia|fetch\(|XMLHttpRequest/);
  assert.match(ui,/camera and microphone/);
});
test('generated mobile metadata restricts capture to system handlers and describes iOS prompts',()=>{
  const build=fs.readFileSync(path.join(__dirname,'build.cjs'),'utf8');
  const {change}=require('./prepare.cjs');
  function apply(file,source){
    const calls=build.match(/replace\(dir\+'[^']+',[\s\S]*?\);/g).filter(call=>call.startsWith("replace(dir+'"+file+"'"));
    for(const call of calls)vm.runInNewContext(call,{dir:'',replace:(name,a,b)=>{
      assert.equal(name,file);
      source=change(source,a,b);
    }});
    return source;
  }
  const android=apply('/AndroidManifest.xml','<manifest><application android:allowBackup="true" /></manifest>');
  assert.match(android,/android:allowBackup="false" android:usesCleartextTraffic="false"/);
  assert.deepEqual([...android.matchAll(/android\.media\.action\.(\w+)/g)].map(m=>m[1]),['IMAGE_CAPTURE','VIDEO_CAPTURE']);
  assert.deepEqual([...android.matchAll(/android\.permission\.(\w+)/g)].map(m=>m[1]),['ACCESS_COARSE_LOCATION']);
  const ios=apply('Info.plist','<dict><key>CFBundleDisplayName</key><string>RAVEN</string></dict>');
  assert.match(ios,/<key>NSCameraUsageDescription<\/key>\s*<string>[^<]+photo[^<]+video/);
  assert.match(ios,/<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]+audio[^<]+video frames/);
  assert.doesNotMatch(ios,/NSPhotoLibrary/);
});
test('native read filters unrelated states, clears on page hide and rejects session reuse',async t=>{
  const {api,set,release,read}=load(t);
  const key=crypto.randomUUID();
  set(async data=>{assert.equal(data.key,key);return {devices:[
    {entity_id:'sensor.net_grid',state:'24',attributes:{device_class:'power',unit_of_measurement:'W'}},
    {entity_id:'person.example',state:'home'}]}});
  const result=await api.post('connect',{provider:'assistant',address:'10.0.0.1',key});
  assert.equal(result.devices.length,1);assert.equal(result.devices[0].capabilities[0].value,24);
  const match=vm.runInNewContext(read('autolink.js')+'\nhmAutoMatch');
  const {bindings}=match(result.devices,{gridNet:{unit:'W'}});
  assert.equal(bindings.gridNet.id,JSON.stringify(['sensor.net_grid',result.devices[0].capabilities[0].id]));
  assert(!JSON.stringify(result).includes(key));
  assert.equal((await api.post('read',{},result.token)).hub,result.hub);
  release();
  await assert.rejects(api.post('read',{},result.token),{status:401});
});
test('native adapter rejects loopback and unexpected hub swaps',async t=>{
  const {api,set}=load(t);
  const args={provider:'homey',address:'127.0.0.1',key:crypto.randomUUID()};
  await assert.rejects(api.post('connect',args),{status:400});
  set(()=>({identity:'alpha',devices:{}}));
  const s=await api.post('connect',{...args,address:'10.0.0.1'});
  set(()=>({identity:'beta',devices:{}}));
  await assert.rejects(api.post('read',{},s.token),{status:401});
});

function appleFixture(){
  const calls=[];
  const plugin={
    async homeKitHomes(){calls.push('homes');return {homes:[
      {id:'home-a',name:'A'}, {id:'home-b',name:'B'}
    ]}},
    async homeKitRead({homeId}){
      calls.push(homeId);
      return {identity:homeId,devices:{
        test:{name:'Garden',available:true,capabilitiesObj:{
          'measure_temperature.1':{value:12,units:'°C',title:'Outdoor temperature'},
          'onoff.2':{value:true,title:'Light'},
          'unsupported.3':{value:'hidden'}
        }},
        sensor:{name:'Home battery',available:true,capabilitiesObj:{
          'measure_battery.4':{value:62,units:'%',title:'Battery level'}
        }}
      }};
    },
    async homeKitClose(){calls.push('closed');return {}}
  };
  return {calls,plugin};
}
test('Apple Home requires native iOS methods and explicit home selection',async t=>{
  const {plugin,calls}=appleFixture();
  for(const platform of ['web','android']){
    const {api}=load(t,{platform,plugin});
    assert.equal(api.homeKit,false);
    await assert.rejects(api.homes(),{status:400});
    await assert.rejects(api.post('connect',{provider:'apple',homeId:'home-a'}),{status:401});
  }
  assert.equal(load(t,{platform:'ios'}).api.homeKit,false);
  const {api,read}=load(t,{platform:'ios',plugin});
  assert.equal(api.homeKit,true);
  assert.deepEqual(calls,[]);
  await assert.rejects(api.post('connect',{provider:'apple',homeId:'home-a'}),{status:401});
  assert.equal((await api.homes()).length,2);
  await assert.rejects(api.post('connect',{provider:'apple',homeId:'unknown'}),{status:401});
  assert.deepEqual(calls,['homes']);
  const conn=await api.post('connect',{provider:'apple',homeId:'home-b'});
  assert.equal(conn.provider,'apple');
  assert.equal(conn.devices.length,2);
  assert.equal(conn.devices[0].capabilities.length,2);
  assert.equal(conn.devices[0].capabilities[0].value,12);
  assert.equal(conn.devices[0].capabilities[1].value,true);
  assert(!JSON.stringify(conn).includes('home-b'));
  await assert.rejects(api.share(conn),{status:403});
  assert.match(read('app.js'),/if\(hmAppleActive\(\)\)return toast\('Apple Home readings/);
  assert.equal((await api.post('read',{},conn.token)).hub,conn.hub);
  await api.post('disconnect',{},conn.token);
  await assert.rejects(api.post('read',{},conn.token),{status:401});
  assert.deepEqual(calls,['homes','home-b','home-b','closed']);
});
test('HomeKit permission changes, cancellation and home removal prevent stale data',async t=>{
  const {plugin,calls}=appleFixture();
  let denied=true,identity='home-a';
  const homes=plugin.homeKitHomes;
  const deniedError=()=>Object.assign(Error('private details'),{code:'403'});
  plugin.homeKitHomes=async()=>{if(denied)throw deniedError();return homes()};
  plugin.homeKitRead=async()=>{if(denied)throw deniedError();return {identity,devices:{}}};
  const {api,release}=load(t,{platform:'ios',plugin});
  await assert.rejects(api.homes(),{status:403,message:/iOS Settings/});
  denied=false;
  const start=()=>api.post('connect',{provider:'apple',homeId:'home-a'});
  await api.homes();api.cancelHomes();
  await assert.rejects(start(),{status:401});
  await api.homes();
  const a=await start();
  denied=true;
  await assert.rejects(api.post('read',{},a.token),{status:403});
  await assert.rejects(api.post('read',{},a.token),{status:401});
  denied=false;
  await api.homes();
  const b=await start();
  identity='home-b';
  await assert.rejects(api.post('read',{},b.token),{status:401});
  await api.homes();
  release();
  assert.equal(calls.at(-1),'closed');
  await assert.rejects(start(),{status:401});
});
test('cancelling discovery or an in-flight Apple Home read discards a late result',async t=>{
  const {plugin,calls}=appleFixture();
  const discovery=Promise.withResolvers(),read=Promise.withResolvers();
  const homes=plugin.homeKitHomes;
  plugin.homeKitHomes=async()=>discovery.promise;
  plugin.homeKitRead=async()=>read.promise;
  const {api}=load(t,{platform:'ios',plugin});
  const pending=api.homes();
  api.cancelHomes();
  discovery.resolve(await homes());
  await assert.rejects(pending,{status:401});
  const start=()=>api.post('connect',{provider:'apple',homeId:'home-a'});
  await assert.rejects(start(),{status:401});
  await api.homes();
  const connecting=start();
  api.cancelHomes();
  read.resolve({identity:'home-a',devices:{}});
  await assert.rejects(connecting,{status:401});
  assert.equal(calls.filter(s=>s==='closed').length,2);
  await assert.rejects(start(),{status:401});
});
test('HomeKit accessory batteries stay separate from home storage and mappings are ephemeral',async t=>{
  const {plugin}=appleFixture();
  const {api,ui,read,context}=load(t,{platform:'ios',plugin});
  const run=source=>vm.runInContext(source,context);
  run(read('model.js'));run(read('autolink.js'));
  context.model=context.ObservatoryModel;
  context.state={bindings:{}};
  context.finite=Number.isFinite;
  context.navigate=()=>{};
  context.FormData=class{get(k){return k==='hotWater'?JSON.stringify(['test','measure_temperature.1']):''}has(){return false}};
  context.imported=null;
  run(ui);
  await api.homes();
  context.conn=await api.post('connect',{provider:'apple',homeId:'home-b'});
  run("hm={...hmBlank('apple'),...conn,session:conn.token};hmSyncMeters();hmSnapshot()");
  assert.equal(run('hm.samples[0].values.outdoor'),12);
  assert.equal(run('hm.samples[0].values.batterySOC'),null);
  await run("hmSubmit({id:'hmMap'})");
  run('hmSyncMeters()');
  assert.equal(run('hm.bindings.outdoor'),undefined);
  assert.equal(run('hm.bindings.hotWater.id'),JSON.stringify(['test','measure_temperature.1']));
  assert.deepEqual(context.state,{bindings:{}});
  await run('hmClose()');
  assert.equal(run('hm.devices.length+hm.samples.length+Object.keys(hm.bindings).length'),0);
});
