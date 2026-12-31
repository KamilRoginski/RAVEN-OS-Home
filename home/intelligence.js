'use strict';
// Local answers are derived from the active household. No model is given
// device identifiers, API keys, photos or the ability to actuate equipment.
globalThis.RavenIntelligence=(()=>{
  let memory=null,offerState=null,archive=[],archiveOwner=null,generation=0;
  const finite=Number.isFinite;
  const units=n=>Math.abs(n)>=1000?(n/1000).toFixed(2)+' kW':Math.round(n)+' W';
  function topic(q){
    const rules=[
      ['Companion',/\b(pet|pets|dog|cat|feeding time|walks?|kibble)\b/],
      ['Blackout',/\b(blackout|outage|power cut|grid (goes|went) down|backup power|essentials|how long .*battery)\b/],
      ['Vehicles',/\b(charging|vehicle|departure|car|ev|solar miles|drive|mileage|range|charge my)\b/],
      ['Maintenance',/\b(maintenance|service due|unusual|anomal\w*|predictive|failing|repair)\b/],
      ['Renovate',/\b(renovat\w*|proposal|pergola|patio|canopy|paving|more panels|add solar|extra panels)\b/],
      ['Utilities',/\b(x[ -]?ray|pipes?|plumbing|circuit|wiring|utilities)\b/],
      ['Lens',/\b(camera view|augmented reality|tabletop|pin a reading)\b/],
      ['Climate',/\b(patrol|night view|after dark|weather|temperature outside|rain|snow|fog|perimeter check)\b/],
      ['Guide',/\b(walk me through|agent|technician|house tour|guide me|inspect the house)\b/],
      ['Replay',/\b(time machine|replay|rewind|history|what happened at)\b/],
      ['Balance',/\b(importing|exporting|buying|selling|bought|sold|feeding in|grid|solar surplus|peak|at noon|cost spike|bill|spike)\b/]
    ];
    return rules.find(([,pattern])=>pattern.test(q))?.[0]||null;
  }
  function windowFor(q,base){
    const d=new Date(base);if(!finite(d.getTime()))return null;
    const match=q.match(/\b(?:at|around|by)\s+([0-9]{1,2})(?::([0-9]{2}))?\s*(am|pm)?\b/);
    const noon=/\b(noon|midday)\b/.test(q);
    let hour=noon?12:match?Number(match[1]):null;
    const minute=Number(match?.[2]||0);
    if(hour>23||minute>59||(match?.[3]&&(hour<1||hour>12)))return null;
    if(match?.[3])hour=hour%12+(match[3]==='pm'?12:0);
    if(/\byesterday\b/.test(q))d.setDate(d.getDate()-1);
    if(hour!==null){
      d.setHours(hour,minute,0,0);
      return [d.getTime()-15*60000,d.getTime()+15*60000];
    }
    if(/\b(today|yesterday)\b/.test(q)){
      d.setHours(0,0,0,0);const start=+d;d.setDate(d.getDate()+1);return [start,+d-1];
    }
    return [base-3600000,base];
  }
  function distinct(a,b){
    const map=new Map();
    for(const rows of [a,b])for(const x of rows||[]){
      const t=Date.parse(x?.at);if(finite(t))map.set(t,x);
    }
    return [...map.entries()].sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
  }
  function analyze(samples,q,base){
    const span=windowFor(q,base);
    if(!span)return {error:'Use a local time such as noon or 18:30.'};
    const rows=samples.filter(r=>{const t=Date.parse(r.at);return t>=span[0]&&t<=span[1]});
    const usable=rows.filter(r=>finite(r.values?.gridNet));
    if(!usable.length)return {span,rows,error:'No grid reading in that interval. Pick another time in Time Machine or assign a grid meter in Devices.'};
    const selling=/\b(sold|export|exporting|selling|feed in|feeding in)\b/.test(q);
    const score=r=>r.values.gridNet*(selling?-1:1);
    const row=usable.reduce((best,x)=>score(x)>score(best)?x:best);
    const v=row.values,peak=score(row);
    let blurb=peak>0?'Largest recorded '+(selling?'export':'import')+' was '+units(peak):'No '+(selling?'export':'import')+' in these readings';
    const facts=[];
    if(finite(v.siteLoad))facts.push('home load '+units(v.siteLoad));
    if(finite(v.solar))facts.push('solar '+units(v.solar));
    if(finite(v.batterySOC))facts.push('battery '+Math.round(v.batterySOC)+'%');
    const circuits=[['garage','garage'],['compressor','compressor'],['hotWater','hot water']]
      .map(([k,name])=>[v[k],name]).filter(([x])=>finite(x)&&x>0).sort((a,b)=>b[0]-a[0]);
    if(circuits.length)facts.push('largest tracked circuit '+circuits[0][1]+' at '+units(circuits[0][0]));
    let reason='';
    if(finite(v.siteLoad)&&finite(v.solar)){
      const d=v.siteLoad-v.solar;
      if(d>0&&v.gridNet>0)reason='Home demand exceeded generation by '+units(d)+'.';
      if(d<0&&v.gridNet<0)reason='Solar exceeded demand by '+units(-d)+'.';
    }
    return {row,rows,span,blurb,facts,reason,count:usable.length};
  }
  const shortcuts={
    Utilities:'Draw schematic electrical, heating or plumbing routes on your own house. Use verified plans before marking a route.',
    Lens:'Open Camera view and tap a visible detail to pin a reading. The camera starts only when you choose it.',
    Replay:'Choose a date in Time Machine and move the time slider. Meter history requires the archive. Weather and contact events are session-only.'
  };
  function reset(){
    memory=offerState=null;archive=[];archiveOwner=null;const id=++generation;
    if(state.household&&!imported&&!hm.sample&&hm.provider!=='apple'){
      const owner=hm;
      RavenContinuity.read(3).then(rows=>{
        if(id===generation&&owner===hm&&mode==='assistant'){archiveOwner=current();archive=rows}
      }).catch(()=>{});
    }
  }
  function current(){return {home:profileStore,owner:hm,file:imported,session:hm.session}}
  function valid(previous){
    const a=current();return previous&&Object.keys(a).every(k=>previous[k]===a[k]);
  }
  function balance(q){
    const sample=!imported&&(!state.household||hm.sample);
    let past=[];
    try{if(!sample&&!imported&&localStorage.getItem(RavenSuite.key('meter-archive-v1'))==='yes')past=archive}catch{}
    const rows=distinct(past,(imported||sample||hm.session&&!hm.error)?readings().samples:[]);
    const base=sample||imported?Date.parse(rows.at(-1)?.at):Date.now();
    const source=sample?'Simulation':imported?'Imported data':past.length?'Meter history':'Session readings';
    if(!rows.length)return 'No meter history available. Connect a hub, assign the grid meter and enable Meter archive in Energy.';
    const result=analyze(rows,q,base);
    if(result.error)return source+' · '+result.error;
    const hhmm=t=>new Date(t).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hour12:false});
    const {row,span,blurb,reason,facts}=result;
    const text=[source+' · '+new Date(span[0]).toLocaleDateString()+' · '+hhmm(span[0])+'–'+hhmm(span[1])+' device time.',
      blurb+' at '+hhmm(row.at)+'.',facts.length?'At that time, '+facts.join(', ')+'.':'',reason];
    if(result.rows.length>1){
      const summary=RavenInsights.summarize(result.rows,24.99);
      const cost=RavenInsights.estimate(summary,state.tariff);
      if(finite(summary.bought)){
        text.push('Recorded intervals cover '+Math.round(summary.coverage.gridNet/60000)+' minutes, with '+summary.bought.toFixed(2)+' kWh imported and '+summary.sold.toFixed(2)+' kWh exported.');
        if(finite(cost))text.push('Estimated net energy cost '+cost.toFixed(2)+' '+state.tariff.currency+', excluding fixed fees.');
      }
    }
    text.push('A simultaneous reading alone cannot identify the cause.');
    offerState.evidence=result;
    return text.filter(Boolean).join(' ');
  }
  function answer(text){
    offerState=null;
    const q=text.trim().toLowerCase().replace(/^hey raven[, ]+/,'');
    if(!q||q.length>500)return null;
    if(!valid(memory))memory=null;
    if(!valid(archiveOwner))archive=[];
    if(/^(turn|switch|activate|set|unlock|lock|arm|disarm|remove|delete|stop|start|shut|close)\b/.test(q))return null;
    let id=topic(q),request=q;
    if(!id&&memory&&/\b(it|that|more|again|show me|yesterday|what about|now|why|then|details|noon)\b/.test(q)){
      id=memory.id;
      if(id==='Balance'&&!/\b(now|today|yesterday|noon|at \d+)\b/.test(q))request=memory.q;
      if(id==='Balance'&&/\b(sold|export|exporting|selling)\b/.test(memory.q))request+=' export';
    }
    if(!id){memory=null;return null}
    memory={...current(),id,q:request};
    const key=id==='Balance'?'replay':id.toLowerCase();
    offerState={key};
    if(id==='Balance')return balance(request);
    if(id==='Climate'&&/\b(patrol|after dark|night view)\b/.test(q))offerState.scene=q.includes('patrol')?'patrol':'night';
    const mod=globalThis['Raven'+id];
    return shortcuts[id]||mod?.summary?.()||'Open Home studio to check your setup.';
  }
  function offer(chat){
    if(!offerState)return;
    const {key,scene,evidence}=offerState;
    const tool=RavenStudio.all().find(([id])=>id.toLowerCase()===key);if(!tool)return;
    const reply=chat.lastElementChild;
    if(evidence){
      const list=document.createElement('details'),head=document.createElement('summary');head.textContent='Meter evidence · '+evidence.count+' readings';
      list.append(head);
      const samples=evidence.rows.filter(r=>finite(r.values?.gridNet)).sort((a,b)=>Math.abs(b.values.gridNet)-Math.abs(a.values.gridNet)).slice(0,5);
      for(const row of samples){
        const line=document.createElement('small');line.textContent=stamp(row.at)+' · '+units(Math.abs(row.values.gridNet))+(row.values.gridNet<0?' exported':' imported');
        list.append(line);
      }
      reply.append(list);
    }
    const b=document.createElement('button');b.type='button';b.className='riOpen';
    const focus=evidence?Date.parse(evidence.row.at):null;
    b.textContent=(evidence?'Replay this reading':scene==='patrol'?'Start virtual patrol':scene==='night'?'Preview after dark':'Open '+tool[1])+' ›';
    b.onclick=()=>evidence?RavenReplay.open(false,focus):scene?RavenClimate.open(scene):RavenStudio.open(key);
    if(evidence&&globalThis.LanguageModel?.availability){
      const facts=reply.firstChild.textContent;
      const short=document.createElement('button');short.type='button';short.className='riOpen';
      short.textContent='Summarize on this device';
      short.onclick=async()=>{
        const request=new AbortController();
        const cancel=RavenStudio.lifetime(reply,()=>request.abort());
        short.disabled=true;short.textContent='Summarizing…';
        const result=await RavenCaretaker.summarize(globalThis.LanguageModel,facts,request.signal);
        cancel();
        if(!reply.isConnected)return;
        const note=document.createElement('p');note.textContent=result?'On-device summary · '+result:'No local language model available. Use the meter evidence above.';
        short.replaceWith(note);
      };
      reply.append(short);
    }
    reply.append(b);
  }
  function prompts(a){return ['Why was I buying power at noon?','Check my backup runtime','Walk me through the house','Weather and patrol',...a.slice(0,3)]}
  if(typeof module!=='undefined'&&module.exports)module.exports={analyze,topic,windowFor,distinct};
  if(typeof document!=='undefined')document.addEventListener('close',()=>{generation++;memory=offerState=archiveOwner=null;archive=[]},true);
  return {answer,reset,offer,prompts,open:()=>ask()};
})();
