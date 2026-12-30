'use strict';
// Weather is deliberately separate from device readings and sample meters.
// Only an explicit selection supplies coordinates. A saved text label alone
// must never trigger a request, even on an existing private home profile.
globalThis.RavenWeather=(()=>{
  const searchURL='https://geocoding-api.open-meteo.com/v1/search';
  const forecastURL='https://api.open-meteo.com/v1/forecast';
  const source='<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>';
  const places='<a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a>';
  const conditions={
    0:'Clear',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Freezing fog',
    51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',56:'Freezing drizzle',57:'Heavy freezing drizzle',
    61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Heavy freezing rain',
    71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',80:'Light showers',81:'Showers',
    82:'Intense showers',85:'Snow showers',86:'Heavy snow showers',95:'Thunderstorm',
    96:'Thunderstorm with hail',97:'Heavy thunderstorm',99:'Thunderstorm with heavy hail'
  };
  const current='temperature_2m,apparent_temperature,weather_code,is_day,relative_humidity_2m,wind_speed_10m,cloud_cover,precipitation';
  const refreshMs=15*60000, retryMs=60000;
  const valid=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
  const clean=s=>typeof s==='string'?s.trim().slice(0,64):'';
  const rounded=n=>Math.round(n*100)/100;
  function locationOf(p){
    if(!clean(p?.name)||!valid(p.latitude,-90,90)||!valid(p.longitude,-180,180))return null;
    return {name:clean(p.name),latitude:rounded(p.latitude),longitude:rounded(p.longitude)};
  }
  function matches(data){
    if(!Array.isArray(data?.results))return [];
    const seen=new Set(),results=[];
    for(const result of data.results){
      const place=locationOf(result);
      if(!place)continue;
      const region=[...new Set([clean(result.admin1),clean(result.country)||clean(result.country_code)])]
        .filter(name=>name&&name!==place.name).join(', ');
      const label=[place.name,region].filter(Boolean).join(', ');
      const key=[label,place.latitude,place.longitude].join('/');
      if(seen.has(key))continue;
      seen.add(key);
      results.push({title:place.name,region,place:{...place,name:clean(label)}});
      if(results.length===6)break;
    }
    return results;
  }
  function parse(data,now){
    const c=data?.current;
    if(!valid(c?.temperature_2m,-100,75)||!valid(c.time,(now-3600000)/1000,(now+900000)/1000))
      throw Error('Weather unavailable');
    let time,zone=null;
    try{
      time=new Intl.DateTimeFormat('en-GB',{timeZone:data.timezone||'UTC',day:'numeric',month:'short',
        hour:'2-digit',minute:'2-digit',timeZoneName:'short'}).format(c.time*1000);
      if(typeof data.timezone==='string'&&data.timezone)zone=data.timezone;
    }catch{time=new Date(c.time*1000).toUTCString()}
    const code=Number.isInteger(c.weather_code)?c.weather_code:-1;
    const symbol=code===0||code===1?(c.is_day===0?'moon':'sun'):code>=95?'energy':
      code>=51&&code<=67||code>=80&&code<=82?'droplet':'cloud';
    const format=(v,min,max,unit)=>valid(v,min,max)?Math.round(v)+unit:'—';
    return {temperature:Math.round(c.temperature_2m)+'°C',time,at:c.time*1000,symbol,code,
      zone,daylight:c.is_day===0?false:c.is_day===1?true:null,
      cloud:valid(c.cloud_cover,0,100)?c.cloud_cover/100:null,
      precipitation:valid(c.precipitation,0,1000)?c.precipitation:null,
      windKmh:valid(c.wind_speed_10m,0,500)?c.wind_speed_10m:0,
      description:conditions[code]||'Conditions unavailable',feels:format(c.apparent_temperature,-150,120,'°C'),
      wind:format(c.wind_speed_10m,0,500,' km/h'),humidity:format(c.relative_humidity_2m,0,100,'%')};
  }
  async function get(url,params,controller,headers){
    const timer=setTimeout(()=>controller.abort(),9000);
    try{
      const response=await fetch(params?url+'?'+new URLSearchParams(params):url,{
        signal:controller.signal,headers,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'
      });
      if(!response.ok)throw Error('Weather unavailable');
      return await response.json();
    }finally{clearTimeout(timer)}
  }

  // Keep the dashboard and one optional unsaved preview in memory. Selecting
  // a result and immediately saving the form shares the same in-flight fetch.
  let saved=null,preview=null,sequence=0,search=null,started=false;
  const same=(record,p)=>record&&p&&record.place.latitude===p.latitude&&record.place.longitude===p.longitude;
  function reading(place){
    if(same(saved,place))return saved;
    if(same(preview,place))return preview;
    return {place,until:0};
  }
  function load(record,force=false){
    if(record.promise)return record.promise;
    if(!force&&record.until>Date.now())return Promise.resolve();
    const {latitude,longitude}=record.place,controller=record.controller=new AbortController();
    record.promise=get(forecastURL,{latitude,longitude,current,timezone:'auto',timeformat:'unixtime',
      temperature_unit:'celsius',wind_speed_unit:'kmh'},controller)
      .then(data=>{
        record.data=parse(data,Date.now());
        record.failed=false;
        record.until=Date.now()+refreshMs;
      })
      .catch(()=>{record.failed=true;record.until=Date.now()+retryMs})
      .finally(()=>{
        record.promise=record.controller=null;
        if(record===saved)paint();
      });
    return record.promise;
  }
  function sync(force=false){
    const place=state.started?locationOf(state.weatherLocation):null;
    if((saved||place)&&!same(saved,place)){
      if(saved&&saved!==preview)saved.controller?.abort();
      saved=place?reading(place):null;
      globalThis.RavenProperty?.refresh();
    }
    if(!saved)return;
    saved.place=place;
    if(!document.hidden)load(saved,force);
  }
  function glyph(key,size){
    if(key!=='cloud')return icon(key,size);
    return '<svg class="icon" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" width="'+size+'" height="'+size+'" viewBox="0 0 24 24"><path d="M7 19a5 5 0 0 1-.7-9.95A6.1 6.1 0 0 1 18 10.1 4.5 4.5 0 0 1 17.5 19Z"/></svg>';
  }
  function header(fallback){
    const place=locationOf(state.weatherLocation);
    if(!place)return fallback;
    const record=same(saved,place)?saved:same(preview,place)?preview:null;
    const data=record?.data;
    const stale=record?.failed||data&&Date.now()-data.at>3600000;
    const desc=stale?(data?'Last known':'Unavailable'):data?.description||'Loading';
    const temp=data?.temperature||'—';
    const hint=esc('Weather for '+place.name+' · '+temp+' · '+desc);
    return '<button type="button" class="weather wxSummary" data-wx="open" title="'+hint+'" aria-label="'+hint+
      '" aria-haspopup="dialog">'+glyph(data?.symbol||'cloud',23)+'<span><b>'+temp+'</b><small>'+desc+'</small></span></button>';
  }
  function details(){
    const {place,data,failed,promise}=saved;
    const stale=failed||data&&Date.now()-data.at>3600000;
    return '<div class="wxPlace">'+icon('pin',17)+esc(place.name)+'</div>'+
      (stale?'<p role="status" class="gold">Weather could not be updated.'+(data?' Showing the last known reading.':' Check your internet connection.')+'</p>':'')+
      (data?'<div class="wxNow">'+glyph(data.symbol,43)+'<strong>'+data.temperature+'</strong><span>'+data.description+'</span></div>'+
        detailRow('Feels like',data.feels)+detailRow('Humidity',data.humidity)+detailRow('Wind speed',data.wind)+
        '<p>Weather estimate for '+esc(data.time)+' · '+source+'</p>':failed?'':'<p role="status">Checking current conditions…</p>')+
      '<div class="buttons"><button type="button" data-wx="refresh" class="secondary" '+(promise?'disabled':'')+'>'+
      (promise?'Updating…':'Refresh weather')+'</button><button type="button" class="link" data-wx="edit">Change location</button></div>';
  }
  function paint(){
    const chip=document.querySelector('#head .wxSummary'),body=document.querySelector('#modal .wxBody');
    if(!saved||!same(saved,locationOf(state.weatherLocation)))return;
    globalThis.RavenProperty?.refresh();
    const focus=document.activeElement;
    if(chip){
      chip.outerHTML=header('');
      if(focus===chip)document.querySelector('#head .wxSummary')?.focus({preventScroll:true});
    }
    if(body){
      const previous=body.contains(focus)&&focus.dataset.wx;
      body.innerHTML=details();
      if(previous)body.querySelector('[data-wx="'+previous+'"]')?.focus({preventScroll:true});
    }
  }
  function field(value='',initial=state.weatherLocation){
    const id='wxPlace'+(++sequence),place=locationOf(initial);
    const coords=place&&place.name===value?' data-place="'+esc(JSON.stringify(place))+'"':'';
    return '<div class="wxField"><div class="wxTitle"><label for="'+id+'">Weather location</label>'+
      '<button class="link" type="button" data-wx="locate">'+icon('target',15)+'Use my location</button></div>'+
      '<input type="search" autocomplete="off" spellcheck="false" name="place" id="'+id+'" maxlength="64" role="combobox" '+
      'aria-autocomplete="list" aria-expanded="false" aria-controls="'+id+'List" aria-describedby="'+id+'Help" '+
      'placeholder="Search city or postal code" value="'+esc(value)+'"'+coords+'>'+
      '<div class="wxList" role="listbox" aria-label="Matching locations" id="'+id+'List" hidden></div>'+
      '<small class="wxStatus" role="status" aria-live="polite">'+(coords?'Weather linked':'')+'</small>'+
      '<small class="wxHelp" id="'+id+'Help">Optional. Pick a result for weather. '+source+
      ' receives your search and rounded coordinates. Places by '+places+'.</small>'+
      '<div class="wxNetwork"><button type="button" class="link" data-wx="network" aria-describedby="'+id+'Network">'+
      icon('devices',15)+'Check network IP</button><small id="'+id+'Network">Asks GeoJS to estimate your city from your public IP. A VPN can change the result.</small>'+
      '<div class="wxAddresses" role="status" aria-live="polite"><small class="wxLAN"></small><small class="wxPublic"></small></div>'+
      '<button type="button" class="link" data-wx="network-use" hidden>Use this city for weather</button></div></div>';
  }
  function isAddress(ip){
    if(typeof ip!=='string'||ip.length>45)return false;
    if(/^\d{1,3}(\.\d{1,3}){3}$/.test(ip))return ip.split('.').every(n=>Number(n)<=255);
    if(!ip.includes(':')||!/^[a-f0-9:.]+$/i.test(ip))return false;
    try{return new URL('http://['+ip+']/').hostname.startsWith('[')}catch{return false}
  }
  // Keep the IPs in the transient display only. The optional weather draft
  // contains the same rounded coordinates as a normal city search.
  const networkDrafts=new WeakMap();
  async function checkNetwork(box,button){
    if(button.disabled)return;
    stop();
    const local=box.querySelector('.wxLAN'),external=box.querySelector('.wxPublic');
    const use=box.querySelector('[data-wx="network-use"]');
    button.disabled=use.hidden=true;
    networkDrafts.delete(box);
    local.textContent='';
    external.textContent='Checking public IP…';
    const lookup=get('https://get.geojs.io/v1/ip/geo.json',null,new AbortController()).then(data=>{
      if(!box.isConnected)return;
      if(data?.error||!isAddress(data?.ip))throw Error('Missing IP');
      const city=clean(data.city),country=clean(data.country)||clean(data.country_code);
      const label=city?[city,country].filter(Boolean).join(', '):'';
      external.textContent='Public IP · '+data.ip+(label?' · Approximate city · '+label:' · City unavailable');
      const coord=v=>typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):v;
      const place=locationOf({name:label,latitude:coord(data.latitude),longitude:coord(data.longitude)});
      if(place){
        networkDrafts.set(box,place);
        use.hidden=false;
      }
    }).catch(()=>{external.textContent='Public IP unavailable. You can still search for a city.'});
    let lan;
    if(globalThis.RavenHome&&['http://127.0.0.1:8792','raven://app'].includes(globalThis.location?.origin)){
      local.textContent='Checking local IP…';
      lan=get('/network-info',null,new AbortController(),{'X-Raven-Network':'local'}).then(data=>{
        const addresses=Array.isArray(data?.addresses)?data.addresses.filter(isAddress):[];
        local.textContent=addresses.length?'Local IP · '+addresses.join(', '):'Local IP unavailable.';
      }).catch(()=>{local.textContent='Local IP unavailable.'});
    }
    await Promise.all([lookup,lan]);
    button.disabled=false;
  }
  function selection(form){
    const input=form?.elements?.place;
    if(!input?.dataset.place)return null;
    try{
      const place=locationOf(JSON.parse(input.dataset.place));
      return place&&place.name===input.value.trim()?place:null;
    }catch{return null}
  }
  function stop(){
    if(!search)return;
    const {timer,controller,list,input,status,locate}=search;
    clearTimeout(timer);
    controller?.abort();
    list.hidden=true;
    list.replaceChildren();
    input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded','false');
    if(locate)locate.disabled=false;
    status.textContent='';
    search=null;
  }
  function startSearch(box){
    stop();
    if(preview&&preview!==saved)preview.controller?.abort();
    preview=null;
    const input=box.querySelector('input');
    search={box,input,list:box.querySelector('.wxList'),status:box.querySelector('.wxStatus'),index:-1};
    return search;
  }
  function message(job,text){
    stop();
    job.status.textContent=text;
  }
  function choose(job,place){
    const {input,status}=job;
    stop();
    input.value=place.name;
    input.dataset.place=JSON.stringify(place);
    status.textContent='Checking weather…';
    const ticket=preview=reading(place);
    load(ticket).then(()=>{
      if(ticket!==preview||!input.isConnected||!same(ticket,selection(input.form)))return;
      status.textContent=ticket.failed?'Location selected. Weather is temporarily unavailable.':
        ticket.data.temperature+' · '+ticket.data.description+' · '+ticket.data.time;
    });
  }
  function lookup(box){
    const job=startSearch(box),{input,status,list}=job;
    delete input.dataset.place;
    const name=input.value.trim();
    if(name.length<2)return message(job,name?'Enter at least two characters.':'');
    job.timer=setTimeout(async()=>{
      if(!input.isConnected||job!==search)return;
      status.textContent='Searching…';
      job.controller=new AbortController();
      try{
        const data=await get(searchURL,{name,count:6,language:'en'},job.controller);
        if(job!==search||!input.isConnected)return;
        job.results=matches(data);
        if(!job.results.length)return message(job,'No matches. Try a nearby town or add the country.');
        list.innerHTML=job.results.map(({title,region},i)=>
          '<div id="'+list.id+'-'+i+'" role="option" aria-selected="false" data-index="'+i+'">'+icon('pin',16)+
          '<div><b>'+esc(title)+'</b><small>'+esc(region)+'</small></div></div>').join('');
        list.hidden=false;
        input.setAttribute('aria-expanded','true');
        status.textContent=job.results.length+' found. Choose a location.';
      }catch{if(search===job)message(job,'Search unavailable. Try again or keep this as a label.')}
    },320);
  }
  function locate(box,button){
    const job=startSearch(box);
    if(!navigator.geolocation)return message(job,'Location unavailable. Search by city or postal code.');
    job.locate=button;
    button.disabled=true;
    job.status.textContent='Finding your approximate location…';
    const fail=err=>{
      if(search===job)message(job,(err?.code===1?'Location permission denied.':'Location unavailable.')+' Search by city or postal code.');
    };
    try{
      navigator.geolocation.getCurrentPosition(({coords})=>{
        if(search!==job||!box.isConnected)return;
        const place=locationOf({name:'Current location',latitude:coords.latitude,longitude:coords.longitude});
        if(place)choose(job,place);else fail();
      },fail,{enableHighAccuracy:false,timeout:10000,maximumAge:300000});
    }catch{fail()}
  }
  function keyboard(e){
    if(e.isComposing||!search||e.target!==search.input)return;
    const {input,list,results}=search;
    if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation();stop();return;
    }
    if(e.key==='Enter'){
      e.preventDefault();
      if(results)choose(search,results[Math.max(0,search.index)].place);
      return;
    }
    if(!results||!['ArrowDown','ArrowUp'].includes(e.key))return;
    e.preventDefault();
    const n=results.length,i=search.index;
    search.index=e.key==='ArrowDown'?(i+1)%n:(i<=0?n-1:i-1);
    const el=list.children[search.index];
    for(const item of list.children)item.setAttribute('aria-selected',String(item===el));
    input.setAttribute('aria-activedescendant',el.id);
    el.scrollIntoView({block:'nearest'});
  }
  function click(e){
    const el=e.target.closest('[data-wx]'),box=e.target.closest('.wxField');
    if(search&&search.box!==box)stop();
    const result=e.target.closest('.wxList [role="option"]');
    if(result&&search?.box===box)return choose(search,search.results[Number(result.dataset.index)].place);
    switch(el?.dataset.wx){
      case 'network':return checkNetwork(box,el);
      case 'network-use':{
        const place=networkDrafts.get(box);
        if(place)choose(startSearch(box),place);
        break;
      }
      case 'locate':return locate(box,el);
      case 'open':
        sync();
        if(saved)showModal('wxDialog','Current weather','<div class="wxBody">'+details()+'</div>');
        break;
      case 'refresh':sync(true);paint();break;
      case 'edit':
        if(page==='settings')closeModal();else navigate('settings');
        document.querySelector('#profile [name="place"]')?.focus();
        break;
    }
  }
  function start(){
    if(started)return;
    started=true;
    document.addEventListener('keydown',keyboard,true);
    document.addEventListener('input',e=>{
      if(e.target.matches('.wxField input')&&!e.isComposing)lookup(e.target.closest('.wxField'));
    });
    // Keep focus on the combobox. Otherwise a focusable ancestor can receive
    // focus on mousedown and dismiss the suggestions before click arrives.
    document.addEventListener('mousedown',e=>{
      if(e.target.closest('.wxList [role="option"]'))e.preventDefault();
    });
    document.addEventListener('click',click);
    document.addEventListener('focusin',e=>{if(search&&!search.box.contains(e.target))stop()});
    document.addEventListener('visibilitychange',()=>sync());
    window.addEventListener('online',()=>{if(saved?.failed)sync(true)});
    window.addEventListener('pagehide',()=>{
      stop();
      saved?.controller?.abort();preview?.controller?.abort();
      preview=saved=null;
    });
    window.addEventListener('pageshow',()=>sync());
    setInterval(()=>sync(),60000);
    sync();
  }
  // The scene consumes the same verified observation as the header. Never
  // expose a search preview, old station, failed refresh or stale reading.
  function observation(){
    const data=saved?.data,age=Date.now()-data?.at;
    if(!state.started||!data||saved.failed||!same(saved,locationOf(state.weatherLocation))||
       !Number.isFinite(age)||age>3600000||age< -900000||data.daylight===null||
       !Object.hasOwn(conditions,data.code))return null;
    const {code,daylight,windKmh,description,temperature,at,cloud,precipitation}=data;
    return {code,daylight,windKmh,description,temperature,at,cloud,precipitation};
  }
  function timeZone(){
    return same(saved,locationOf(state.weatherLocation))?saved?.data?.zone||null:null;
  }
  return {field,selection,header,start,sync,observation,timeZone};
})();
