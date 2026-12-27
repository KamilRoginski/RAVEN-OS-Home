'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const script=fs.readFileSync(path.join(__dirname,'../home/weather.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function harness(){
  const state={started:true,location:'Private label'};
  const requests=[],handlers={},timers=new Map();
  let answer=()=>({timezone:'Europe/Paris',current:{time:Math.floor(Date.now()/1000),temperature_2m:18.3,weather_code:61}});
  const context=vm.createContext({
    URL,URLSearchParams,AbortController,state,icon:()=>'',esc:s=>String(s).replaceAll('<','&lt;').replaceAll('"','&quot;'),
    navigator:{},window:{addEventListener(){}},
    document:{hidden:false,querySelector(){return null},addEventListener(event,fn){handlers[event]=fn}},
    setInterval(){},setTimeout(fn,delay){timers.set(fn,delay);return fn},clearTimeout(fn){timers.delete(fn)},
    fetch:async(url,params)=>{requests.push({url:new URL(url,context.location?.origin),params});return {ok:true,json:async()=>answer(url)}}
  });
  vm.runInContext(script,context);
  const api=context.RavenWeather;
  api.start();
  const status={},list={id:'results',replaceChildren(){this.innerHTML=''}};
  const input={value:'',isConnected:true,dataset:{},setAttribute(){},removeAttribute(){},matches:()=>true,closest:()=>box};
  input.form={elements:{place:input}};
  const lan={},external={},use=button('network-use'),check=button('network');
  function button(wx){const b={dataset:{wx},closest:s=>s==='.wxField'?box:s==='[data-wx]'?b:null};return b}
  const box={isConnected:true,querySelector:s=>({input,'.wxList':list,'.wxStatus':status,'.wxLAN':lan,
    '.wxPublic':external,'[data-wx="network-use"]':use}[s])};
  return {api,state,requests,status,list,input,handlers,context,box,lan,external,use,check,reply(fn){answer=fn},
    async runSearch(){
      for(const [fn,delay] of timers)if(delay<1000){timers.delete(fn);await fn()}
    }};
}
test('Time zone stays with the selected weather location and ignores invalid zone IDs',async()=>{
  const h=harness();
  assert.equal(h.api.timeZone(),null);
  h.state.weatherLocation={name:'Station',latitude:49,longitude:2};
  h.api.sync();
  await tick();
  assert.equal(h.api.timeZone(),'Europe/Paris');
  h.state.weatherLocation={name:'Second station',latitude:52,longitude:7};
  assert.equal(h.api.timeZone(),null);
  h.reply(()=>({timezone:'Invalid/Station',current:{time:Math.floor(Date.now()/1000),temperature_2m:14,weather_code:1}}));
  h.api.sync();
  await tick();
  assert.equal(h.api.timeZone(),null);
});
test('network lookup is opt-in, keeps the selected place, and offers a separate rounded city draft',async()=>{
  const h=harness(),{api,handlers,state,requests,input,external,use,check}=h;
  assert.match(api.field('Existing city'),/Check network IP.*GeoJS/);
  const saved=state.weatherLocation={name:'Existing city',latitude:49,longitude:10};
  input.value=saved.name;
  input.dataset.place=JSON.stringify(saved);
  assert.equal(requests.length,0);
  h.reply(()=>({ip:'2001:db8::5',city:'Sample',country:'Germany',latitude:'48.26571',longitude:'9.9941'}));
  await handlers.click({target:check});
  assert.equal(requests.length,1);
  const {url,params}=requests[0];
  assert.equal(url.href,'https://get.geojs.io/v1/ip/geo.json');
  assert.equal(params.headers,undefined);
  assert.equal(params.credentials,'omit');
  assert.equal(params.referrerPolicy,'no-referrer');
  assert.equal(params.redirect,'error');
  assert.equal(params.cache,'no-store');
  assert.equal(api.selection(input.form).name,'Existing city');
  assert.match(external.textContent,/2001:db8::5.*Sample, Germany/);
  assert.equal(use.hidden,false);
  handlers.click({target:use});
  assert.deepEqual(JSON.parse(JSON.stringify(api.selection(input.form))),{name:'Sample, Germany',latitude:48.27,longitude:9.99});
  assert.equal(state.weatherLocation,saved);
  assert.doesNotMatch(JSON.stringify(state)+input.dataset.place+requests[1].url.href,/db8|48\.26571/);
  await tick();
});
test('only the private local profile requests LAN addresses, independently of public lookup failures',async()=>{
  const h=harness(),{context,requests,handlers,check,lan,external,use,input}=h;
  context.location={origin:'http://127.0.0.1:8792'};
  h.reply(url=>{
    if(url==='/network-info')return {addresses:['192.168.10.2','bad']};
    throw Error('Offline');
  });
  input.value='Typed place';
  await handlers.click({target:check});
  assert.equal(requests.length,1);
  context.RavenHome={};
  await handlers.click({target:check});
  assert.equal(requests.length,3);
  assert.equal(requests[2].url.pathname,'/network-info');
  assert.equal(requests[2].params.headers['X-Raven-Network'],'local');
  assert.match(lan.textContent,/192\.168\.10\.2$/);
  assert.match(external.textContent,/unavailable/);
  assert.equal(input.value,'Typed place');
  assert.equal(use.hidden,true);
  assert.equal(check.disabled,false);
  context.location.origin='http://127.0.0.1:8793';
  h.reply(()=>({ip:'203.0.113.8',city:'No coordinates'}));
  await handlers.click({target:check});
  assert.equal(requests.length,4);
  assert.match(external.textContent,/203\.0\.113\.8/);
  assert.equal(lan.textContent,'');
  assert.equal(use.hidden,true);
});
test('scene weather is limited to the selected station and a fresh observation',async()=>{
  const h=harness(),{state,api,requests}=h;
  assert.equal(api.observation(),null);
  state.weatherLocation={name:'Selected',latitude:47,longitude:10};
  const time=Math.floor(Date.now()/1000);
  h.reply(()=>({current:{time,temperature_2m:8.4,is_day:0,weather_code:61,wind_speed_10m:18,cloud_cover:87,precipitation:.6}}));
  api.sync();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(api.observation())),{
    code:61,daylight:false,windKmh:18,description:'Light rain',temperature:'8°C',at:time*1000,cloud:.87,precipitation:.6
  });
  assert.equal(requests.length,1);
  state.weatherLocation.longitude=11;
  assert.equal(api.observation(),null);
  state.weatherLocation.longitude=10;
  h.reply(()=>({current:{time:time-4000,temperature_2m:9,is_day:1,weather_code:0}}));
  api.sync(true);await tick();
  assert.equal(api.observation(),null);
  h.reply(()=>({current:{time,temperature_2m:8.4,weather_code:61}}));
  api.sync(true);await tick();
  assert.equal(api.observation(),null);
});
test('old labels are never geocoded and a changed label clears the saved weather station',()=>{
  const {api,state,input,requests}=harness();
  assert.equal(api.header('outdoor sensor'),'outdoor sensor');
  assert.doesNotMatch(api.field(state.location),/data-place=/);
  input.value='Example';
  input.dataset.place=JSON.stringify({name:'Example',latitude:48.51289,longitude:-0.13479});
  const p=api.selection(input.form);
  assert.equal(p.latitude,48.51);assert.equal(p.longitude,-0.13);
  input.value='Elsewhere';
  assert.equal(api.selection(input.form),null);
  for(const latitude of [null,91,'42',-91,undefined]){
    state.weatherLocation={name:'Example',latitude,longitude:10};
    api.sync();
  }
  assert.equal(requests.length,0);
});
test('autocomplete debounces, disambiguates towns, escapes the response and only looks up weather after selection',async()=>{
  const h=harness();
  const {api,handlers,input,list,requests,state}=h;
  h.reply(()=>({results:[
    {name:'<City>',admin1:'Region',country:'Country',latitude:48.1234,longitude:7.44678},
    {name:'<City>',admin1:'Region',country:'Country',latitude:48.1234,longitude:7.44678},
    {name:'Unknown',latitude:NaN,longitude:1},
    {name:'City',admin1:'Other',country:'Country',latitude:5,longitude:11}
  ]}));
  for(const text of ['A','Ax','Axe, FR']){input.value=text;handlers.input({target:input})}
  assert.equal(requests.length,0);
  await h.runSearch();
  assert.equal(requests.length,1);
  assert.equal(requests[0].url.origin,'https://geocoding-api.open-meteo.com');
  assert.equal(requests[0].url.searchParams.get('name'),'Axe, FR');
  assert.equal(list.hidden,false);
  assert.match(list.innerHTML,/Region, Country/);
  assert.match(list.innerHTML,/Other, Country/);
  assert.doesNotMatch(list.innerHTML,/<City>|Unknown/);
  assert.equal((list.innerHTML.match(/role="option"/g)||[]).length,2);
  h.reply(()=>({current:{time:Math.floor(Date.now()/1000),temperature_2m:-3.2,weather_code:73}}));
  handlers.keydown({target:input,key:'Enter',preventDefault(){}});
  await tick();
  assert.equal(list.hidden,true);
  state.weatherLocation=api.selection(input.form);
  assert.equal(state.weatherLocation.name,'<City>, Region, Country');
  assert.match(api.header('sample'),/-3°C/);
  api.sync();
  assert.match(api.header('sample'),/Snow/);
  assert.equal(requests.length,2);
  const {url,params}=requests[1];
  assert.equal(url.origin,'https://api.open-meteo.com');
  assert.equal(url.searchParams.get('latitude'),'48.12');
  assert.equal(url.searchParams.get('longitude'),'7.45');
  assert.equal(params.credentials,'omit');
  assert.equal(params.referrerPolicy,'no-referrer');
  assert.doesNotMatch(url.href,/Private|City|Axe/);
});
test('device location is only requested on tap, denial falls back to search and precise coordinates never leave',async()=>{
  const {api,handlers,context,box,input,status,requests}=harness();
  let success,failure;
  context.navigator.geolocation={getCurrentPosition(ok,fail,options){
    assert.equal(options.enableHighAccuracy,false);
    success=ok;failure=fail;
  }};
  const button={dataset:{wx:'locate'},closest:s=>s==='.wxField'?box:s==='[data-wx]'?button:null};
  assert.equal(success,undefined);
  handlers.click({target:button});
  failure({code:1});
  assert.match(status.textContent,/permission denied/);
  assert.equal(requests.length,0);
  handlers.click({target:button});
  success({coords:{latitude:31.123456,longitude:-1.00924}});
  await tick();
  const place=api.selection(input.form);
  assert.equal(place.latitude,31.12);assert.equal(place.longitude,-1.01);
  assert.doesNotMatch(JSON.stringify(place)+requests[0].url.href,/31\.123|-1\.009/);
});
test('readings are scoped to one saved location, stale values are marked and errors never show demo temperatures',async()=>{
  const h=harness();
  const {state,api,requests}=h;
  state.weatherLocation={name:'A',latitude:40,longitude:2};
  api.sync();api.sync();
  await tick();
  assert.match(api.header('Demo'),/18°C/);
  assert.equal(requests.length,1);
  h.reply(()=>({current:{time:1,temperature_2m:7}}));
  api.sync(true);await tick();
  assert.match(api.header('Demo'),/Last known/);
  state.weatherLocation={name:'B',latitude:42,longitude:2};
  api.sync();await tick();
  assert.match(api.header('Demo'),/Unavailable/);
  assert.doesNotMatch(api.header('Demo'),/18°C|7°C|Demo/);
  state.weatherLocation=null;
  api.sync();
  assert.equal(api.header('sensor'),'sensor');
});
