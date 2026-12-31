'use strict';
// Stored scenarios are independent of live device settings. No control writes.
globalThis.RavenBlackout=(()=>{
  const key=()=>RavenSuite.key('outage-v1');
  const range=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b;
  const spec={
    size:['Usable capacity (kWh)',.1,10000,10],
    soc:['Starting charge (%)',0,100,80],
    reserve:['Reserve (%)',0,100,10],
    efficiency:['Discharge efficiency (%)',1,100,90],
    output:['Backup output limit (kW)',.01,1000,3],
    horizon:['Target duration (hours)',.1,168,12],
    load:['Whole home average (W)',1,1000000,1200]
  };
  const circuits=[
    ['cold','Refrigeration',85],['internet','Router and network',25],['lights','Lighting',40],
    ['heat','Heating controls and pumps',120],['other','Other essentials',0]
  ];
  const example=()=>({...Object.fromEntries(Object.entries(spec).map(([k,row])=>[k,row[3]])),
    ...Object.fromEntries(circuits.map(([k,,w])=>[k,w])),enabled:circuits.map(([k])=>k)});
  function clean(x){
    if(!Array.isArray(x?.enabled))return null;
    const c={enabled:circuits.map(([k])=>k).filter(k=>x.enabled.includes(k))};
    for(const [k,[,min,max]] of Object.entries(spec)){
      if(!range(x[k],min,max))return null;
      c[k]=x[k];
    }
    for(const [k] of circuits){
      if(!range(x[k],0,1000000))return null;
      c[k]=x[k];
    }
    return c;
  }
  function calculate(input){
    const c=clean(input);
    if(!c)return null;
    const kwh=c.size*Math.max(0,c.soc-c.reserve)/100*c.efficiency/100;
    const cap=c.output*1000;
    function run(watts){
      const overload=watts>cap,hours=overload||!watts?null:1000*kwh/watts;
      return {watts,overload,hours,meets:hours!=null&&hours+1e-10>=c.horizon};
    }
    return {kwh,budget:Math.floor(Math.min(cap,1000*kwh/c.horizon)),
      essentials:run(c.enabled.reduce((n,k)=>n+c[k],0)),whole:run(c.load)};
  }
  function snapshot(h,now=Date.now()){
    const s=h?.samples?.at(-1),delta=now-Date.parse(s?.at);
    if(!h?.session||h.sample||h.error||s?.stale||s?.gap||s?.at!==h.at||!(delta>=-5000&&delta<90000))return null;
    const v=s.values,copy={};
    if(range(v?.batterySOC,0,100))copy.soc=v.batterySOC;
    if(range(v?.siteLoad,1,1e6))copy.load=v.siteLoad;
    return Object.keys(copy).length?copy:null;
  }
  function read(){try{return clean(JSON.parse(localStorage.getItem(key())))}catch{return null}}
  function clear(){try{localStorage.removeItem(key());return true}catch{return false}}
  const n=x=>Number(x.toFixed(2)).toLocaleString('en-GB');
  function duration(row){
    if(row.overload)return 'Above output limit';
    if(row.hours===null)return 'No load selected';
    if(row.hours>0&&row.hours<1/60)return 'Under 1 min';
    const minutes=Math.floor(row.hours*60+1e-8);
    return Math.floor(minutes/60)+' h '+(minutes%60)+' min';
  }
  function summary(){
    const v=calculate(read());
    return v?'Saved battery-only estimate for essentials at '+n(v.essentials.watts)+' W. '+duration(v.essentials)+'.':'Save a blackout scenario to estimate runtime for your essentials.';
  }
  function result(c){
    const v=calculate(c);
    if(!v)return 'Complete all fields within the displayed limits.';
    function row(name,r){
      const pc=r.hours==null?0:Math.min(100,r.hours/c.horizon*100);
      return '<div class="boLine"><span>'+name+' &middot; '+n(r.watts)+' W</span><strong>'+duration(r)+'</strong></div>'+
        '<div class="boTrack" aria-hidden="true"><i class="'+(r.meets?'boEnough':'boLow')+'" style="width:'+pc+'%"></i></div>';
    }
    const e=v.essentials;
    const advice=!v.kwh?'No stored energy above the reserve.':!e.watts?'Select essential loads to compare.':
      e.overload?'Essential loads exceed the backup output limit.':e.meets?'Essentials meet your target in this scenario.':
      'Reduce the selected average load by about '+Math.ceil(e.watts-v.budget)+' W to meet the target.';
    return '<div class="boLine"><b>'+n(v.kwh)+' kWh available</b><span>'+n(c.horizon)+' h target</span></div>'+
      row('Essentials',e)+row('Whole home',v.whole)+'<p>'+advice+'</p><small>Target budget &middot; '+n(v.budget)+' W average</small>';
  }
  function open(){
    const saved=read(),c=saved||example(),live=snapshot(hm);
    const fields=Object.entries(spec).map(([k,[label,min,max]])=>'<label>'+label+
      '<input required type="number" step="any" name="'+k+'" min="'+min+'" max="'+max+'" value="'+c[k]+'"></label>').join('');
    const loads=circuits.map(([k,label])=>'<div class="boLoad"><label><input type="checkbox" name="use-'+k+'" '+
      (c.enabled.includes(k)?'checked':'')+'>'+label+'</label><input type="number" aria-label="'+label+' average watts" name="'+k+
      '" required min="0" max="1000000" step="any" value="'+c[k]+'"><span>W</span></div>').join('');
    RavenStudio.view('Blackout simulator','<div class="boPanel"><small id="boSource">'+
      (saved?'Saved scenario on this device.':'Illustrative starting values. Replace them with your own.')+
      ' Battery only. No solar or grid input.</small><div class="boResult" role="status">'+result(c)+'</div>'+
      '<form id="boPlan"><h3>Essential loads</h3><small>Use average draw over the outage, including standby loads.</small>'+loads+
      '<section><h3>Battery and whole home</h3>'+(live?'<button type="button" class="link" id="boGrab">Copy latest '+(live.soc!=null?'battery level':'')+
      (live.load!=null?(live.soc!=null?' and ':'')+'home power':'')+'</button>':'<small>Fresh connected readings can supply charge and home power.</small>')+
      '<div class="plFields">'+fields+'</div></section><small>Simulation only. Assumes backup equipment is available and the selected circuits are connected to it. Excludes startup surges, temperature changes and load variation.</small>'+
      '<div class="plButtons"><button type="submit" class="primary">Save scenario</button><button type="button" class="secondary" id="boReset">Reset to example</button></div>'+
      '<p id="boStatus" role="status"></p></form></div>');
    modal.classList.add('plDialog');
    const f=modal.querySelector('#boPlan'),els=f.elements,status=modal.querySelector('#boStatus');
    const values=()=>({...Object.fromEntries(Object.keys(c).filter(k=>k!=='enabled').map(k=>[k,els[k].valueAsNumber])),
      enabled:circuits.map(([k])=>k).filter(k=>els['use-'+k].checked)});
    const update=()=>{
      modal.querySelector('.boResult').innerHTML=result(values());
      modal.querySelector('#boSource').textContent='Edited scenario. Battery only. No solar or grid input.';
      status.textContent='';
    };
    f.oninput=update;
    if(live)modal.querySelector('#boGrab').onclick=()=>{
      const copy=snapshot(hm);
      if(!copy){status.textContent='Meter readings have expired. Refresh the connection first.';return}
      for(const [k,v] of Object.entries(copy))els[k].value=v;
      update();
      modal.querySelector('#boSource').textContent='Copied '+(copy.soc!=null?'charge ':'')+(copy.load!=null?'home power ':'')+'from the latest reading. Other values are scenario inputs. Battery only.';
    };
    f.onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      const next=clean(values());if(!next)return;
      try{localStorage.setItem(key(),JSON.stringify(next));status.textContent='Scenario saved for this home on this device.'}
      catch{status.textContent='Storage unavailable. This scenario was not saved.'}
    };
    modal.querySelector('#boReset').onclick=()=>{if(clear())open();else status.textContent='Could not remove the saved scenario.'};
    modal.scrollTop=0;
  }
  return {open,clear,summary,calculate,example,clean,snapshot};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenBlackout;
