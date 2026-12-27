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
    URLSearchParams,AbortController,state,icon:()=>'',esc:s=>String(s).replaceAll('<','&lt;').replaceAll('"','&quot;'),
    navigator:{},window:{addEventListener(){}},
    document:{hidden:false,querySelector(){return null},addEventListener(event,fn){handlers[event]=fn}},
    setInterval(){},setTimeout(fn,delay){timers.set(fn,delay);return fn},clearTimeout(fn){timers.delete(fn)},
    fetch:async(url,params)=>{requests.push({url:new URL(url),params});return {ok:true,json:async()=>answer()}}
  });
  vm.runInContext(script,context);
  const api=context.RavenWeather;
  api.start();
  const status={},list={id:'results',replaceChildren(){this.innerHTML=''}};
  const input={value:'',isConnected:true,dataset:{},setAttribute(){},removeAttribute(){},matches:()=>true,closest:()=>box};
  input.form={elements:{place:input}};
  const box={isConnected:true,querySelector:s=>({input,'.wxList':list,'.wxStatus':status}[s])};
  return {api,state,requests,status,list,input,handlers,context,box,reply(fn){answer=fn},
    async runSearch(){
      for(const [fn,delay] of timers)if(delay<1000){timers.delete(fn);await fn()}
    }};
}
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
