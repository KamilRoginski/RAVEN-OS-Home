'use strict';
// Plans are per household, read-only and local. Vehicle telemetry is an
// explicit, one-time choice from the already connected numeric channels.
globalThis.RavenVehicles=(()=>{
  const H=3600000,range=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b;
  const key=()=>RavenSuite.key('vehicle-plans-v1');
  const n=x=>Number(x.toFixed(2)).toLocaleString('en-GB');
  const spec={
    charge:['Current charge (%)',0,100,35],target:['Target charge (%)',0,100,80],
    capacity:['Usable capacity (kWh)',1,1000,60],rate:['Energy (kWh / 100 km)',1,200,18],
    power:['Charging power (kW)',.01,1000,7],efficiency:['Charge efficiency (%)',1,100,90],
    base:['Other home demand (kW)',0,1000,.4],
    fuel:['Current fuel (%)',0,100,60],tank:['Tank capacity (L)',1,2000,55],
    litres:['Fuel (L / 100 km)',.1,200,8]
  };
  const keys={ev:['charge','target','capacity','rate','power','efficiency','base'],fuel:['fuel','tank','litres']};
  const label=(v,count)=>typeof v==='string'?v.trim().slice(0,count):'';
  const clock=t=>new Date(t).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const local=t=>new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,16);
  const example=(type='ev',now=Date.now())=>({type,title:'',parked:'',leave:local(now+12*H),
    ...Object.fromEntries(keys[type].map(k=>[k,spec[k][3]]))});
  function clean(x){
    if(!['ev','fuel'].includes(x?.type))return null;
    const c={type:x.type,title:label(x.title,40),parked:label(x.parked,80),leave:label(x.leave,16)};
    if(!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(c.leave)||!Number.isFinite(Date.parse(c.leave))||local(Date.parse(c.leave))!==c.leave)return null;
    for(const k of keys[c.type]){
      if(!range(x[k],spec[k][1],spec[k][2]))return null;
      c[k]=x[k];
    }
    return c;
  }
  function read(){
    try{
      const list=JSON.parse(localStorage.getItem(key()));
      return Array.isArray(list)?list.slice(0,10).map(clean).filter(Boolean):[];
    }catch{return []}
  }
  function save(list){try{localStorage.setItem(key(),JSON.stringify(list));return true}catch{return false}}
  let latest=null;
  function clear(){latest=null;try{localStorage.removeItem(key())}catch{}}
  const scope=()=>JSON.stringify([key(),state.weatherLocation,RavenPlanner.sanitize(state.planner)]);
  function forecast(f){latest=f?{scope:scope(),f}:null}
  const active=()=>latest?.scope===scope()?latest.f:null;
  const validForecast=(f,now)=>range(f?.at,now-3*H,now)&&range(f.start,f.at,f.at+48*H)&&
    Array.isArray(f.rows)&&f.rows.length>=22&&f.rows.length<=26&&f.rows.every(v=>range(v,0,1e6));
  // The overlap of a moving, constant-duration charge with hourly solar
  // bins is piecewise linear. Test both ends of each possible breakpoint.
  function bestWindow(c,f,now,leave,duration){
    if(!validForecast(f,now)||!duration)return null;
    const earliest=Math.max(now,f.start),last=Math.min(leave,f.start+f.rows.length*H)-duration;
    if(last<earliest)return null;
    const starts=new Set([earliest,last]);
    for(let i=0;i<=f.rows.length;i++){
      const t=f.start+i*H;
      for(const s of [t,t-duration])if(s>=earliest&&s<=last)starts.add(s);
    }
    let best=null;
    for(const start of starts){
      let solar=0;
      f.rows.forEach((v,i)=>{
        const t=f.start+i*H;
        const fraction=Math.max(0,Math.min(start+duration,t+H)-Math.max(start,t))/H;
        solar+=fraction*Math.max(0,Math.min(c.power,v-c.base));
      });
      if(!best||solar>best.solar+1e-8||Math.abs(solar-best.solar)<1e-8&&start>best.start)best={solar,start,end:start+duration};
    }
    return best?.solar>.0001?best:null;
  }
  const solarKm=(c,kwh)=>kwh*c.efficiency/c.rate;
  function plan(x,now=Date.now(),f=null){
    const c=clean(x);if(!c||!Number.isFinite(now))return null;
    const leave=Date.parse(c.leave),past=leave<=now;
    if(c.type==='fuel')return {km:c.tank*c.fuel/c.litres,leave,past};
    const km=c.capacity*c.charge/c.rate;
    const input=c.capacity*Math.max(0,c.target-c.charge)/c.efficiency,duration=input*H/c.power;
    const ready=now+duration,late=ready>leave,latestStart=leave-duration;
    const reachable=Math.min(100,c.charge+Math.max(0,leave-now)/H*c.power*c.efficiency/c.capacity);
    const solar=late?null:bestWindow(c,f,now,leave,duration);
    const start=solar?.start??Math.max(latestStart,now);
    return {km,leave,past,input,duration,late,ready,latestStart,reachable,start,end:start+duration,
      solar:solar?.solar??null,solarRange:solar?solarKm(c,solar.solar):null};
  }
  function describe(c,p){
    if(p.past)return 'Departure has passed. Choose a future time.';
    if(c.type==='fuel')return 'Departure '+clock(p.leave)+'.';
    if(!p.input)return 'The current charge meets your target.';
    if(p.late)return 'Starting now could reach '+n(p.reachable)+'% by departure. Target reached around '+clock(p.ready)+'.';
    return (p.solar?'Solar window':'Latest window')+' from '+clock(p.start)+' to '+clock(p.end)+'.';
  }
  function summary(){
    const list=read();
    if(!list.length)return 'Save a vehicle and departure to estimate range and plan a charge.';
    const now=Date.now(),next=list.filter(c=>Date.parse(c.leave)>now).sort((a,b)=>a.leave.localeCompare(b.leave))[0];
    if(!next)return 'Update your departure time to refresh the trip estimate.';
    const p=plan(next,now,active());
    return 'Next saved vehicle has an estimated '+n(p.km)+' km of range. '+describe(next,p)+' No controls sent.';
  }
  function channels(h,now=Date.now()){
    const age=now-Date.parse(h?.at);
    if(!h?.session||h.sample||h.error||!['homey','assistant'].includes(h.provider)||!range(age,-5000,90000))return [];
    const list=[];
    for(const d of h.devices||[]){
      if(!d?.available)continue;
      for(const c of d.capabilities||[]){
        if(c.lastUpdated&&!range(now-Date.parse(c.lastUpdated),-5000,900000))continue;
        if(!range(c.value,0,1e6))continue;
        const units=c.units;
        const field=units==='%'&&c.value<=100?'charge':['W','kW'].includes(units)?'power':null;
        if(!field)continue;
        const value=units==='W'?c.value/1000:c.value;
        if(field==='power'&&!range(value,.01,1000))continue;
        const title=label(d.name,80)+' / '+label(c.title,64)+' · '+n(value)+(field==='power'?' kW':'%');
        list.push({field,value,title});
      }
    }
    return list;
  }
  function result(c,energy){
    if(!c)return 'Complete all fields with valid numbers and a valid local departure time.';
    const p=plan(c,Date.now(),active());
    const ev=c.type==='ev';
    const bar=ev?c.charge:c.fuel;
    let html='<div class="veTop"><strong>'+n(p.km)+' km</strong><span>Estimated range</span></div>'+
      '<div class="veTrack" aria-hidden="true"><i style="width:'+bar+'%"></i>'+(ev?'<b style="left:'+c.target+'%"></b>':'')+'</div>'+
      '<small>'+n(bar)+(ev?'% charge · '+n(c.target)+'% target':'% fuel')+'</small><p>'+esc(describe(c,p))+'</p>';
    if(!ev)return html;
    if(!p.past&&p.input>0){
      html+='<small>'+n(p.input)+' kWh at the plug · '+Math.ceil(p.duration/60000)+' minutes at '+n(c.power)+' kW.</small>';
      if(p.solar)html+='<p class="veGreen">'+n(p.solar)+' kWh from forecast surplus · '+n(p.solarRange)+' km solar equivalent.</p>'+
        '<small>Best full slot within available forecast hours before departure. Assumes fixed demand and ignores battery storage.</small>';
      else if(!p.late)html+='<small>No full slot with surplus found. Fetch a fresh forecast in Home planner for the day before departure or the day of travel.</small>';
    }
    if(energy?.hours>0)html+='<p class="veGreen">'+n(solarKm(c,energy.kwh))+' km of solar potential</p><small>'+n(energy.kwh)+
      ' kWh generated over '+n(energy.hours)+' h of measured coverage in the last 24 h. Assumes all solar went to this vehicle. Actual charging unknown.</small>';
    else html+='<small>Connect a solar meter to see the driving equivalent of recorded generation.</small>';
    return html;
  }
  async function generation(){
    if(imported||hm.sample||!state.household)return null;
    let rows=[];
    try{rows=await globalThis.RavenContinuity?.read(2)}catch{}
    if(!rows?.length&&hm.session&&!hm.sample)rows=hm.samples;
    if(!rows?.length)return null;
    const bins=RavenPowerLab.bins(rows,Date.now()-24*H,24);
    return bins.reduce((s,b)=>({kwh:s.kwh+b.solar,hours:s.hours+b.ms.solar/H}),{hours:0,kwh:0});
  }
  function open(){
    const saved=read();
    let energy;
    RavenStudio.view('Vehicle intelligence','<section id="vePanel"></section>');
    modal.classList.add('plDialog');
    const panel=modal.querySelector('#vePanel');
    let draw;
    generation().then(x=>{if(panel.isConnected){energy=x;draw()}}).catch(()=>{});
    function edit(index,c){
      const ev=c.type==='ev',opts=ev?channels(hm):[],taken=index>=0;
      const numeric=keys[c.type].map(k=>'<label>'+spec[k][0]+'<input type="number" step="any" name="'+k+'" min="'+spec[k][1]+
        '" max="'+spec[k][2]+'" value="'+c[k]+'" required></label>').join('');
      const choose=saved.map((v,i)=>'<option value="'+i+'" '+(index===i?'selected':'')+'>'+esc(v.title)+'</option>').join('');
      panel.innerHTML='<label class="veSelect">Vehicle<select id="veSelect">'+choose+
        ['ev','fuel'].map(t=>'<option value="'+t+'" '+(!taken&&c.type===t?'selected':'')+'>Add '+(t==='ev'?'electric':'fuel')+' vehicle</option>').join('')+
        '</select></label><small>'+(taken?'Saved inputs on this device.':'Example values. Enter your own before saving.')+
        ' Times use this device’s clock. No charger commands or tracking.</small><div class="veResult" role="status"></div>'+
        '<form id="vePlan" autocomplete="off"><div class="plFields"><label>Vehicle name<input type="text" name="vehicle" maxlength="40" placeholder="My vehicle" required value="'+esc(c.title)+'"></label>'+
        '<label>Parked at (optional note)<input type="text" name="parked" maxlength="80" value="'+esc(c.parked)+'"></label>'+
        '<label class="plWide">Departure<input type="datetime-local" name="leave" required value="'+c.leave+'"></label>'+numeric+'</div>'+
        (opts.length?'<label class="veSelect">Copy a connected reading<select id="veMeter"><option value="">Select an EV charge level or charger power</option>'+
          opts.map((o,i)=>'<option value="'+i+'">'+esc(o.title)+'</option>').join('')+'</select></label>'+
          '<small>Only choose this car’s battery percentage or steady charging power. Readings are copied once.</small>':'')+
        '<div class="plButtons"><button class="primary" type="submit">Save vehicle</button>'+
        (taken?'<button type="button" class="secondary" id="veRemove">Remove vehicle</button>':'')+
        (ev?'<button type="button" class="link" id="veForecast">Home planner</button>':'')+'</div>'+
        '<p id="veStatus" role="status"></p></form><small>Fixed consumption estimate. Temperature, charging taper and terrain may affect results.</small>';
      const f=panel.querySelector('#vePlan'),els=f.elements,status=panel.querySelector('#veStatus');
      const values=()=>clean({type:c.type,title:els.vehicle.value,parked:els.parked.value,leave:els.leave.value,
        ...Object.fromEntries(keys[c.type].map(k=>[k,els[k].valueAsNumber]))});
      draw=()=>panel.querySelector('.veResult').innerHTML=result(values(),energy);
      draw();f.oninput=()=>{draw();status.textContent=''};
      panel.querySelector('#veSelect').onchange=e=>{
        const idx=e.target.value;
        if(keys[idx])edit(-1,example(idx));else edit(Number(idx),saved[idx]);
      };
      if(opts.length)panel.querySelector('#veMeter').onchange=e=>{
        const row=opts[e.target.value];if(!row)return;
        if(!channels(hm).some(r=>r.title===row.title&&r.field===row.field&&r.value===row.value)){
          status.textContent='Reading changed or expired. Reopen to refresh.';return;
        }
        els[row.field].value=row.value;draw();
        status.textContent='Copied '+(row.field==='charge'?'charge level':'power')+' for this scenario.';
      };
      if(ev)panel.querySelector('#veForecast').onclick=()=>RavenPlanner.open();
      f.onsubmit=e=>{
        e.preventDefault();e.stopPropagation();
        const next=values();
        if(!next?.title){status.textContent='Check your vehicle name and departure.';return}
        if(!taken&&saved.length>=10){status.textContent='Remove one of the ten saved vehicles first.';return}
        const list=saved.slice(),i=taken?index:list.length;
        list[i]=next;
        if(!save(list)){status.textContent='Storage unavailable. Vehicle not saved.';return}
        saved[i]=next;edit(i,next);
        panel.querySelector('#veStatus').textContent='Saved locally. No commands sent.';
      };
      if(taken)panel.querySelector('#veRemove').onclick=e=>{
        if(e.target.textContent!=='Confirm removal'){e.target.textContent='Confirm removal';return}
        if(!save(saved.filter((_,i)=>i!==index))){status.textContent='Could not remove vehicle.';return}
        saved.splice(index,1);edit(saved.length?0:-1,saved[0]||example());
      };
      modal.scrollTop=0;
    }
    edit(saved.length?0:-1,saved[0]||example());
  }
  return {open,clear,summary,plan,forecast,channels,clean,example,solarKm};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenVehicles;
