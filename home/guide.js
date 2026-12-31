'use strict';
// The guides describe observations. They neither issue device commands nor
// imply a human or an agent is currently working on the household.
globalThis.RavenGuide=(()=>{
  let active;
  const finite=Number.isFinite;
  const roles={
    power:['Electrical guide','#78e7ff'],energy:['Solar guide','#ffc36e'],watch:['Sensor guide','#8cf4b4']
  };
  const names={water:'Water',moisture:'Moisture',motion:'Motion',contact:'Contact',occupancy:'Presence',door:'Door',window:'Window'};
  const watts=n=>Math.abs(n)<1000?Math.round(Math.abs(n))+' W':(Math.abs(n)/1000).toFixed(2)+' kW';
  function findings(row={},prev={},sensors,limit=75000){
    const v=row.values||{},old=prev.values||{},list=[];
    const gap=Date.parse(row.at)-Date.parse(prev.at);
    const add=(role,point,title,body,action='energy')=>list.push({role,point,title,body,action});
    if(Array.isArray(sensors)){
      const positive=sensors.filter(s=>s?.value===true&&Object.hasOwn(names,s.kind));
      if(positive.length){
        const flags=positive.map(s=>names[s.kind]+' · '+String(s.name||'Unnamed sensor').slice(0,90));
        add('watch','house',positive.length+' active sensor signals',
          flags.slice(0,3).join(', ')+'. The marker shows your home. Sensor positions are unmapped. Verify conditions directly.','watch');
      }
    }
    const {gridNet:grid,solar,siteLoad:load,garage,batterySOC:soc}=v;
    if(finite(garage)&&finite(load)&&garage>load)
      add('power','garage','Garage exceeds the total','The garage reads '+watts(garage)+' against '+watts(load)+' for the property. Check meter assignments and update times.','devices');
    if(finite(grid)){
      const prevGrid=old.gridNet,compare=finite(prevGrid)&&gap>0&&gap<=limit;
      const title=grid>0?'Buying '+watts(grid):grid<0?'Sending '+watts(grid)+' out':'No grid exchange';
      let detail='Positive readings mean import. Negative readings mean export.';
      if(compare&&grid!==prevGrid){
        const movement=grid-prevGrid;
        detail='Grid demand '+(movement>0?'rose':'fell')+' by '+watts(movement)+' in '+Math.round(gap/1000)+' s.';
        if(finite(solar)&&finite(old.solar)&&solar!==old.solar)
          detail+=' Solar output '+(solar>old.solar?'rose':'fell')+' by '+watts(solar-old.solar)+' over that interval.';
        if(finite(load)&&finite(old.siteLoad)&&load!==old.siteLoad)
          detail+=' Usage '+(load>old.siteLoad?'rose':'fell')+' by '+watts(load-old.siteLoad)+'.';
      }
      add('power','grid',title,detail);
    }
    if(finite(solar)){
      const detail=finite(load)&&load>0?
        'Generation equals '+Math.round(100*solar/load)+'% of demand at this instant. Storage and grid flows may change which source powers your home.':
        'This is measured power at the selected instant. You need multiple readings to calculate energy.';
      add('energy','solar',solar>0?'Generating '+watts(solar):'No solar output reported',detail);
    }
    if(finite(load))add('power','cabinet','Whole home · '+watts(load),
      'This meter covers the property. '+(finite(garage)&&garage<=load&&load>0?'The garage accounts for '+Math.round(100*garage/load)+'% if included in this total.':'One reading cannot identify individual appliances.'));
    if(finite(garage)&&(!finite(load)||garage<=load))
      add('power','garage','Garage · '+watts(garage),'A garage reading can include lights and tools. Only a separate charger reading can show vehicle demand.');
    if(finite(soc))add('energy','battery','Battery · '+soc+'%','The meter reports state of charge. Direction and remaining run time need a power measurement and usable capacity.');
    if(!list.length)add('power','cabinet','Start at the meter','Open Devices to connect a hub, then assign grid, solar and consumption readings. This visit shows how to set up the house.','devices');
    if(!finite(solar)||!finite(grid)||!finite(load)){
      const missing=['solar','gridNet','siteLoad'].filter(k=>!finite(v[k])).map(k=>({solar:'solar',gridNet:'grid',siteLoad:'home usage'})[k]);
      add('energy',!finite(solar)?'solar':'grid','Missing readings','No current value for '+missing.join(', ')+'. Check only the meters you have. Missing readings do not mean zero.','devices');
    }
    return list;
  }
  function report(){
    const sample=!imported&&(!state.household||hm.sample);
    const live=RavenFlow.status()==='Live';
    const rows=imported||sample||live?readings().samples:[];
    const row=rows.at(-1),prev=rows.at(-2);
    const list=findings(row,prev,live?hm.watch:null,imported||sample?600000:75000);
    return {row,list,sample,live,source:imported?'File':sample?'Simulation':live?'Hub reading':'Setup tour'};
  }
  function summary(){
    const {source,list,row}=report(),item=list[0];
    const at=row?.at?' · '+dated(row.at):'';
    return source+at+' · '+item.title+'. '+(item.role==='watch'?'Check Home monitor to see the sensor list.':item.body);
  }

  // Draw a jointed field technician, a route on the ground plane and a
  // sight line to the reading. The projection is updated as the camera moves.
  function actor(scene,view){
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    canvas.className='rgFigure';canvas.setAttribute('aria-hidden','true');scene.append(canvas);
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let from,to,begin,role,last='',raf;
    const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
    function paint(t){
      if(!canvas.isConnected)return;
      raf=requestAnimationFrame(paint);
      if(!view.ready||!to||document.hidden)return;
      const w=scene.clientWidth,h=scene.clientHeight,scale=Math.min(devicePixelRatio,2);
      const project=(name,ground)=>view.project(name,ground);
      const target=project(to,false),dest=project(to,true);
      if(!target||!dest)return;
      const start=project(from,true)||{x:22,y:h-30};
      const usable=p=>p.visible!==false&&finite(p.x)&&finite(p.y);
      if(!usable(target)||!usable(dest)){ctx.clearRect(0,0,w,h);last='';return}
      if(!begin)begin=t;
      const p=reduced.matches?1:Math.min(1,(t-begin)/1600);
      const key=[w,h,scale,start.x,start.y,target.x,target.y,dest.x,dest.y,p,role].join('|');
      if(last===key)return;
      last=key;
      if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){
        canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
      }
      ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,w,h);
      const color=roles[role][1],dark='#0b1c29',light='#e1ecf3';
      const x0=from&&usable(start)?clamp(start.x,20,w-20):19,y0=from&&usable(start)?clamp(start.y,70,h-18):h-22;
      const x1=clamp(dest.x,26,w-26),y1=clamp(dest.y,72,h-19);
      const x=x0+(x1-x0)*p,y=y0+(y1-y0)*p;
      const dir=x1<x0?-1:1;
      function line(c,width,...points){
        ctx.beginPath();ctx.strokeStyle=c;ctx.lineWidth=width;ctx.lineCap='round';ctx.lineJoin='round';
        for(const [x,y] of points)ctx.lineTo(x,y);
        ctx.stroke();
      }
      function dot(x,y,r,c){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=c;ctx.fill()}
      ctx.save();
      ctx.setLineDash([3,5]);line(color,1.8,[x0,y0],[x1,y1]);ctx.restore();
      const onScreen=target.x>=0&&target.x<w&&target.y>=0&&target.y<h;
      const mark=[clamp(target.x,10,w-10),clamp(target.y,10,h-10)];
      line('#061524bb',3,[x1,y1],mark);line(color,1.25,[x1,y1],mark);
      dot(...mark,10,dark);dot(...mark,8,color);dot(...mark,5,dark);
      if(onScreen)dot(...mark,2.4,color);
      const phase=p<1?Math.sin(p*Math.PI*8):0;
      ctx.save();ctx.translate(x,y);
      ctx.scale(dir*clamp(h/300,.82,1.1),clamp(h/300,.82,1.1));
      ctx.fillStyle='#061320ab';ctx.beginPath();ctx.ellipse(0,1,16,5,0,0,Math.PI*2);ctx.fill();
      ctx.translate(0,-Math.abs(phase)*1.6);
      for(const side of [-1,1]){
        const swing=side*phase;
        const leg=[[side*3,-21],[side*3+5*swing+2,-12],[side*4+10*swing,-3-Math.max(swing,0)*5]];
        line(dark,8,...leg);line('#637d91',4,...leg);
        const [u,v]=leg[2];line(dark,6,[u,v],[u+4,v]);
      }
      line(dark,18,[0,-24],[0,-36]);line('#243e52',14,[0,-24],[0,-36]);
      line(color,3,[-6,-27],[6,-27]);line(color,2,[0,-37],[0,-29]);
      for(const side of [-1,1]){
        const arm=[[side*7,-36],[side*9-5*side*phase,-29],[side*9-10*side*phase,-24]];
        if(side===1&&p===1){arm[1]=[13,-32];arm[2]=[19,-37]}
        line(dark,7,...arm);line('#607c93',4,...arm);dot(...arm[2],3,color);
      }
      dot(0,-48,11,dark);dot(0,-48,9,light);
      line(dark,8,[-4,-47],[7,-47]);line(color,3,[-2,-47],[7,-47]);
      line(color,2.5,[-10,-53],[9,-53]);ctx.restore();
    }
    raf=requestAnimationFrame(paint);
    return {travel(item){from=to;to=item.point;role=item.role;begin=0;last=''},stop(){cancelAnimationFrame(raf)}};
  }
  function stop(){
    if(active){clearInterval(active.timer);active.figure.stop();active=null}
  }
  function clear(){
    stop();if(typeof mode!=='undefined'&&mode==='rtGuide')closeModal();
  }
  function mount(){
    if(!active)return;
    if(!active.root.isConnected)return stop();
    if(active.owner!==hm||active.file!==imported||active.home!==profileStore)clear();
  }
  function open(){
    stop();
    const office=document.querySelector('#side nav a[aria-label="Agent office"]');
    showModal('rtGuide','Living Agents','<div class="rtGuideBody"><div class="rtHead"><strong class="rtOrigin"></strong><button class="link rgRefresh">Refresh visit</button></div>'+
      '<div class="rtScene"></div><div class="rgStops" aria-label="Tour stops"></div>'+
      '<section class="rgCard" aria-live="polite"></section><div class="rtActions">'+
      '<button class="secondary rgPrev" aria-label="Previous stop">‹</button><button class="primary rgNext">Next stop</button>'+
      '<button class="secondary rgAuto" aria-pressed="false">Auto tour</button><button class="link rgReplay">Replay</button></div>'+
      '<small class="rtNote">Illustrated guides · Locations are approximate. Readings are held for this visit.'+
      (office?' <a class="rgOffice">Return to Agent Office</a>':'')+'</small></div>');
    const root=modal.querySelector('.rtGuideBody'),$=s=>root.querySelector(s);
    if(office)$('.rgOffice').href=office.href;
    const view=RavenReplay.stage($('.rtScene')),figure=actor($('.rtScene'),view);
    let {row,list,sample,live,source}=report(),index=0;
    const visit=active={root,figure,owner:hm,file:imported,home:profileStore};
    $('.rtOrigin').textContent=source+(row?' · '+dated(row.at):'');
    view.display(row?{values:row.values,time:Date.parse(row.at),frame:{weather:live?RavenWeather.observation():null}}:null);
    const dots=$('.rgStops');
    const names={solar:'Solar',grid:'Grid',house:'Home',cabinet:'Meter',garage:'Garage',battery:'Battery'};
    for(const [i,item] of list.entries()){
      const btn=document.createElement('button');btn.textContent=(i+1)+' · '+names[item.point];
      btn.onclick=()=>{auto(false);go(i)};dots.append(btn);
    }
    function go(i){
      index=i;
      const item=list[index],[name,color]=roles[item.role];
      root.style.setProperty('--guide',color);
      for(const [j,btn] of [...dots.children].entries())btn.setAttribute('aria-pressed',String(j===index));
      const link=item.action==='watch'?'<button type="button" class="link" data-monitor="open">Home monitor</button>':
        item.action==='devices'?action('nav:devices','Open Devices','link'):action('nav:energy','Inspect Energy','link');
      $('.rgCard').innerHTML='<div><small>'+name+' · '+(index+1)+' of '+list.length+'</small>'+link+'</div>'+
        '<h3>'+esc(item.title)+'</h3><p>'+esc(item.body)+'</p>';
      figure.travel(item);$('.rgPrev').disabled=i===0;
      $('.rgNext').textContent=i===list.length-1?'Restart':'Next stop';
    }
    function auto(on){
      clearInterval(visit.timer);visit.timer=null;
      $('.rgAuto').setAttribute('aria-pressed',String(on));$('.rgAuto').textContent=on?'Pause tour':'Auto tour';
      if(on)visit.timer=setInterval(()=>{
        if(!root.isConnected)return stop();
        if(document.hidden||index>=list.length-1)return auto(false);
        go(index+1);
      },7500);
    }
    $('.rgRefresh').onclick=open;
    $('.rgPrev').onclick=()=>{auto(false);go(Math.max(0,index-1))};
    $('.rgNext').onclick=()=>{auto(false);go((index+1)%list.length)};
    $('.rgAuto').onclick=()=>{if(!visit.timer&&index===list.length-1)go(0);auto(!visit.timer)};
    $('.rgReplay').onclick=()=>{stop();RavenReplay.open()};
    go(0);
  }
  if(typeof document!=='undefined')document.addEventListener('close',e=>{if(e.target===modal)mount()},true);
  if(typeof module!=='undefined'&&module.exports)module.exports={findings,watts};
  return {open,mount,summary,clear};
})();
