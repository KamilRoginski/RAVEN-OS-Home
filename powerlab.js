'use strict';
// Household-only inputs. Forecasts are stored separately from observed watts.
// No identifiers, connections, credentials or hardware writes here.
globalThis.RavenPowerLab=(()=>{
  const H=3600000,D=24*H,finite=Number.isFinite;
  const within=(v,min=0,max=1e9)=>finite(v)&&v>=min&&v<=max;
  const isoDate=t=>new Date(t).toISOString().slice(0,10);
  const validDate=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&finite(Date.parse(d))&&isoDate(Date.parse(d))===d;
  const number=(x,n=1)=>Number(x.toFixed(n)).toLocaleString('en-GB',{maximumFractionDigits:n});
  const fields={
    energy:['Energy to add to battery (kWh)',.1,1000],
    charger:['Charger input (kW)',.01,1000],
    efficiency:['Charging efficiency (%)',1,100],
    base:['Other home demand (kW)',0,1000],
    cost:['Net installation cost',0,1e9],
    yield:['Annual generation (kWh)',.1,1e8],
    share:['Used on site (%)',0,100],
    upkeep:['Annual operating costs',0,1e8]
  };
  const sets={ev:['energy','charger','efficiency','base'],solar:['cost','yield','share','upkeep']};
  const units=['EUR','USD','CAD','AUD','GBP','CHF'];
  const hasRates=r=>units.includes(r?.currency)&&within(r.buy)&&within(r.sell);
  function config(input,section){
    const c={};
    for(const k of sets[section]){
      if(!within(input?.[k],fields[k][1],fields[k][2]))return null;
      c[k]=input[k];
    }
    if(section==='solar'){
      if(!units.includes(input.currency))return null;
      c.currency=input.currency;
    }
    return c;
  }
  function forecast(f){
    if(!within(f?.start,946684800000,4102444800000)||!within(f.at,f.start-3*D,f.start-1)||
       !Array.isArray(f.rows)||f.rows.length<22||f.rows.length>26||f.rows.some(x=>!within(x,0,1e6))||
       !/^[a-zA-Z0-9_+/-]{1,72}$/.test(f.zone)||typeof f.zone!=='string')return null;
    try{new Intl.DateTimeFormat('en-GB',{timeZone:f.zone})}catch{return null}
    return {start:f.start,at:f.at,zone:f.zone,rows:[...f.rows]};
  }
  function readEntry(entry){
    if(!validDate(entry?.day)||!['first','second','oil'].includes(entry.meter)||!within(entry.value))return null;
    return {meter:entry.meter,day:entry.day,value:entry.value,reset:entry.reset===true};
  }
  function clean(raw){
    const list=(k,n)=>Array.isArray(raw?.[k])?raw[k].slice(0,n):[];
    const logs=list('logs',240).map(readEntry).filter(Boolean).sort((a,b)=>b.day.localeCompare(a.day));
    const forecasts=list('forecasts',8).map(forecast).filter(Boolean).sort((a,b)=>b.start-a.start);
    return {ev:config(raw?.ev,'ev'),solar:config(raw?.solar,'solar'),logs,forecasts};
  }
  function fromPlanner(f){
    if(!Array.isArray(f?.rows)||!finite(f.total)||f.end!==f.start+f.rows.length*H||
       !f.rows.every((r,i)=>r.at===f.start+i*H&&r.until===r.at+H&&r.ms===H))return null;
    return forecast({at:f.at,start:f.start,zone:f.zone,rows:f.rows.map(r=>r.energy)});
  }
  // EV timing uses only this session's active array and weather location.
  // Historical predictions remain available for the dated review.
  let latest=null;
  const scope=()=>JSON.stringify([RavenSuite.key('solar'),state.weatherLocation,RavenPlanner.sanitize(state.planner)]);
  function record(f){
    const next=fromPlanner(f);
    globalThis.RavenVehicles?.forecast(next);
    latest=next?{scope:scope(),at:next.at}:null;
    if(!next)return;
    const c=clean(state.powerLab);
    c.forecasts=[next,...c.forecasts.filter(x=>x.start!==next.start)].slice(0,8);
    state.powerLab=c;
    if(!persist())toast('Forecast kept in this tab only.');
  }
  function investment(input,rates){
    const c=config(input,'solar');
    if(!c||!hasRates(rates)||rates.currency!==c.currency)return null;
    const avoided=c.yield*c.share/100*rates.buy,credit=c.yield*(1-c.share/100)*rates.sell;
    const annual=avoided+credit-c.upkeep;
    return {avoided,credit,annual,years:annual>0?c.cost/annual:null,roi:c.cost>0?annual/c.cost*100:null};
  }
  // Constant charging power, hourly forecast averages and a fractional final hour.
  // Maximise solar taken directly at the charger, ignoring storage and curtailment.
  function charge(input,plan,rates){
    const c=config(input,'ev'),f=forecast(plan);
    if(!c||!f)return null;
    const inputKWh=c.energy*100/c.efficiency,hours=inputKWh/c.charger;
    if(hours>f.rows.length)return null;
    let best=null;
    for(let i=0;i+hours<=f.rows.length;i++){
      let solar=0;
      for(let j=0;j<hours;j++){
        const available=Math.max(0,f.rows[i+j]-c.base);
        solar+=Math.min(c.charger,available)*Math.min(hours-j,1);
      }
      solar=Math.min(inputKWh,solar);
      if(!best||solar>best.solar+1e-8){
        const start=f.start+i*H,grid=inputKWh-solar;
        best={start,end:start+hours*H,solar,grid,inputKWh,
          cost:hasRates(rates)?grid*rates.buy+solar*rates.sell:null,
          savings:hasRates(rates)?solar*(rates.buy-rates.sell):null};
      }
    }
    return best;
  }
  function usage(logs,meter,asOf){
    if(!validDate(asOf))return null;
    const items=clean({logs}).logs.filter(r=>r.meter===meter&&r.day<=asOf);
    if(items.length<2||items[0].reset)return null;
    const [current,prior]=items,days=(Date.parse(current.day)-Date.parse(prior.day))/D;
    const delta=meter==='oil'?prior.value-current.value:current.value-prior.value;
    if(days<=0||delta<0)return null;
    const rate=delta/days;
    const result={days,delta,rate,from:prior.day,to:current.day};
    if(meter==='oil'&&rate>0){
      const supply=Math.floor(current.value/rate);
      result.daysLeft=Math.max(0,supply-(Date.parse(asOf)-Date.parse(current.day))/D);
      if(supply<36525)result.empty=isoDate(Date.parse(current.day)+supply*D);
    }
    return result;
  }

  // Split each input interval exactly at hourly edges and grid zero crossings.
  // A stale row, source transition or missing field contributes zero coverage.
  function bins(samples,start,count){
    if(!Array.isArray(samples)||!finite(start)||!Number.isInteger(count)||count<=0||count>240)return [];
    const out=Array.from({length:count},()=>({solar:0,siteLoad:0,buy:0,sell:0,ms:{solar:0,siteLoad:0,gridNet:0}}));
    const end=start+count*H;
    let last=-Infinity;
    for(let i=1;i<samples.length;i++){
      const a=samples[i-1],b=samples[i],left=Date.parse(a?.at),right=Date.parse(b?.at);
      if(!finite(left)||!finite(right))continue;
      if(left<last||right<left)return []; // reject unordered or overlapping histories
      last=right;
      const dt=right-left;
      if(a.stale||b.stale||a.gap||b.gap||a.source!==b.source||dt<=0||dt>600000||right<=start||left>=end)continue;
      for(let t=Math.max(left,start);t<Math.min(right,end);){
        const n=Math.floor((t-start)/H),slot=out[n],until=Math.min(right,start+(n+1)*H);
        for(const k of ['solar','siteLoad','gridNet']){
          const v=a.values?.[k],w=b.values?.[k],min=k==='gridNet'?-1e9:0;
          if(!within(v,min)||!within(w,min))continue;
          const p=v+(w-v)*(t-left)/dt,q=v+(w-v)*(until-left)/dt;
          const factor=(until-t)/(2*H*1000);
          slot.ms[k]+=until-t;
          if(k!=='gridNet')slot[k]+=(p+q)*factor;
          else if(p*q<0){
            slot.buy+=factor*Math.max(p,q)**2/Math.abs(p-q);
            slot.sell+=factor*Math.min(p,q)**2/Math.abs(p-q);
          }else if(p+q>=0)slot.buy+=factor*(p+q);
          else slot.sell-=factor*(p+q);
        }
        t=until;
      }
    }
    return out;
  }
  function compare(samples,plan){
    const f=forecast(plan);
    if(!f)return null;
    const groups=bins(samples,f.start,f.rows.length);
    let actual=0,expected=0,hours=0;
    groups.forEach((g,i)=>{
      if(g.ms.solar!==H)return;
      actual+=g.solar;expected+=f.rows[i];hours++;
    });
    return {hours,actual:hours?actual:null,expected:hours?expected:null,total:f.rows.reduce((a,b)=>a+b,0),
      change:expected>=.01?100*(actual-expected)/expected:null};
  }
  function review(samples,rates){
    const end=Date.parse(samples?.at(-1)?.at);
    if(!finite(end))return null;
    const all=bins(samples,end-192*H,192);
    if(!all.length)return null;
    const recent=all.at(-1),past=all.filter((slot,i)=>i<191&&i%24===23&&slot.ms.siteLoad===H)
      .map(row=>row.siteLoad).sort((a,b)=>a-b);
    let demand=null,cost=null,battery=null;
    if(recent.ms.siteLoad===H&&past.length>=3){
      const baseline=(past[Math.floor((past.length-1)/2)]+past[Math.floor(past.length/2)])/2;
      demand={now:recent.siteLoad,baseline,days:past.length,high:recent.siteLoad-baseline>=Math.max(.25,baseline*.5)};
    }
    const grid=all.slice(-168);
    if(hasRates(rates)&&grid.every(g=>g.ms.gridNet===H)){
      const week=grid.reduce((a,g)=>a+g.buy*rates.buy-g.sell*rates.sell,0);
      cost={week,month:week*30/7};
    }
    const soc=samples.filter(s=>!s.stale&&!s.gap&&Date.parse(s.at)>=end-D&&within(s.values?.batterySOC,0,100))
      .map(s=>s.values.batterySOC);
    if(soc.length)battery={low:Math.min(...soc),high:Math.max(...soc)};
    return {end,demand,cost,battery};
  }

  const titles={first:'Upstairs meter',second:'Downstairs meter',oil:'Heating oil'};
  const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:globalThis.RavenWeather?.timeZone?.()||undefined,
    year:'numeric',month:'2-digit',day:'2-digit'}).format(Date.now());
  const money=(x,rates)=>new Intl.NumberFormat('en-GB',{currency:rates.currency,style:'currency'}).format(x);
  const day=f=>new Intl.DateTimeFormat('en-GB',{timeZone:f.zone,day:'numeric',month:'short'}).format(f.start);
  const clock=(f,t)=>new Intl.DateTimeFormat('en-GB',{timeZone:f.zone,hour:'2-digit',minute:'2-digit',timeZoneName:'short'}).format(t);
  const rates=()=>hasRates(state.tariff)?state.tariff:null;
  function pvText(c){
    const r=rates(),v=investment(c.solar,r);
    if(!v)return 'Save flat rates and a solar scenario in the same currency to calculate payback.';
    return money(v.annual,r)+' per year after operating costs. '+(v.years==null?'No break-even at these rates.':
      number(v.years)+' years to recover the installation cost.')+(v.roi==null?'':' Simple annual return '+number(v.roi)+'%.');
  }
  function evText(c){
    if(!c.ev)return 'Enter charging needs in Solar & EV to match your vehicle to a forecast.';
    const now=Date.now();
    const f=latest&&latest.scope===scope()&&c.forecasts.find(o=>o.at===latest.at&&o.start>now&&o.at<=now&&now-o.at<3*H);
    if(!f)return 'Refresh the solar forecast in Home planner to compare charging windows. Forecasts expire after three hours or a settings change.';
    const r=rates(),v=charge(c.ev,f,r);
    if(!v)return 'Charging would take longer than the forecast day. Lower the energy target to compare times.';
    if(v.solar<.001)return 'No projected solar surplus for charging on '+day(f)+'.';
    return day(f)+' · '+clock(f,v.start)+' to '+clock(f,v.end)+'. Of '+number(v.inputKWh,2)+' kWh at the charger, about '+
      number(v.solar,2)+' from solar and '+number(v.grid,2)+' from the grid.'+(r?' Estimated cost '+money(v.cost,r)+
        ' including forgone export credit. '+money(Math.abs(v.savings),r)+(v.savings<0?' more':' less')+' than all-grid charging.':'');
  }
  function meterText(c,k){
    const v=usage(c.logs,k,today()),unit=k==='oil'?'L':'kWh';
    return titles[k]+' · '+(!v?'Add two comparable readings on different days.':
      number(v.delta,2)+' '+unit+' over '+v.days+' days ('+v.from+' to '+v.to+'), '+number(v.rate,2)+' '+unit+'/day.'+
      (v.empty?' Estimated empty by '+v.empty+'. Check the tank before relying on this projection.':''));
  }
  function answer(q){
    if(typeof q!=='string'||/^(?:switch|turn|set|start|stop|open|run|schedule|activate|cancel|unlock)\b/i.test(q.trim()))return null;
    const c=clean(state.powerLab);
    if(/\b(break[ -]?even|payback|solar roi|solar return)\b/i.test(q))return 'Solar scenario · '+pvText(c);
    if(/\b(oil usage|oil consumption|oil refill|refill|oil last)\b/i.test(q))return meterText(c,'oil');
    if(/\b(upstairs|downstairs)\b/i.test(q)&&/\b(meter|consumption|kwh|usage)\b/i.test(q))
      return meterText(c,/\bupstairs\b/i.test(q)?'first':'second');
    if(c.ev&&/\b(charging window|when .*charge|charging cost|ev plan)\b/i.test(q))return evText(c)+' No charger commands sent.';
    return null;
  }

  const tabs={review:'Meter review',ev:'Solar & EV',meters:'Meter log'};
  const button=(k,current)=>'<button type="button" class="secondary" data-pl="'+k+'"'+(k===current?' aria-pressed="true"':'')+'>'+esc(tabs[k])+'</button>';
  function tools(){
    return '<div class="plButtons">'+Object.keys(tabs).map(k=>button(k)).join('')+(globalThis.RavenCaretaker?.button()||'')+'</div>';
  }
  function open(k){
    if(!Object.hasOwn(tabs,k))return;
    showModal('plDialog','Energy planning','<div class="plButtons">'+Object.keys(tabs).map(key=>button(key,k)).join('')+
      '</div><div id="plBody"></div>');
    const target=modal.querySelector('#plBody');
    if(k==='ev')scenarios(target);
    if(k==='meters')meters(target);
    if(k==='review')showReview(target).catch(()=>{target.textContent='Meter history is unavailable. Reopen this panel to try again.'});
    modal.scrollTop=0;
    modal.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  }
  function save(c,k){
    state.powerLab=clean(c);
    const ok=persist();render();open(k);
    toast(ok?'Updated in this home.':'Available in this tab only.');
  }
  function scenarios(target){
    const c=clean(state.powerLab),r=rates();
    const form=(k,title,summary,note)=>{
      const currency=k==='solar'&&r?' ('+r.currency+')':'';
      const opts=k==='solar'?c.solar:c.ev;
      return '<section><h3>'+title+'</h3><p class="plMetric">'+esc(summary)+'</p><form data-section="'+k+'"><div class="plFields">'+
        sets[k].map(key=>{
          const [name,min,max]=fields[key],value=opts?.[key]??'';
          return '<label>'+name+(['upkeep','cost'].includes(key)?currency:'')+
            '<input required type="number" step="any" min="'+min+'" max="'+max+'" name="'+key+'" value="'+value+'"></label>';
        }).join('')+'</div><small>'+note+'</small><div class="buttons"><button class="primary" type="submit">Calculate &amp; save</button>'+
        (opts?'<button class="link" type="button" data-clear="'+k+'">Clear scenario</button>':'')+'</div></form></section>';
    };
    target.innerHTML='<div class="plButtons">'+action('suite:plan','Get solar forecast','link')+
      action('tariff',r?'Edit '+r.currency+' rates':'Set electricity rates','link')+'</div>'+
      form('ev','Charge with surplus solar',evText(c),'Maximizes solar at a fixed charging speed with a steady house load. Excludes home storage. This never starts a charger.')+
      (r?form('solar','Solar payback',pvText(c),'Use annual output after losses. Simple flat-rate model without financing, degradation or taxes.'):
        '<p>Set electricity rates to model solar payback.</p>');
    for(const el of target.querySelectorAll('form')){
      const k=el.dataset.section;
      if(k==='solar'&&c.solar&&c.solar.currency!==r.currency){
        el.elements.cost.value='';el.elements.upkeep.value='';
      }
      el.onsubmit=e=>{
        e.preventDefault();e.stopPropagation();
        const values=Object.fromEntries(sets[k].map(key=>[key,el.elements[key].valueAsNumber]));
        if(k==='solar')values.currency=r.currency;
        c[k]=config(values,k);
        if(c[k])save(c,'ev');
      };
      const clear=el.querySelector('[data-clear]');
      if(clear)clear.onclick=()=>{c[k]=null;save(c,'ev')};
    }
  }
  function meters(target){
    const c=clean(state.powerLab);
    target.innerHTML='<section><h3>Manual readings</h3><small>Enter cumulative electricity readings in kWh or remaining oil in litres. Use one reading per day for each meter. The newest 240 entries stay with this profile.</small>'+
      '<form><div class="plFields"><label>Meter<select name="meter">'+Object.keys(titles).map(k=>'<option value="'+k+'">'+titles[k]+'</option>').join('')+'</select></label>'+
      '<label>Reading date<input type="date" name="day" required min="2000-01-01" max="'+today()+'" value="'+today()+'"></label>'+
      '<label>Reading<input type="number" name="value" min="0" max="1000000000" step="any" required></label>'+
      '<label class="plCheck"><input type="checkbox" name="change">Replaced meter or refilled tank since last entry</label></div>'+
      '<button class="primary" type="submit">Add reading</button></form></section>'+
      '<section><h3>Latest intervals</h3>'+Object.keys(titles).map(k=>'<p class="plMetric">'+esc(meterText(c,k))+'</p>').join('')+'</section>'+
      c.logs.map((x,i)=>'<div class="plRow"><span>'+titles[x.meter]+' · '+x.day+'<small>'+number(x.value,3)+' '+(x.meter==='oil'?'L':'kWh')+
        (x.reset?' · New baseline':'')+'</small></span><button type="button" class="link" data-index="'+i+'">Remove</button></div>').join('');
    target.querySelector('form').onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      const f=e.currentTarget.elements;
      const entry=readEntry({meter:f.meter.value,day:f.day.value,value:f.value.valueAsNumber,reset:f.change.checked});
      if(!entry||entry.day>today())return;
      if(c.logs.some(x=>x.meter===entry.meter&&x.day===entry.day))return toast('Remove the duplicate reading before replacing it.');
      if(c.logs.length>=240&&entry.day<c.logs.at(-1).day)return toast('This reading falls outside the retained history.');
      c.logs.unshift(entry);c.logs.sort((a,b)=>b.day.localeCompare(a.day));
      save(c,'meters');
    };
    for(const el of target.querySelectorAll('[data-index]'))el.onclick=()=>{
      if(el.textContent==='Remove'){el.textContent='Confirm removal';return}
      c.logs.splice(+el.dataset.index,1);save(c,'meters');
    };
  }
  async function showReview(target){
    const c=clean(state.powerLab),r=rates(),file=!!imported,demo=!file&&(!state.household||hm.sample);
    target.innerHTML='<p role="status">Reading this home’s meter history…</p>';
    let samples=[],source=file?'Imported file':demo?'Simulated data':'Saved meter history';
    if(!file&&!demo&&globalThis.RavenContinuity) samples=await RavenContinuity.read(9);
    if(!samples?.length){samples=readings().samples;if(!file&&!demo)source='Current session'}
    if(!target.isConnected)return;
    const s=review(samples,r),d=s?.demand;
    const note=samples.length>1&&s?' · ending '+dated(s.end):' · waiting for readings';
    const bill=!r?'Set electricity rates to estimate a monthly bill.':!s?.cost?'Needs seven days of continuous grid coverage.':
      money(s.cost.month,r)+' over 30 days at last week’s pace ('+money(s.cost.week,r)+' for seven days). Fixed charges excluded.';
    const demand=!d?'Needs a full hour and the same hour on at least three earlier days.':
      (d.high?'Unusually high demand. ':'')+number(d.now,2)+' kWh for the last hour versus a median of '+number(d.baseline,2)+
      ' kWh over '+d.days+' previous 24-hour cycles.';
    const rows=file||demo?[]:c.forecasts.filter(f=>f.start<Date.now()&&f.start>Date.now()-8*D);
    const body=rows.map(f=>{
      const v=compare(samples,f),pct=v.change==null?'':(v.change>0?' · +':' · ')+number(v.change)+'%';
      return '<div class="plRow"><div><b>'+esc(day(f))+'</b><small>'+v.hours+'/'+f.rows.length+
        ' matched hours</small></div><div>'+(v.hours?number(v.actual,2)+' vs '+number(v.expected,2)+' kWh'+pct:
        'No complete hours')+'<small>'+number(v.total,2)+' kWh full-day forecast</small></div></div>';
    }).join('');
    target.innerHTML='<p>'+esc(source+note)+'</p><section><h3>Demand watch</h3><p class="plMetric">'+esc(demand)+'</p>'+
      '<small>A flag means demand rose by at least 50% and 0.25 kWh over the baseline.</small>'+
      (s?.battery?'<p>Observed battery range · '+number(s.battery.low)+'–'+number(s.battery.high)+'% within the latest 24 hours.</p>':'')+
      '</section><section><h3>Bill outlook</h3><p class="plMetric">'+esc(bill)+'</p>'+action('tariff',r?'Edit rates':'Set rates','link')+
      '</section><section><h3>Solar readings vs forecast</h3><small>Only full hours with matching readings count. Gaps over ten minutes are excluded. The latest eight complete forecasts stay with this home.</small>'+
      (file||demo?'<p>Use your own connected meters to check solar accuracy.</p>':body||'<p>Get a forecast today, then return after a full hour of measurements tomorrow.</p>')+
      '<div class="plButtons">'+action('suite:plan','Open planner','link')+(c.forecasts.length?'<button type="button" class="link" data-clear-pl>Clear forecasts</button>':'')+'</div></section>';
    const clear=target.querySelector('[data-clear-pl]');
    if(clear)clear.onclick=()=>{
      if(clear.textContent==='Clear forecasts'){clear.textContent='Confirm removal';return}
      c.forecasts=[];save(c,'review');
    };
  }
  if(typeof document!=='undefined')document.addEventListener('click',e=>{
    const b=e.target.closest('button[data-pl]');if(b)open(b.dataset.pl);
  });
  return {tools,record,open,clean,answer,investment,charge,usage,bins,compare,review,fromPlanner};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenPowerLab;
