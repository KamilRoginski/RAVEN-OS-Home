'use strict';
// A local planning aid. Only an explicit forecast button requests weather.
// Model output never becomes a reading and never triggers device commands.
globalThis.RavenPlanner=(()=>{
  const H=3600000,D=24*H;
  const ok=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
  const limits={kwp:[.01,10000],tilt:[0,90],bearing:[0,360],loss:[0,95],
    kwp2:[.01,10000],tilt2:[0,90],bearing2:[0,360],hours:[1,8],litres:[0,1000000],daily:[.01,10000]};
  const validDate=v=>typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&
    Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  function sanitize(input){
    const c={};
    if(input&&typeof input==='object'&&!Array.isArray(input)){
      for(const [k,b] of Object.entries(limits)){
        if(Object.hasOwn(input,k)&&ok(input[k],...b)&&(k!=='hours'||Number.isInteger(input[k])))c[k]=input[k];
      }
      for(const k of ['measured','service'])if(Object.hasOwn(input,k)&&validDate(input[k]))c[k]=input[k];
    }
    return c;
  }
  function station(p){
    if(!ok(p?.latitude,-90,90)||!ok(p?.longitude,-180,180))return null;
    return {latitude:Math.round(p.latitude*100)/100,longitude:Math.round(p.longitude*100)/100};
  }
  const second=c=>['kwp2','tilt2','bearing2'].some(k=>c[k]!=null);
  const required=c=>['kwp','tilt','bearing','loss','hours',...(second(c)?['kwp2','tilt2','bearing2']:[])];
  const configured=c=>required(c).every(k=>c[k]!=null);
  function forecastURL(place,settings){
    const p=station(place),c=sanitize(settings);
    if(!p||!configured(c))throw Error('Choose a weather location and complete the solar settings first.');
    const url=new URL('https://api.open-meteo.com/v1/forecast');
    // User faces true north at 0 degrees. Provider uses south as zero.
    const params={...p,tilt:c.tilt,azimuth:c.bearing-180,timezone:'auto',forecast_days:3,timeformat:'unixtime',
      hourly:'global_tilted_irradiance,cloud_cover,precipitation'};
    for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
    return url;
  }
  const clock=(zone,opts)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,...opts}).format;
  function dayStamp(zone){
    const iso=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,day:'2-digit',month:'2-digit',year:'numeric'}).format;
    return t=>Date.parse(iso(t));
  }
  function nextDay(zone,now){
    const stamp=dayStamp(zone),today=stamp(now);
    // Find actual midnights. UTC offsets may change during the forecast day.
    function boundary(day){
      let lo=now,hi=now+3*D;
      while(hi-lo>1){
        const m=Math.floor((hi+lo)/2);
        if(stamp(m)<day)lo=m;
        else hi=m;
      }
      return hi;
    }
    const start=boundary(today+D),end=boundary(stamp(start)+D);
    if(!ok(end-start,22*H,26*H))throw Error('Invalid forecast day');
    return {start,end};
  }
  function estimate(payload,settings,now=Date.now(),extra=null){
    const zone=payload?.timezone,h=payload?.hourly,c=sanitize(settings),other=extra?.hourly;
    if(!configured(c)||typeof zone!=='string'||!zone||zone.length>72||!Array.isArray(h?.time)||
      h.time.length>100||!Array.isArray(h.global_tilted_irradiance)||h.time.length!==h.global_tilted_irradiance.length)
      throw Error('Incomplete forecast');
    const units=payload.hourly_units;
    if(units&&(!['W/m²','W/m2'].includes(units.global_tilted_irradiance)||
      units.cloud_cover&&units.cloud_cover!=='%'||units.precipitation&&units.precipitation!=='mm'))throw Error('Unexpected units');
    if(second(c)&&(zone!==extra?.timezone||!Array.isArray(other?.time)||other.time.length!==h.time.length||
      !Array.isArray(other.global_tilted_irradiance)||other.global_tilted_irradiance.length!==h.time.length||
      extra.hourly_units&&!['W/m²','W/m2'].includes(extra.hourly_units.global_tilted_irradiance)))
      throw Error('Second plane missing or incompatible');
    const {start,end}=nextDay(zone,now);
    const rows=[];
    for(let t=start;t<end;t+=H)rows.push({at:t,until:Math.min(t+H,end),energy:0,ms:0});
    let prior=-Infinity,rain=0,wetMs=0,cloudTotal=0,cloudMs=0,covered=0,total=0;
    for(let i=0;i<h.time.length;i++){
      const endAt=h.time[i]*1000;
      if(!Number.isSafeInteger(h.time[i])||endAt-prior<H)throw Error('Overlapping forecast intervals');
      if(second(c)&&other.time[i]!==h.time[i])throw Error('Second plane time mismatch');
      prior=endAt;
      if(endAt<=start||endAt-H>=end)continue;
      // Irradiance and precipitation belong to the hour ENDING at this
      // timestamp. Split on boundaries in half-hour time zones as well.
      const sun=h.global_tilted_irradiance[i],cc=h.cloud_cover?.[i],mm=h.precipitation?.[i];
      const overlap=Math.min(end,endAt)-Math.max(endAt-H,start);
      if(ok(mm,0,1000)){rain+=mm*overlap/H;wetMs+=overlap}
      if(ok(cc,0,100)){cloudTotal+=cc*overlap;cloudMs+=overlap}
      const sun2=second(c)?other.global_tilted_irradiance[i]:0;
      if(!ok(sun,0,2000)||!ok(sun2,0,2000))continue;
      const kw=(sun*c.kwp+sun2*(c.kwp2||0))/1000*(1-c.loss/100);
      for(const r of rows){
        const ms=Math.min(r.until,endAt)-Math.max(r.at,endAt-H);
        if(ms<=0)continue;
        r.ms+=ms;r.energy+=kw*ms/H;
        covered+=ms;total+=kw*ms/H;
      }
    }
    const duration=end-start,complete=covered===duration;
    let window=null;
    for(const r of rows)if(r.ms!==r.until-r.at)r.energy=null;
    if(complete){
      for(let i=0;i<=rows.length-c.hours;i++){
        const a=rows[i].at,b=rows[i+c.hours-1].until;
        if(b-a!==c.hours*H)continue;
        const energy=rows.slice(i,i+c.hours).reduce((sum,r)=>sum+r.energy,0);
        if(energy>.001&&energy>(window?.energy||0))window={start:a,end:b,energy};
      }
    }
    return {start,end,zone,at:now,rows,total:complete?total:null,window,
      covered:covered/H,hours:duration/H,cloud:cloudMs===duration?Math.round(cloudTotal/cloudMs):null,
      rain:wetMs===duration?rain:null};
  }
  function loadChange(samples,liveNow=null){
    if(!Array.isArray(samples)||samples.length<3)return null;
    const end=Date.parse(samples.at(-1)?.at);
    if(!Number.isFinite(end)||samples.at(-1)?.stale||liveNow!=null&&!ok(liveNow-end,-300000,300000))return null;
    const sums=[0,0],ms=[0,0];
    for(let i=samples.length-1;i>0;i--){
      const a=samples[i-1],b=samples[i],left=Date.parse(a.at),right=Date.parse(b.at),dt=right-left;
      if(!(dt>0)||right>end)return null;
      if(right<=end-2*H)break;
      const v=a.values?.siteLoad,w=b.values?.siteLoad;
      if(a.stale||b.stale||dt>600000||!ok(v,0,1e9)||!ok(w,0,1e9))continue;
      for(let j=0;j<2;j++){
        const lo=Math.max(left,end-(j+1)*H),hi=Math.min(right,end-j*H);
        if(lo>=hi)continue;
        ms[j]+=hi-lo;
        sums[j]+=(v+(w-v)*((lo-left)+(hi-left))/(2*dt))*(hi-lo);
      }
    }
    if(ms.some(t=>t<.90*H||t>H))return null;
    const watts=sums[0]/ms[0],prior=sums[1]/ms[1];
    if(prior<50)return null;
    const delta=watts-prior;
    return {watts,prior,percent:Math.round(100*delta/prior),alert:delta>=200&&delta>=prior*.30};
  }
  function reminders(settings,today){
    const c=sanitize(settings),items=[];
    if(!validDate(today))return items;
    if(c.measured&&c.litres!=null&&c.daily!=null){
      const elapsed=(Date.parse(today)-Date.parse(c.measured))/D;
      if(elapsed>=0){
        const days=Math.max(0,Math.floor(c.litres/c.daily-elapsed));
        items.push({alert:days<=14,text:days>0?'Heating oil · about '+days+' full days left at '+c.daily+' L/day.':'Heating oil · less than a day estimated. Check the tank.'});
      }
    }
    if(c.service){
      const days=(Date.parse(c.service)-Date.parse(today))/D;
      items.push({alert:days<=14,text:'Service '+(days<0?'overdue by '+(-days)+' days':days===0?'due today':'due on '+c.service)+'.'});
    }
    return items;
  }
  let cache=null,request=null;
  function locationKey(c){
    return JSON.stringify([globalThis.RavenSuite?.key?.('solar')||state.name,station(state.weatherLocation),
      c.kwp,c.bearing,c.tilt,c.kwp2,c.bearing2,c.tilt2,c.loss,c.hours]);
  }
  function today(){
    const zone=globalThis.RavenWeather?.timeZone?.()||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
    return new Date(dayStamp(zone)(Date.now())).toISOString().slice(0,10);
  }
  function result(c){
    const now=Date.now(),f=cache?.value;
    if(!f||cache.scope!==locationKey(c)||!ok(now-f.at,0,3*H)||now>=f.start)return null;
    return f;
  }
  function trend(){
    const demo=!imported&&(!state.household||hm.sample);
    if(!imported&&!demo&&(!hm.session||hm.error))return null;
    const change=loadChange(readings().samples,demo||imported?null:Date.now());
    if(!change)return null;
    const label=imported?'Imported data':demo?'Sample data':'Meter data';
    const direction=change.percent>0?'up '+change.percent+'%':change.percent<0?'down '+(-change.percent)+'%':'steady';
    return {alert:!imported&&!demo&&change.alert,text:label+' · Average demand '+direction+' over the latest hour vs the previous hour ('+
      Math.round(change.watts)+' vs '+Math.round(change.prior)+' W).'};
  }
  const kWh=n=>n>0&&n<.1?'<0.1 kWh':n.toFixed(1)+' kWh';
  function labels(f){
    const fmt=clock(f.zone,{hour:'2-digit',minute:'2-digit',...(f.hours!==24?{timeZoneName:'short'}:{})});
    const day=clock(f.zone,{day:'numeric',month:'short'})(f.start);
    const window=f.window?fmt(f.window.start)+'–'+fmt(f.window.end):'';
    const solar=f.total==null?'Forecast incomplete':kWh(f.total)+' estimated solar';
    return {day,window,solar,fmt};
  }
  function messages(c){
    const items=reminders(c,today()),load=trend(),f=result(c);
    if(load)items.push(load);
    const forecast=[];
    if(f){
      const {day,solar,window}=labels(f);
      forecast.push({text:day+' · '+solar+'.'+(window?' Strongest solar window '+window+' ('+f.zone+').':'')});
      if(f.rain>=.5)forecast.push({text:day+' · '+f.rain.toFixed(1)+' mm of precipitation forecast.'});
    }
    const prompts=configured(c)?'Refresh the forecast to see tomorrow’s solar and EV outlook.':'Add your array details to forecast solar production and plan charging.';
    if(!f)forecast.push({text:prompts});
    return [...items.filter(x=>x.alert),...forecast,...items.filter(x=>!x.alert)];
  }
  function summary(){return messages(sanitize(state.planner)).map(x=>x.text).join(' ')}
  function card(){
    const items=messages(sanitize(state.planner));
    return panel(heading('Home planner',action('suite:plan','Open planner','link'))+
      '<div class="planBrief">'+items.slice(0,2).map(x=>'<div class="'+(x.alert?'planFlag':'')+'">'+esc(x.text)+'</div>').join('')+'</div>'+(globalThis.RavenPowerLab?.tools()||''),'planCard');
  }
  function chart(f){
    if(!f)return '';
    const {day,solar,window,fmt}=labels(f);
    const highest=Math.max(.001,...f.rows.map(r=>r.energy||0));
    const slots=f.rows.map(r=>{
      const active=f.window&&r.at>=f.window.start&&r.at<f.window.end;
      const note=fmt(r.at)+'–'+fmt(r.until)+' · '+(r.energy==null?'missing':kWh(r.energy));
      return '<i title="'+esc(note)+'" class="'+(r.energy==null?'missing':active?'peak':'')+
        '" style="height:'+Math.max(3,Math.round((r.energy||0)/highest*100))+'%"></i>';
    }).join('');
    const wet=f.rain==null?'':' · '+f.rain.toFixed(1)+' mm precipitation';
    const sky=f.cloud==null?'':' · '+f.cloud+'% mean cloud';
    return '<div class="planForecast"><small>'+esc(day+' · '+f.zone)+'</small><strong>'+esc(solar)+'</strong>'+
      '<div class="planBars" role="img" aria-label="Hourly solar estimate from midnight to midnight. The strongest window is highlighted.">'+slots+'</div>'+
      '<div class="planScale"><span>00h</span><span>'+esc(fmt((f.start+f.end)/2))+'</span><span>24h</span></div>'+
      (window?'<p>EV charging · <b>'+esc(window)+'</b><br><small>'+esc(kWh(f.window.energy))+
        ' projected during the strongest window, before home use or charger limits.</small></p>':
        '<p>'+(f.total==null?'Missing hours prevent a daily total and charging recommendation.':'No meaningful solar window in this forecast.')+'</p>')+
      '<small>'+Number(f.covered.toFixed(2))+'/'+f.hours+' hours covered'+sky+wet+'<br>Open-Meteo · retrieved '+esc(fmt(f.at))+
      '. Estimates vary with shade, temperature and inverter limits. No charging scheduled.</small></div>';
  }
  function open(){
    const c=sanitize(state.planner),f=result(c),p=station(state.weatherLocation),day=today();
    const settings={loss:15,hours:2,...c};
    const field=(k,label,placeholder='')=>'<label>'+label+'<input type="number" name="'+k+'" min="'+limits[k][0]+
      '" max="'+limits[k][1]+'" step="'+(k==='hours'?'1':'any')+'" value="'+(settings[k]??'')+'" placeholder="'+placeholder+'"></label>';
    const calendar=(k,label,max)=>'<label>'+label+'<input type="date" name="'+k+'" min="2000-01-01" max="'+max+
      '" value="'+(c[k]||'')+'"></label>';
    const readingsInfo=trend();
    showModal('planDialog','Home planner','<div id="planResult">'+chart(f)+'</div>'+
      '<div class="planTrend">'+esc(readingsInfo?.text||'Demand comparison needs two hours of recent readings with at least 90% coverage in each hour.')+'</div>'+
      '<form id="planForm"><h3>Tomorrow’s solar and EV outlook</h3>'+
      (p?'<small>'+esc(state.weatherLocation.name)+'</small>':action('weather-location','Choose weather location','link'))+
      '<div class="planFields">'+field('kwp','Array (kWp)','Capacity')+field('tilt','Tilt (°)','0 = flat')+
        field('bearing','Facing (°)','180 = south')+field('loss','System losses (%)')+field('hours','EV window (hours)')+'</div>'+
      '<details '+(second(c)?'open':'')+'><summary>Add a second roof plane</summary>'+
      '<div class="planFields planSecond">'+field('kwp2','Array 2 (kWp)','Capacity')+field('tilt2','Tilt (°)','0 = flat')+
      field('bearing2','Facing (°)','180 = south')+'</div><small>Enter each array’s own capacity. Clear all three fields to remove the second roof.</small></details>'+
      '<small>Measure tilt from level. Facing from true north is 90° east, 180° south or 270° west. Adjust the suggested 15% loss to your system.</small>'+
      '<button type="button" class="secondary planFetch" '+(p?'':'disabled')+'>Save and fetch forecast</button>'+
      '<small>This button sends rounded coordinates, tilt and facing to <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> once per roof plane. Estimates expire after three hours or at midnight.</small>'+
      '<details '+(c.service||c.measured?'open':'')+'><summary>Heating oil and service</summary>'+
      '<div class="planFields">'+field('litres','Oil remaining (L)')+field('daily','Typical use (L/day)')+
      calendar('measured','Reading date',day)+calendar('service','Next service','2099-12-31')+'</div>'+
      '<small>Optional. Days left assume steady use since the last manual tank reading.</small>'+
      reminders(c,day).map(x=>'<p class="'+(x.alert?'planFlag':'')+'">'+esc(x.text)+'</p>').join('')+'</details>'+
      '<div role="status" id="planNote"></div><div class="buttons"><button type="submit" class="primary">Save settings</button>'+
      '<button type="button" class="link planClear">Clear settings</button></div></form>');
    const form=modal.querySelector('#planForm'),status=form.querySelector('#planNote'),fetchButton=form.querySelector('.planFetch');
    const pageScope=locationKey({});
    function save(needsSolar){
      if(pageScope!==locationKey({})||!form.reportValidity())return;
      const raw={};
      for(const field of form.elements)if(field.name&&field.value!=='')raw[field.name]=field.type==='number'?field.valueAsNumber:field.value;
      const next=sanitize(raw);
      if(Object.keys(raw).length!==Object.keys(next).length){status.textContent='Review the entered values.';return}
      if((needsSolar||second(next))&&!configured(next)){
        status.textContent='Enter capacity, tilt and facing for each plane, plus system losses and EV window.';
        const missing=form.elements[required(next).find(k=>next[k]==null)];
        const section=missing?.closest('details');
        if(section)section.open=true;
        missing?.focus();return;
      }
      if(locationKey(next)!==locationKey(c))cache=null;
      state.planner=next;
      const saved=persist();
      render();
      return {next,saved};
    }
    form.oninput=()=>{
      modal.querySelector('#planResult').hidden=true;
      status.textContent='Changes pending. Save settings to keep them.';
    };
    form.onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      const out=save(false);if(!out)return;
      closeModal();toast(out.saved?'Planner saved.':'Planner settings available in this tab only.');
    };
    form.querySelector('.planClear').onclick=()=>{
      if(pageScope!==locationKey({}))return;
      request?.abort();cache=null;delete state.planner;
      const saved=persist();closeModal();render();
      toast(saved?'Planner settings cleared.':'Only cleared in this tab. Browser storage unavailable.');
    };
    fetchButton.onclick=async()=>{
      if(!p||fetchButton.disabled)return;
      const out=save(true);if(!out)return;
      const scope=locationKey(out.next);
      request?.abort();
      const controller=request=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
      for(const field of form.elements)field.disabled=true;
      status.textContent='Requesting hourly solar forecast…';
      try{
        const planes=[out.next];
        if(second(out.next))planes.push({...out.next,tilt:out.next.tilt2,bearing:out.next.bearing2});
        const [main,other]=await Promise.all(planes.map(async plane=>{
          const res=await fetch(forecastURL(p,plane),{signal:controller.signal,credentials:'omit',
            cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
          if(!res.ok)throw Error('Forecast unavailable');
          return res.json();
        }));
        const next=estimate(main,out.next,Date.now(),other);
        if(!form.isConnected||request!==controller||scope!==locationKey(sanitize(state.planner)))return;
        cache={value:next,scope};globalThis.RavenPowerLab?.record(next);render();open();modal.scrollTop=0;
        if(!out.saved)toast('Planner settings available in this tab only.');
      }catch{
        controller.abort();
        status.textContent='Forecast unavailable. Check your connection and try again. '+(out.saved?'Settings saved.':'Settings available in this tab only.');
      }finally{
        clearTimeout(timeout);
        if(request===controller)request=null;
        for(const field of form.elements)field.disabled=false;
      }
    };
  }
  return {open,card,summary,sanitize,estimate,forecastURL,loadChange,reminders};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenPlanner;

