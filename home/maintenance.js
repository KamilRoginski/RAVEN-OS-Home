'use strict';
// Compare the same hour of earlier 24 h cycles. No hardware commands, model
// training, uploads or duplicate telemetry storage. Data gaps remain visible.
globalThis.RavenMaintenance=(()=>{
  const H=3600000,DAY=24*H;
  const fields={
    compressor:['Compressor activity','%',20,0,5000,'Check for changes in heating demand, outdoor conditions and operating mode.'],
    hotWater:['Hot water temperature','°C',5,-100,200,'Compare the reading with the usual schedule and recent water use.'],
    garage:['Garage load','W',250,0,1e7,'Review vehicle charging and any connected tools during the marked hours.'],
    siteLoad:['Home demand','W',300,0,1e7,'Compare the marked hours with your appliance schedule and occupied rooms.']
  };
  const finite=Number.isFinite;
  const n=x=>Number(x.toFixed(1)).toLocaleString('en-GB');
  const fmt=t=>new Date(t).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const key=()=>RavenSuite.key('maintenance-hours-v1');
  const valid=(v,k)=>finite(v)&&v>=fields[k][3]&&v<=fields[k][4];
  const median=arr=>{
    const a=arr.slice().sort((x,y)=>x-y),mid=Math.floor(a.length/2);
    return a.length%2?a[mid]:(a[mid-1]+a[mid])/2;
  };
  // Trapezoidal means for continuous measurements. For the compressor use
  // the last observed running state only until the next eligible observation.
  function hourly(samples,end){
    if(!Array.isArray(samples)||!finite(end))return null;
    const count=8*24,from=end-count*H;
    const data=Object.fromEntries(Object.keys(fields).map(k=>[k,Array.from({length:count},()=>({ms:0,sum:0}))]));
    let a,start,source;
    for(const b of samples){
      const stop=Date.parse(b?.at);
      if(!finite(stop)||stop<=start)return null;
      if(b?.source!=null){
        if(source!==undefined&&source!==b.source)return null;
        source=b.source;
      }
      if(a&&!a.stale&&!a.gap&&!b.stale&&!b.gap&&stop-start<=600000&&stop>from&&start<end&&a.source===b.source){
        for(let left=Math.max(start,from);left<Math.min(stop,end);){
          const index=Math.floor((left-from)/H),right=Math.min(stop,from+(index+1)*H);
          for(const k of Object.keys(fields)){
            const v=a.values?.[k],w=b.values?.[k];
            if(!valid(v,k)||!valid(w,k))continue;
            const mean=k==='compressor'?(v>0?100:0):v+(w-v)*((left-start)+(right-start))/(2*(stop-start));
            const slot=data[k][index];
            slot.sum+=mean*(right-left);slot.ms+=right-left;
          }
          left=right;
        }
      }
      a=b;start=stop;
    }
    return data;
  }
  function compare(series,k,i){
    const enough=slot=>slot.ms>=.75*H?slot.sum/slot.ms:null;
    const value=enough(series[i]);
    const past=[];
    for(let d=1;d<=7;d++){
      const v=enough(series[i-d*24]);if(v!==null)past.push(v);
    }
    if(value===null||past.length<3)return {value,days:past.length,baseline:null,flag:0};
    const baseline=median(past),mad=median(past.map(v=>Math.abs(v-baseline)));
    const guard=Math.max(3*mad,fields[k][2],['siteLoad','garage'].includes(k)?baseline*.4:0);
    const change=value-baseline;
    return {value,baseline,guard,days:past.length,flag:Math.abs(change)>=guard?Math.sign(change):0};
  }
  function analyze(samples){
    const end=Date.parse(samples?.at?.(-1)?.at);
    const data=hourly(samples,end);if(!data)return null;
    const rows=[];
    for(const [k,series] of Object.entries(data)){
      const today=series.slice(-24),ms=today.reduce((n,x)=>n+x.ms,0);
      if(!ms)continue;
      const hours=today.map((slot,i)=>({...compare(series,k,i+168),at:end-(24-i)*H}));
      const latest=hours.at(-1),compared=hours.filter(x=>x.baseline!==null).length;
      const alert=latest.flag!==0&&hours.slice(-3,-1).some(x=>x.flag===latest.flag);
      rows.push({k,hours,latest,compared,alert,coverage:ms/H,average:today.reduce((n,x)=>n+x.sum,0)/ms});
    }
    return {end,rows,flags:rows.filter(r=>r.alert).length};
  }
  // A remaining-hours estimate needs at least 18 hours of one day's runtime
  // coverage. Never extrapolate a stale file, demo history or a stopped unit.
  function estimate(a,remaining,now=Date.now()){
    const r=a?.rows?.find(x=>x.k==='compressor');
    if(!r||r.coverage<18||!finite(remaining)||remaining<=0||remaining>1e6||
      !finite(now)||now-a.end>H||now<a.end-5000||r.average<=0)return null;
    const daily=r.average*24/100,days=Math.ceil(remaining/daily);
    return {daily,days};
  }
  function read(){try{const x=JSON.parse(localStorage.getItem(key()));return finite(x)&&x>0&&x<=1e6?x:null}catch{return null}}
  function clear(){try{localStorage.removeItem(key());return true}catch{return false}}
  function due(){
    if(!globalThis.RavenCaretaker)return [];
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:globalThis.RavenWeather?.timeZone?.()||undefined,
      year:'numeric',month:'2-digit',day:'2-digit'}).format(Date.now());
    return RavenCaretaker.agenda(RavenCaretaker.clean(state.caretaker),today).filter(d=>d.service&&d.days<=30);
  }
  function summary(){
    const jobs=due(),remaining=read();
    const base=jobs.length?jobs.length+' service reminders due or coming up within 30 days. ':'';
    const a=remaining&&hm.session&&!hm.sample&&!hm.error&&!imported?analyze(hm.samples):null;
    const e=estimate(a,remaining);
    if(e)return base+'Compressor service estimate from the last day of readings is about '+n(e.days)+' days at this pace.';
    return base+'Open Predictive maintenance for hourly trend checks. Three previous days of comparable readings are needed.';
  }
  const metric=(x,k)=>x===null?'No coverage':n(x)+(fields[k][1]==='%'?'':' ')+fields[k][1];
  function description(h,k){
    if(h.value===null)return 'Less than 45 minutes of coverage.';
    return metric(h.value,k)+(h.baseline===null?' · '+h.days+'/3 prior hours available':
      ' · usual '+metric(h.baseline,k)+' across '+h.days+' earlier days'+(h.flag>0?' · above range':h.flag<0?' · below range':' · within range'));
  }
  function card(row){
    const {k,hours,latest}=row;
    const name=fields[k][0],max=k==='compressor'?100:Math.max(1,...hours.map(h=>Math.abs(h.value||0)));
    const bars=hours.map(h=>{
      const kind=h.value===null?'gap':h.baseline===null?'new':h.flag?'out':'in';
      const size=h.value===null?5:Math.max(7,100*Math.abs(h.value)/max);
      return '<span class="maBar ma-'+kind+'" style="height:'+size+'%" title="'+esc(fmt(h.at)+' · '+description(h,k))+'"></span>';
    }).join('');
    return '<article class="maCard"><div class="maTop"><b>'+name+'</b><span class="'+(row.alert?'gold':'')+'">'+
      (row.alert?'Review change':latest.baseline===null?'Learning':'Tracking')+'</span></div>'+
      '<div class="maBars" aria-hidden="true">'+bars+'</div><div class="maTop"><small>24 h ago</small><small>'+n(row.coverage)+' h observed</small><small>Latest</small></div>'+
      '<label>Inspect an hour<input type="range" min="0" max="23" value="23" step="1" aria-label="'+name+' hour"></label>'+
      '<output>'+esc(fmt(latest.at)+' · '+description(latest,k))+'</output>'+
      (row.alert?'<p>'+fields[k][5]+'</p>':'')+'</article>';
  }
  async function open(){
    const scope=key(),owner=hm,file=imported,example=!file&&(!state.household||hm.sample);
    const jobs=due();
    RavenStudio.view('Predictive maintenance','<section id="maPanel"><p role="status">Reading hourly history…</p></section>');
    modal.classList.add('plDialog');
    const target=modal.querySelector('#maPanel');
    modal.scrollTop=0;
    let rows=[],source=file?'Imported data':example?'Simulated data':'Saved meter history';
    if(!file&&!example&&globalThis.RavenContinuity)try{rows=await RavenContinuity.read(8)}catch{}
    if(!target.isConnected||key()!==scope||owner!==hm||file!==imported){
      if(target.isConnected)target.textContent='Source changed. Reopen maintenance to review it.';
      return;
    }
    if(!rows?.length){
      rows=readings().samples;
      if(!file&&!example)source='Current session';
    }
    const a=analyze(rows),list=a?.rows||[];
    const alerts=a?.flags||0,comparable=list.some(r=>r.latest.baseline!==null);
    const remaining=read();
    const detail=alerts?'Review '+alerts+' repeated '+(alerts===1?'change':'changes'):'';
    target.innerHTML='<small>'+source+(list.length?' · through '+esc(fmt(a.end)):'')+'</small>'+
      '<h3>'+(detail||(comparable?'No repeated change in the latest comparable hours':'Building a baseline'))+'</h3>'+
      '<small>Estimates for review. Patterns can change with weather, occupancy or schedules. They do not diagnose equipment faults.</small>'+
      (list.length?'<div class="maLegend"><small>Grey · building history</small><small>Cyan · usual</small><small>Amber · changed</small></div>'+
        list.map(card).join(''):'<p>Connect supported home, garage, hot water or compressor meters. Enable Meter archive in Energy for comparisons across days.</p>')+
      '<details><summary>How the review works</summary><small>Each bar represents an hourly average. Compressor activity is the percentage of observed time with a positive frequency. A dash marks less than 45 minutes of coverage. Each comparison needs three matching hours from the last seven 24-hour cycles. The alert requires a change in the latest hour and at least one of the previous two hours in the same direction. Changes must reach three median absolute deviations and at least 20 percentage points of activity, 5 °C or 40% of normal power with a 250 W garage or 300 W home minimum.</small></details>'+
      '<section><h3>Compressor service estimate</h3><small>Use the remaining running hours in your own maintenance schedule. The estimate assumes the current pace continues.</small>'+
      '<form id="maEstimate"><div class="plFields"><label>Hours remaining<input type="number" step="any" min=".01" max="1000000" required name="hours" value="'+(remaining??'')+'"></label></div>'+
      '<div class="plButtons"><button class="primary" type="submit">Save hours</button><button type="button" class="link" id="maForget">Clear</button></div>'+
      '<p id="maProjection" role="status"></p><small id="maStatus" role="status"></small></form></section>'+
      '<section><h3>Service reminders</h3>'+(jobs.length?jobs.slice(0,5).map(j=>'<div class="plRow"><span>'+esc(j.item)+'<small>'+esc(j.basis)+'</small></span><b>'+esc(j.day)+'</b></div>').join(''):
        '<small>No saved service due within 30 days. Add a record with an interval or a runtime limit.</small>')+
      '<div class="plButtons"><button type="button" class="secondary" id="maRecords">Review home care</button><button type="button" class="link" id="maRefresh">Refresh</button></div></section>';
    target.querySelectorAll('.maCard').forEach((el,i)=>{
      const input=el.querySelector('input'),out=el.querySelector('output'),r=list[i];
      input.oninput=()=>{
        const h=r.hours[input.valueAsNumber];out.textContent=fmt(h.at)+' · '+description(h,r.k);
        input.setAttribute('aria-valuetext',out.textContent);
      };
      input.oninput();
    });
    const form=target.querySelector('#maEstimate'),hours=form.elements.hours,status=target.querySelector('#maStatus');
    function update(){
      const x=hours.valueAsNumber,v=!example&&!file?estimate(a,x):null;
      target.querySelector('#maProjection').textContent=v?'About '+n(v.daily)+' h per day · '+n(v.days)+' days to service.':
        !finite(x)||x<=0||x>1e6?'Enter remaining hours to project the next service.':
        'Needs 18 hours of recent, connected compressor coverage in the last day with some runtime.';
      status.textContent='';
    }
    form.oninput=update;update();
    form.onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      try{localStorage.setItem(scope,JSON.stringify(hours.valueAsNumber));status.textContent='Saved on this device. Update the hours after use or service.'}
      catch{status.textContent='Storage unavailable. Hours not saved.'}
    };
    target.querySelector('#maForget').onclick=()=>{if(clear()){hours.value='';update()}else status.textContent='Could not clear hours.'};
    target.querySelector('#maRecords').onclick=()=>RavenCaretaker.open('records');
    target.querySelector('#maRefresh').onclick=open;
  }
  return {open,clear,summary,analyze,estimate,hourly};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenMaintenance;
