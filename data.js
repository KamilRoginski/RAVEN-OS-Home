'use strict';
const model=globalThis.ObservatoryModel;
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const fmt=(opts)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,...opts});
const timeFmt=fmt({hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dateFmt=fmt({weekday:'short',day:'numeric',month:'short'});
const stamp=v=>timeFmt.format(new Date(v));
const dated=v=>dateFmt.format(new Date(v))+' · '+stamp(v);
const finite=Number.isFinite;
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
const power=v=>finite(v)?(Math.abs(v)/1000).toFixed(2):'—';
// The standalone setup page never loads a personal configuration. Keep v2 intact
// so existing installations can still open their saved setup in home/index.html.
const residence=globalThis.RavenHome;
// The original home keeps its existing keys. Switching homes is per tab.
const homeId=(()=>{try{const id=sessionStorage.getItem('raven.activeHome');return !residence&&/^[a-f0-9]{16}$/.test(id)?id:''}catch{return ''}})();
const profileStore=residence?'raven:private:v1':'raven:home:v2'+(homeId?':'+homeId:'');
const photoStore=residence?'raven-private-v1-images':'raven-home-v2-images'+(homeId?'-'+homeId:'');
const defaults={
  name:'My home',location:'',household:false,started:false,bindings:{},
  locked:true,armed:true,gate:false,lights:true,charging:false,heat:true,target:21.5,
  mode:'home',view:'residence',positions:{},markers:true,spoken:false,log:[],read:0,
  routines:[],index:0
};
let state={...defaults};
if(residence)Object.assign(state,{name:residence.name,location:residence.location,household:true,started:true});
try{Object.assign(state,JSON.parse(localStorage.getItem(profileStore)||'{}'))}catch{}
// A configured default is only for the matching profile. Never infer a
// location from arbitrary text or override a saved station or an opt-out.
if(residence?.weatherCenter&&state.location===residence.location&&!Object.hasOwn(state,'weatherLocation'))
  state.weatherLocation={name:state.location,...residence.weatherCenter};
const persist=()=>{try{localStorage.setItem(profileStore,JSON.stringify(state));return true}catch{return false}};
const actions={
  locked:['Front door','Unlocked','Locked','lock','security'],
  lights:['Exterior lights','Off','On','light','security'],
  armed:['Perimeter','Disarmed','Armed','security','security'],
  gate:['Garage door','Closed','Open','garage','garage'],
  charging:['EV charging','Paused','Active','energy','garage'],
  heat:['Heating','Off','On','climate','climate']
};
const scenes={
  home:{title:'Home',icon:'overview',desc:'Close the garage, lock the door and set heating to 21.5°C. Perimeter monitoring and lights stay on.',set:{armed:true,gate:false,lights:true,locked:true,heat:true,target:21.5}},
  away:{title:'Away',icon:'security',desc:'Secure the door and garage, arm the perimeter, turn off exterior lights and set heating to 17°C.',set:{locked:true,armed:true,gate:false,lights:false,heat:true,target:17}},
  night:{title:'Night',icon:'moon',desc:'Secure all entries, arm the perimeter, turn on exterior lights and set heating to 19°C.',set:{locked:true,armed:true,gate:false,lights:true,heat:true,target:19}}
};
let imported=null;
const fresh=()=>Math.floor(Date.now()/300000)*300000;
function demo(){
  const data=model.demo(fresh());
  data.source='RAVEN OS · simulated readings';
  for(let i=0;i<data.samples.length;i++){
    const s=data.samples[i], [h,m]=stamp(s.at).split(':').map(Number), t=h+m/60;
    const wave=n=>Math.sin(t*n), peak=(h,b)=>Math.exp(-((t-h)**2)/b);
    const pv=Math.max(0,Math.sin((t-6.5)/12*Math.PI));
    const solar=Math.round(pv**1.45*(5200+wave(4)*300+wave(8)*210+wave(21)*80-950*peak(12.8,.22)));
    const garage=160+Math.round(100*wave(1.7)**2+300*peak(18.5,.34));
    const siteLoad=garage+Math.round(630+115*wave(2)+100*wave(3.5)+90*wave(8)+70*wave(16)+
      1200*peak(7.5,1.4)+1140*peak(12,.52)+1400*peak(18.8,2.1)+460*peak(21,.82)+380*wave(4.5)**10);
    const soc=44+41*clamp((t-8)/8,0,1)-Math.max(0,t-18)*2+Math.max(0,8-t)*3.625;
    // Approximate storage flow for a simulated 10 kWh battery.
    const storageW=t<8?-362.5:t<16?512.5:t<18?0:-200;
    s.values={solar,garage,siteLoad,gridNet:Math.round(siteLoad+storageW-solar),batterySOC:Math.round(soc),hotWater:+(49+3*wave(1.7)).toFixed(1),outdoor:+(6+3*Math.sin((t-8)*Math.PI/12)).toFixed(1),compressor:null};
  }
  return data;
}
let base=demo();
function readings(){
  if(imported)return imported;
  if(state.household)return hmReadings();
  if(Date.parse(model.latest(base).at)!==fresh())base=demo();
  const current=model.latest(base), v={...current.values};
  const ev=state.charging?3700:0,delta=ev+(state.lights?60:0)+(state.heat?120:0);
  v.garage+=ev;v.siteLoad+=delta;v.gridNet+=delta;
  return {...base,samples:[...base.samples.slice(0,-1),{...current,values:v}]};
}
const nowValues=()=>model.latest(readings()).values;
const gridLabel=v=>finite(v)?v<0?'Grid export':v>0?'Grid import':'Grid balance':'Grid';
const metric=(k,v)=>finite(v)?v+' '+model.metrics[k].unit:'—';
const rangeLabels={1:'Last hour',6:'Last 6 hours',24:'Last 24 hours'};
let range=24;
let chartId=0;
function chart(keys,compact=false,hours=range) {
  const data=readings(),end=Date.parse(model.latest(data).at),start=end-hours*3600000;
  const samples=data.samples.filter(s=>Date.parse(s.at)>=start);
  const pts=samples.flatMap(s=>keys.map(k=>s.values[k])).filter(finite);
  if(!pts.length)return '<p class="empty">No readings in this time range.</p>';
  const powerAxis=keys.every(k=>model.metrics[k].unit==='W');
  const rawMax=Math.max(...pts),rawMin=Math.min(0,...pts);
  const step=Math.max(1,Math.ceil((rawMax-rawMin)/3/(powerAxis?500:1))*(powerAxis?500:1));
  const min=Math.floor(rawMin/step)*step, max=Math.max(min+step*3,Math.ceil(rawMax/step)*step);
  const W=600,H=180,cid=++chartId;
  const x=s=>W*(Date.parse(s.at)-start)/(end-start),y=v=>H-6-(v-min)/(max-min)*(H-13);
  const colors=['#ffc25e','#42ddfa'];
  const paths=keys.map((k,j)=>{
    const col=colors[j], gradient='g'+cid+'_'+j;
    let group=[],parts=[],prev=null;
    for(const s of samples){
      const t=Date.parse(s.at);
      if(!finite(s.values[k])||prev!==null&&t-prev>600000){if(group.length)parts.push(group);group=[]}
      if(finite(s.values[k]))group.push([x(s),y(s.values[k])]);
      prev=t;
    }
    if(group.length)parts.push(group);
    return '<defs><linearGradient id="'+gradient+'" x1="0" x2="0" y1="0" y2="1"><stop stop-color="'+col+'" stop-opacity=".29"/><stop offset="1" stop-color="'+col+'" stop-opacity=".015"/></linearGradient></defs>'+parts.map(g=>{
      const line=g.map(p=>p.map(v=>v.toFixed(2)).join(',')).join(' ');
      if(g.length===1)return '<circle cx="'+g[0][0]+'" cy="'+g[0][1]+'" r="4" fill="'+col+'"/>';
      return `<polygon points="${g[0][0]},${H} ${line} ${g.at(-1)[0]},${H}" fill="url(#${gradient})"/><polyline points="${line}" stroke="${col}" fill="none" stroke-width="1.85" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>`;
    }).join('');
  }).join('');
  return `<div class="graph ${compact?'mini':''}" data-keys="${keys.join(',')}" data-start="${start}" data-end="${end}" tabindex="0" aria-label="History graph. Use left and right keys to inspect readings.">
    <div class="scale">${[3,2,1,0].map(n=>'<span>'+Number(((min+(max-min)*n/3)/(powerAxis?1000:1)).toFixed(1))+'</span>').join('')}</div>
    <div class="plot">
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">${[0,1,2,3].map(n=>'<path d="M0 '+(7+n*(H-13)/3)+'H600" stroke="#293340" stroke-dasharray="5 6" vector-effect="non-scaling-stroke"/>').join('')}${paths}</svg>
      <div class="cursor" hidden></div><output hidden></output>
      <div class="times">${[0,1,2,3,4].map(n=>'<span>'+stamp(start+n*(end-start)/4)+'</span>').join('')}</div>
    </div>
  </div>`;
}
function inspectGraph(g,pct,dir=0){
  const {start,end,keys}=g.dataset, t=+start+pct*(end-start);
  const rows=readings().samples.filter(s=>Date.parse(s.at)>=start);
  let i=dir?clamp(Number(g.dataset.idx??rows.length-1)+dir,0,rows.length-1):rows.reduce((i,s,j)=>Math.abs(Date.parse(s.at)-t)<Math.abs(Date.parse(rows[i].at)-t)?j:i,0);
  g.dataset.idx=i;
  const row=rows[i],tip=g.querySelector('output'),cursor=g.querySelector('.cursor');
  const pos=(Date.parse(row.at)-start)/(end-start)*100;
  cursor.hidden=tip.hidden=false;
  tip.style.left=cursor.style.left=pos+'%';tip.style.transform='translateX(-'+pos+'%)';
  tip.innerHTML='<b>'+stamp(row.at)+'</b>'+keys.split(',').map(k=>'<div>'+model.metrics[k].label+' · '+metric(k,row.values[k])+'</div>').join('');
}
function photoDb(op,key,value,storeName=photoStore){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(storeName,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('pictures');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result, tx=db.transaction('pictures',op==='get'?'readonly':'readwrite'), store=tx.objectStore('pictures');
      const r=op==='put'?store.put(value,key):store[op](key);
      tx.oncomplete=()=>{resolve(r.result);db.close()};
      tx.onabort=()=>{reject(tx.error);db.close()};
    };
  });
}

