'use strict';
// Dedicated playback surface. No substitution of historical values into the
// live dashboard, voice answers, hardware sessions, or exports.
globalThis.RavenReplay=(()=>{
  let sessions=new WeakMap(),playing,privateStage,privateRenderer;
  const finite=Number.isFinite;
  const fields=['solar','siteLoad','gridNet','garage','batterySOC','hotWater','outdoor','compressor'];
  const sensorKinds={
    door:['closed','open'],window:['closed','open'],contact:['closed','open'],
    motion:['quiet','motion'],occupancy:['no presence signal','presence signal'],
    water:['no water signal','water detected'],moisture:['no moisture signal','moisture detected']
  };
  function context(hub,wx,previous){
    const t=Date.parse(hub.at),seen=new Map(),changes=[];
    const weather=finite(wx?.at)&&Math.abs(wx.at-t)<3600000?{...wx}:null;
    const watch=Array.isArray(hub.watch)?hub.watch:null;
    let active=0,unknown=0;
    for(const s of watch||[]){
      if(!s||!Object.hasOwn(sensorKinds,s.kind))continue;
      const key=JSON.stringify([s.id,s.kind,s.channel]);
      const value=typeof s.value==='boolean'?s.value:null;
      if(value)active++;
      if(value===null)unknown++;
      seen.set(key,value);
      if(previous?.has(key)&&previous.get(key)!==value)
        changes.push(String(s.name||s.kind).slice(0,100)+' · '+(value===null?'unavailable':sensorKinds[s.kind][+value]));
    }
    return {seen,frame:{weather,sensors:watch?{total:seen.size,active,unknown,changes:changes.slice(0,5)}:null}};
  }
  function record(hub){
    if(!hub?.session||hub.error||hub.sample||!finite(Date.parse(hub.at))||hub.provider==='apple')return;
    // Sensor and weather context stays in memory for this connection only.
    let data=sessions.get(hub);
    if(!data){data={frames:new Map()};sessions.set(hub,data)}
    const t=Date.parse(hub.at);
    const {seen,frame}=context(hub,globalThis.RavenWeather?.observation?.(),
      t-data.last<=75000&&data.last<t?data.seen:null);
    data.last=t;data.seen=seen;
    data.frames.set(t,frame);
    if(data.frames.size>2880)data.frames.delete(data.frames.keys().next().value);
  }
  function timeline(saved,current,frames,limit=75000){
    const byTime=new Map();
    for(const list of [saved,current])for(const s of list||[]){
      const t=Date.parse(s.at);
      if(!finite(t))continue;
      const values={};
      for(const field of fields)if(finite(s.values?.[field]))values[field]=s.values[field];
      byTime.set(t,{time:t,values,frame:frames?.get(t),gap:!!s.gap||(!Object.keys(values).length&&!frames?.get(t)?.sensors)});
    }
    let prev;
    const rows=[];
    for(const item of [...byTime.values()].sort((a,b)=>a.time-b.time)){
      if(prev&&!prev.gap&&!item.gap&&item.time-prev.time>limit)rows.push({time:prev.time+1,values:{},gap:true});
      if(!item.gap||!prev?.gap)rows.push(item);
      prev=item;
    }
    return rows;
  }
  function conditions(wx){
    const c=wx?.code;
    const kind=[71,73,75,77,85,86].includes(c)?'snow':c===45||c===48?'fog':c>=51?'rain':c>=2?'cloud':'clear';
    return {kind,wind:wx?.windKmh,cloud:wx?.cloud,precipitation:wx?.precipitation,daylight:wx?.daylight};
  }
  function sceneSky(t,wx){
    const sky=conditions(wx);
    if(globalThis.RavenSun?.position&&state.weatherLocation&&finite(t)){
      const place=state.weatherLocation;
      if(finite(place.latitude)&&finite(place.longitude)){
        const site=globalThis.RavenProperty?.sunLocation?.(place)||place;
        const sun=RavenSun.position(site,t),[e,n,z]=sun.vector,a=(site.bearing||0)*Math.PI/180;
        sky.sunVector=[e*Math.cos(a)-n*Math.sin(a),e*Math.sin(a)+n*Math.cos(a),z];
        sky.daylight=sun.elevation>=-.833;
      }
    }
    return sky;
  }
  // Shared preview for the guide. Keep one extra WebGL context across visits.
  function stage(root){
    root.innerHTML='<div class="rtSurface"></div><svg class="rtWire" aria-hidden="true"></svg><span class="rtTag"></span>';
    const host=root.firstChild,layer=host.nextSibling,label=root.lastChild;
    let adapter,photo,last='',current=null;
    const caption=t=>{label.textContent=t};
    function project(key,ground=false){
      const api=adapter||host.ravenProjection;
      if(api?.project){
        const points=api.landmarks?.(),target=points?.[key];
        const point=target&&ground?[target[0],Math.min(target[1],points.house[1])-1.2,0]:target;
        if(point)return api.project(point);
      }
      if(!photo?.naturalWidth)return null;
      const ratio=Math.min(root.clientWidth/photo.naturalWidth,root.clientHeight/photo.naturalHeight);
      const w=photo.naturalWidth*ratio,h=photo.naturalHeight*ratio;
      const [x,y]=RavenFlow.points(state.view,state.household?state.positions?.[state.view]:null)[
        {solar:0,roof:0,grid:1,house:2,garage:3,battery:3,cabinet:4}[key]??2];
      return {x:(root.clientWidth-w)/2+w*x/100,y:(root.clientHeight-h)/2+h*(ground?Math.max(y,77):y)/100,visible:true};
    }
    function wires(){
      if(!root.isConnected)return;
      if(!adapter&&current){
        const names=['solar','grid','house','battery','cabinet'];
        const paths=RavenFlow.routes(current.values).map(([kind,i,j,w])=>{
          const a=project(names[i]),b=project(names[j]);
          if(!a?.visible||!b?.visible)return '';
          const x=a.x.toFixed(1),y=a.y.toFixed(1),u=b.x.toFixed(1),v=b.y.toFixed(1);
          const d='M'+x+' '+y+' C'+x+' '+v+' '+u+' '+y+' '+u+' '+v;
          return '<g class="wire '+kind+'" style="--cycle:'+(2/(1+Math.sqrt(Math.min(10000,w)/1300))).toFixed(2)+'s">'+
            ['contrast','glow','core','spark','head'].map(c=>'<path class="'+c+'" d="'+d+'"/>').join('')+'</g>';
        }).join('');
        if(paths!==last){last=paths;layer.innerHTML=paths}
      }
      requestAnimationFrame(wires);
    }
    const display=row=>{
      current=row;
      if(!adapter)return;
      // The private renderer accepts Sample for offline animation. The
      // visible source and timestamp always come from the selected series.
      adapter.power(row&&!row.gap?{...row.values,source:'Sample',enabled:true}:null);
      adapter.setAtmosphere(sceneSky(row?.time,row?.frame?.weather));
    };
    function picture(){
      photo=document.createElement('img');photo.alt='Property view';
      photo.src=images[state.view]||'assets/'+state.view+'.png';
      host.replaceChildren(photo);caption(images[state.view]?'My photo':'Sample property');
    }
    async function init(){
      // The Office can deep-link into a guide during the dashboard's first
      // render. Let the existing loader settle before choosing a fallback.
      if(globalThis.RavenProperty?.active&&!globalThis.startPropertyRenderer){
        caption('Preparing 3D view');
        for(let tries=0;tries<100&&!globalThis.startPropertyRenderer;tries++){
          if(!root.isConnected)return;
          await new Promise(resolve=>setTimeout(resolve,80));
        }
        if(!root.isConnected)return;
      }
      if(globalThis.RavenProperty?.active&&globalThis.startPropertyRenderer){
        caption('Preparing 3D view');
        privateStage??=document.createElement('div');
        privateStage.className='rtSurface';
        host.append(privateStage);
        try{
          privateRenderer??=globalThis.startPropertyRenderer(privateStage);
          const instance=await privateRenderer;
          if(!root.isConnected)return;
          adapter=instance;adapter.resize();adapter.visit('electric');display(current);
          caption('3D · Drag to orbit');
          return;
        }catch{adapter=null}
      }
        if(state.propertyMode!=='photo'&&state.design!==false&&globalThis.RavenCapture?.has()&&RavenCapture.mount(host))caption('3D draft · Schematic routes');
      else picture();
    }
    init();requestAnimationFrame(wires);
    return {project,display,visit:id=>adapter?.visit(id),get model(){return adapter||host.ravenProjection},
      get ready(){return !!(adapter||photo?.naturalWidth||host.ravenProjection)}};
  }
  function labelTime(t){return new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})}
  function chart(rows){
    const max=rows.reduce((m,r)=>Math.max(m,r.values.solar||0,r.values.siteLoad||0),1);
    const parts=['solar','siteLoad'].map((key,i)=>{
      let active=false,d='';
      rows.forEach((r,j)=>{
        const v=r.values[key];
        if(!finite(v)||r.gap){active=false;return}
        d+=(active?'L':'M')+(j*1000/Math.max(1,rows.length-1)).toFixed(2)+' '+(49-46*v/max).toFixed(1)+' ';
        active=true;
      });
      return '<path d="'+d+'" stroke="'+(i?'#62dffa':'#ffc663')+'" fill="none" stroke-width="2" vector-effect="non-scaling-stroke"/>';
    });
    const flags=rows.map((r,j)=>r.gap||r.frame?.sensors?.changes.length?
      '<line x1="'+j*1000/Math.max(1,rows.length-1)+'" x2="'+j*1000/Math.max(1,rows.length-1)+'" y1="0" y2="50" stroke="'+(r.gap?'#fa8a7a':'#5ff1af')+'" stroke-width="2" vector-effect="non-scaling-stroke"/>':'').join('');
    return '<svg preserveAspectRatio="none" viewBox="0 0 1000 50" role="img" aria-label="Solar in amber, consumption in blue, missing periods in red and sensor changes in green">'+parts.join('')+flags+'</svg>';
  }
  function stop(){
    if(!playing)return;
    clearTimeout(playing.timer);playing=null;
  }
  function clear(){
    sessions=new WeakMap();stop();
    if(typeof mode!=='undefined'&&mode==='rtPlayback')closeModal();
  }
  function mount(){
    if(!playing)return;
    if(!playing.root.isConnected)stop();
    else if(playing.owner!==hm||playing.file!==imported||playing.home!==profileStore)clear();
  }
  function day(t){
    const d=new Date(t);
    return d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();
  }
  function show(series,source,session){
    const {root}=session;
    let rows=[],i=0;
    const dates=new Map();
    for(const r of series){
      const key=day(r.time);
      if(!dates.has(key))dates.set(key,[]);
      dates.get(key).push(r);
    }
    root.innerHTML='<div class="rtHead"><span class="rtOrigin">'+esc(source)+'</span><select aria-label="Playback date"></select></div>'+
      '<div class="rtScene"></div><div class="rtStats"></div>'+
      '<div class="rtBar"><time></time><span class="rtEvent"></span></div>'+
      '<div class="rtGraph"></div><input class="rtSeek" type="range" min="0" step="1" aria-label="Historical reading">'+
      '<div class="rtActions"><button class="secondary" aria-label="Previous reading">‹</button><button class="primary">Play</button>'+
      '<button class="secondary" aria-label="Next reading">›</button><select aria-label="Playback speed">'+
      '<option value="1">1 / sec</option><option value="4" selected>4 / sec</option><option value="12">12 / sec</option></select>'+
      '<button class="link">Peak load</button></div><small class="rtNote"></small>';
    const $=s=>root.querySelector(s),date=$('select'),slider=$('.rtSeek'),speed=$('.rtActions select');
    const [prev,play,next,peak]=root.querySelectorAll('.rtActions button');
    const scene=stage($('.rtScene'));
    const clock=$('time'),event=$('.rtEvent');
    const redraw=()=>{
      const row=rows[i],v=row.values,frame=row.frame;
      slider.value=i;clock.textContent=labelTime(row.time);
      slider.setAttribute('aria-valuetext',clock.textContent+(row.gap?' · Gap':''));
      prev.disabled=!i;next.disabled=i===rows.length-1;
      const watts=v=>finite(v)?Math.abs(v)>=1000?(Math.abs(v)/1000).toFixed(2)+' kW':Math.round(Math.abs(v))+' W':'—';
      const stat=(l,v)=>'<div><small>'+l+'</small><b>'+esc(v)+'</b></div>';
      $('.rtStats').innerHTML=stat('Solar',watts(v.solar))+stat('Usage',watts(v.siteLoad))+
        stat(v.gridNet<0?'Export':v.gridNet>0?'Import':'Grid',watts(v.gridNet))+stat('Battery',finite(v.batterySOC)?v.batterySOC+'%':'—');
      const notes=[];
      if(row.gap)notes.push('Recording gap · no meter data');
      else{
        const wx=frame?.weather,s=frame?.sensors;
        if(wx)notes.push(wx.description+' '+wx.temperature);
        else if(finite(v.outdoor))notes.push('Outdoor '+v.outdoor+'°C');
        if(s)notes.push(s.changes.length?s.changes.join(' · '):s.active+' active / '+s.total+' sensors'+(s.unknown?' · '+s.unknown+' unavailable':''));
        if(!notes.length)notes.push('No weather or sensor record');
      }
      event.textContent=notes.join(' · ');event.classList.toggle('gold',row.gap);
      scene.display(row);
    };
    function pause(){clearTimeout(session.timer);session.timer=null;play.textContent='Play'}
    function tick(){
      if(playing!==session||!root.isConnected||document.hidden||hm!==session.owner)return pause();
      if(i===rows.length-1)return pause();
      i++;redraw();session.timer=setTimeout(tick,1000/Number(speed.value));
    }
    function move(index){pause();i=index;redraw()}
    play.onclick=()=>{
      if(session.timer)return pause();
      if(i===rows.length-1){i=0;redraw()}
      play.textContent='Pause';session.timer=setTimeout(tick,1000/Number(speed.value));
    };
    prev.onclick=()=>move(Math.max(0,i-1));
    next.onclick=()=>move(Math.min(rows.length-1,i+1));
    slider.oninput=()=>move(+slider.value);
    for(const [key,list] of [...dates].reverse()){
      if(list.some(r=>!r.gap))date.add(new Option(new Date(list[0].time).toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'}),String(key)));
    }
    function choose(){
      rows=dates.get(+date.value);
      let high=-1;
      rows.forEach((r,j)=>{if(finite(r.values.siteLoad)&&(high<0||r.values.siteLoad>rows[high].values.siteLoad))high=j});
      peak.disabled=high<0;peak.onclick=()=>{if(high>=0)move(high)};
      $('.rtGraph').innerHTML=chart(rows);
      slider.max=rows.length-1;slider.disabled=play.disabled=rows.length<2;
      $('.rtNote').textContent=rows.length+' positions · Local time · Steps per second. Red marks gaps. Green marks sensor changes. Weather and sensors last for this connection only. Lighting is simulated.';
      move(rows.length-1);
    }
    if(finite(session.focus)&&dates.get(day(session.focus))?.some(r=>!r.gap))date.value=String(day(session.focus));
    date.onchange=choose;choose();
    if(finite(session.focus)){
      const target=rows.findIndex(r=>r.time===session.focus&&!r.gap);
      if(target>=0)move(target);
      else $('.rtNote').textContent='That reading is no longer available. Showing the last reading on the selected day.';
    }
  }
  async function open(preview=false,focus=null){
    stop();
    showModal('rtPlayback','Time Machine','<div class="rtRoot">Opening history…</div>');
    const root=modal.querySelector('.rtRoot'),owner=hm,file=imported,home=profileStore;
    const task=playing={root,owner,file,home,focus};
    const sample=preview===true||(!file&&(!state.household||owner.sample));
    let archive=[],error=false;
    if(!sample&&!file){
      try{archive=await globalThis.RavenContinuity?.read(31)||[]}catch{error=true}
    }
    if(!root.isConnected||playing!==task||owner!==hm||file!==imported||home!==profileStore)return;
    const current=preview===true?model.demo().samples:file?file.samples:sample?readings().samples:owner.samples;
    const rows=timeline(archive,current,!file&&!sample?sessions.get(owner)?.frames:null,sample||file?600000:75000);
    if(!rows.some(r=>!r.gap)){
      root.innerHTML='<p>'+(error?'The meter archive could not be opened.':'No history for this meter set yet.')+
        ' Connect a hub, import readings or try a simulated day.</p><p>To keep supported meter readings between visits, enable Meter archive in Energy.</p>'+
        '<div class="buttons"><button class="primary" type="button">Try simulated replay</button>'+action('nav:energy','Open Energy','secondary')+'</div>';
      root.querySelector('button').onclick=()=>open(true);
      return;
    }
    show(rows,sample?'Simulated replay':file?'Imported file':archive.length?'Meter history':'This connection',task);
  }
  if(typeof document!=='undefined'){
    window.addEventListener('storage',e=>{if(!e.key||e.key===profileStore+':meter-archive-v1')clear()});
    document.addEventListener('close',e=>{if(e.target===modal)mount()},true);
  }
  const api={open,stage,mount,record,clear};
  if(typeof module!=='undefined'&&module.exports)module.exports={timeline,context,conditions,day,chart};
  return api;
})();
