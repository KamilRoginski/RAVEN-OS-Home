'use strict';
globalThis.RavenClimate=(()=>{
  const choices={local:'Local weather',day:'Day',dusk:'Sunset',night:'After dark',rain:'Rain',snow:'Snow',fog:'Fog'};
  const route=[
    ['stairs','Entrance',-.45,'streetLens'],['garage','Garage',1.05,'courtLens'],
    ['gate','Gate',2.24,'gardenCamera'],['garden','Garden',3.3,'yard'],
    ['house','Home',4.97,'camera']
  ];
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  function atmosphere(id,observation){
    const wx=id==='local'?observation:null;
    const code=wx?.code;
    const kind=wx?[71,73,75,77,85,86].includes(code)?'snow':code===45||code===48?'fog':code>=51?'rain':code>=2?'cloud':'clear':
      ['fog','rain','snow'].includes(id)?id:'clear';
    const sky={kind,daylight:wx?.daylight??(id!=='night'),
      wind:wx?.windKmh??(kind==='rain'?18:kind==='snow'?6:4),
      cloud:wx?.cloud??({snow:.82,fog:.96,rain:.91,cloud:.62,clear:.12})[kind],
      precipitation:wx?.precipitation??(kind==='rain'?2:kind==='snow'?.5:0)};
    if(id==='dusk')sky.sunVector=[-.9,.41,.075];
    if(id==='night')sky.sunVector=[0,-.8,-.6];
    return sky;
  }
  function sun(place,time){
    if(!globalThis.RavenSun?.position||!Number.isFinite(place?.latitude)||!Number.isFinite(place?.longitude))return null;
    const site=globalThis.RavenProperty?.sunLocation?.(place)||place;
    const {vector:[east,north,z]}=RavenSun.position(site,time);
    const a=((site.bearing||0)*Math.PI)/180;
    return [east*Math.cos(a)-north*Math.sin(a),east*Math.sin(a)+north*Math.cos(a),z];
  }
  const motion=s=>s.kind==='motion'||s.kind==='occupancy';
  function counts(snapshot){
    if(!snapshot?.rows?.length)return null;
    const out={total:0,unknown:0,active:0,attention:0};
    for(const s of snapshot.rows){
      out.total++;
      if(typeof s.value!=='boolean')out.unknown++;
      else if(s.value)out[motion(s)?'active':'attention']++;
    }
    return out;
  }
  function sensorSummary(snapshot){
    const c=counts(snapshot);
    if(!c)return 'No fresh sensor readings.';
    return c.attention+' open or wet · '+c.active+' motion or presence · '+c.unknown+' unavailable · '+c.total+' checked';
  }
  function snapshot(){return imported?null:globalThis.RavenMonitor?.snapshot?.()}
  function summary(){
    const weather=globalThis.RavenWeather?.observation?.();
    return (weather?weather.description+' · '+weather.temperature+' · ':'Weather unavailable. ')+sensorSummary(snapshot());
  }
  // Existing window links are opt-in. Never infer a light from occupancy.
  function windowState(hub,linked,options,now=Date.now()){
    const age=now-Date.parse(hub?.at);
    if(!hub?.session||hub.error||hub.sample||!(age>=-5000&&age<90000)||
      !linked?.channels||hub.hub!==linked.hub||linked.provider!==hub.provider)return [null,null];
    return [0,1].map(i=>{
      const id=linked.channels[i];
      if(!id)return null;
      const matches=options.filter(o=>o.id===id&&/^onoff(?:\.|$)/.test(o.c.id));
      const o=matches[0];
      if(matches.length!==1||!o.d.available||typeof o.c.value!=='boolean'||
         (o.c.lastUpdated&&!(Date.parse(o.c.lastUpdated)<=now+300000)))return null;
      return o.c.value;
    });
  }
  function currentLights(){
    return imported?[null,null]:windowState(hm,hm.provider==='apple'?hm.windowLinks:state.windowLinks,hmOptions());
  }
  const unit=x=>x-Math.floor(x);
  function seed(i){return unit(Math.sin(i*15.719+12.969)*46948.416)}
  function halo(ctx,x,y,r,color,ratio=1){
    ctx.save();ctx.translate(x,y);ctx.scale(1,ratio);
    const g=ctx.createRadialGradient(0,0,0,0,0,r);
    g.addColorStop(0,color);g.addColorStop(1,'#0000');
    ctx.fillStyle=g;ctx.fillRect(-r,-r,r*2,r*2);ctx.restore();
  }
  function effects(g,sky,t,native,dusk){
    const {ctx:c,w,h}=g,wet=sky.kind==='rain',snow=sky.kind==='snow',fog=sky.kind==='fog';
    c.save();
    if(!native){
      if(!sky.daylight){
        const shade=c.createLinearGradient(0,0,0,h);
        shade.addColorStop(0,'#051128c9');shade.addColorStop(.55,'#03102297');shade.addColorStop(1,'#020a1bc2');
        c.fillStyle=shade;c.fillRect(0,0,w,h);
      }else if(dusk){
        const glow=c.createLinearGradient(0,0,w,h*.7);
        glow.addColorStop(0,'#ffb56c72');glow.addColorStop(.55,'#ce703532');glow.addColorStop(1,'#0c173564');
        c.fillStyle=glow;c.fillRect(0,0,w,h);halo(c,w*.07,h*.2,w*.43,'#ffdc9c96');
      }else if(snow||wet||fog){
        c.fillStyle=wet?'#18324062':snow?'#d8ecff42':'#c3d6e363';c.fillRect(0,0,w,h);
      }
    }
    // Soft shadows move across the surface with wind. Darker lower edges
    // and sky reflections provide a sheen when the paving is wet.
    const n=t*(.011+Math.min(sky.wind,45)*.0018);
    if(sky.daylight&&sky.cloud>.1){
      c.globalAlpha=clamp(sky.cloud*.5,0,.52);
      for(let j=0;j<4;j++)halo(c,(unit(n+j*.25)*2-.5)*w,h*(.18+seed(j)*.65),w*.63,'#0714238c',.66);
    }
    c.globalAlpha=1;
    if(fog)for(let i=0;i<5;i++)
      halo(c,(unit(.015*t+i*.2)*2-.5)*w,h*(.1+seed(i)*.45),w*.71,'#e1effa88',.43);
    if(wet){
      const wash=c.createLinearGradient(0,h*.66,0,h);
      wash.addColorStop(0,'#6282a000');wash.addColorStop(1,'#aecdea4a');
      c.fillStyle=wash;c.fillRect(0,h*.66,w,h*.34);
      c.strokeStyle='#d5efff';c.lineWidth=.85;
      for(let i=0;i<60;i++){
        const s=unit(t*(1+seed(i)*.6)+seed(i+400));
        c.globalAlpha=(1-s)*.4;
        c.beginPath();c.ellipse(seed(i+100)*w,h*(.76+seed(i+300)*.24),s*7,s*1.65,0,0,Math.PI*2);c.stroke();
      }
    }
    // The full model supplies its own depth-aware precipitation.
    if(!native&&(wet||snow)){
      const amount=clamp(w*h/1400*(.6+Math.sqrt(sky.precipitation)*.4),70,450);
      const wind=clamp(sky.wind/40,0,1.3);
      c.strokeStyle='#e2f5ff';c.fillStyle='#f0f8ff';
      for(let i=0;i<amount;i++){
        const z=seed(i+763),speed=(.55+z)*(snow?.12:1.04);
        const y=unit(seed(i+502)+t*speed)*(h+18)-12;
        const x=unit(seed(i)+wind*t*speed*.18+(snow?.03*Math.sin(i+t):0))*(w+16)-8;
        c.globalAlpha=.13+z*(snow?.73:.45);
        c.beginPath();
        if(snow){c.arc(x,y,.5+z*1.8,0,Math.PI*2);c.fill()}
        else{c.lineWidth=.45+z;c.moveTo(x,y);c.lineTo(x+wind*6,y+5+11*z);c.stroke()}
      }
    }
    c.restore();
  }
  function marker(g,key,color,t,light=false){
    const p=g.points[key]&&g.project(g.points[key]);
    if(!p||!p.visible||p.x<0||p.y<0||p.x>g.w||p.y>g.h)return;
    const c=g.ctx;c.save();
    if(light){
      c.globalCompositeOperation='screen';
      const radius=Math.min(g.w,g.h)*.18;
      halo(c,p.x,p.y+radius*.05,radius,'#ffc1736b',.37);
      halo(c,p.x,p.y,radius*.46,'#ffb5594a',.6);
    }
    if(color){
      c.strokeStyle=color;c.lineWidth=1.6;
      c.globalAlpha=.4+.2*Math.cos(t*2.7);c.beginPath();c.arc(p.x,p.y,11+Math.sin(t*2.7)*3,0,2*Math.PI);c.stroke();
      c.globalAlpha=1;c.fillStyle=color;c.beginPath();c.arc(p.x,p.y,5,0,2*Math.PI);c.fill();
    }
    c.restore();
  }
  function flight(index,elapsed){
    const a=route[index][2],b=route[(index+1)%route.length][2]+(index===route.length-1?Math.PI*2:0);
    const p=clamp((elapsed-3200)/3400,0,1);
    return a+(b-a)*p*p*(3-2*p);
  }
  function bindId(row,list){
    const k=JSON.stringify([row.kind,row.name]);
    return list.filter(r=>r.kind===row.kind&&r.name===row.name).length===1?k:null;
  }

  function open(start='local'){
    const studio=RavenStudio;
    studio.view('Weather & patrol','<section class="rcRoot"><div class="rcWeather"><div><strong></strong><small></small></div>'+
      action('weather-location','Location','link')+'</div>'+studio.stageHtml+
      '<div class="rsBar rcChoices">'+Object.entries(choices).map(([id,title])=>
        '<button type="button" class="rsChip" data-scene="'+id+'">'+title+'</button>').join('')+'</div>'+
      '<div class="rcControls"><button type="button" class="primary rcPlay">Start patrol</button>'+
      '<select aria-label="Patrol viewpoint">'+route.map((s,i)=>'<option value="'+i+'">'+s[1]+'</option>').join('')+'</select>'+
      '<span class="rcProgress"></span></div><div class="rcStrip" role="progressbar" aria-label="Patrol progress" aria-valuemin="0" aria-valuemax="100"><span></span></div>'+
      '<small class="rcLights"></small><div class="rcSensors"></div>'+
      '<div class="rcList"></div><small class="rcHelp">Illustrated tour · Assign approximate sensor areas for this visit. A hub can miss events. Check doors and alarms directly.</small></section>');
    const root=modal.querySelector('.rcRoot'),$=s=>root.querySelector(s);
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let owner=hm,chosen=Object.hasOwn(choices,start)?start:'local',sky,wx,lights,monitor=null;
    let lastPoll=-Infinity,previousScene='',previousReport='',index=0,running=false,elapsed=0,lastTime=null;
    let orbit=false,focus=false,ended=false,patrol=false,previousStep=-1;
    const pins=new Map(),progress=$('.rcProgress'),bar=$('.rcStrip'),barFill=bar.firstChild;
    const play=$('.rcPlay'),select=$('.rcControls select');
    const status=(msg,percent)=>{
      if(progress.textContent!==msg)progress.textContent=msg;
      if(previousStep!==percent){previousStep=percent;barFill.style.width=percent+'%';bar.setAttribute('aria-valuenow',percent)}
    };
    function sensorList(){
      const rows=monitor?.rows||[];
      const next=JSON.stringify(rows);
      $('.rcSensors').textContent=(monitor?.at?'Hub · '+dated(monitor.at)+' · ':'')+sensorSummary(monitor);
      if(next===previousReport)return;
      previousReport=next;
      const list=$('.rcList'),oldFocus=list.contains(document.activeElement)?document.activeElement.dataset.sensor:null;
      if(!rows.length){
        pins.clear();list.innerHTML='<small>Connect a supported hub with sensors enabled to add readings to this tour.</small>';return;
      }
      const selectable=rows.map(r=>bindId(r,rows));
      for(const pin of pins.keys())if(!selectable.includes(pin))pins.delete(pin);
      list.innerHTML=rows.map((r,i)=>{
        const id=selectable[i],key=id&&pins.get(id);
        const color=r.value===true?(motion(r)?'cyan':'gold'):'';
        return '<div><span><b>'+esc(r.name)+'</b><small class="'+color+'">'+esc(r.status)+'</small></span>'+
          '<select data-sensor="'+i+'" aria-label="Area for '+esc(r.name)+'" '+(id?'':'disabled')+'><option value="">'+(id?'Unmapped':'Duplicate name')+'</option>'+
          route.map(([name,title])=>'<option value="'+name+'"'+(key===name?' selected':'')+'>'+title+'</option>').join('')+'</select></div>';
      }).join('');
      for(const input of list.querySelectorAll('select')){
        const key=selectable[Number(input.dataset.sensor)];
        input.onchange=()=>{if(key){if(input.value)pins.set(key,input.value);else pins.delete(key)}};
        if(input.dataset.sensor===oldFocus)input.focus({preventScroll:true});
      }
    }
    function sync(){
      if(owner!==hm){owner=hm;pins.clear();previousReport=''}
      wx=globalThis.RavenWeather?.observation?.();
      sky=atmosphere(chosen,wx);lights=currentLights();monitor=snapshot();
      if(chosen==='local'&&wx){
        const vector=sun(state.weatherLocation,Date.now());
        if(vector)sky.sunVector=vector;
      }
      const live=wx&&chosen==='local';
      $('.rcWeather strong').textContent=live?wx.temperature+' · '+wx.description:
        chosen==='local'?'Weather unavailable · Day preview':choices[chosen]+' preview';
      $('.rcWeather small').textContent=live?(state.weatherLocation?.name||'Selected location')+' · '+dated(wx.at)+' · '+Math.round(wx.windKmh)+' km/h wind':
        chosen==='local'?'Choose a location or check the weather connection.':'Simulated sky · Real sensor reports stay separate.';
      $('.rcLights').textContent=lights.some(v=>v!==null)?
        'Window links · '+lights.map((v,i)=>(i?'Rear ':'Front ')+(v===null?'unmapped':v?'on':'off')).join(' · '):
        'No current light readings. Window and landscape effects are illustrated.';
      for(const b of root.querySelectorAll('[data-scene]'))b.setAttribute('aria-pressed',String(b.dataset.scene===chosen));
      sensorList();
    }
    function toggle(on){
      running=on;lastTime=null;play.setAttribute('aria-pressed',String(on));
      play.textContent=on?'Pause patrol':ended?'Repeat patrol':patrol?'Resume patrol':'Start patrol';
      if(!on)status(ended?'Tour complete':patrol?'Paused · '+route[index][1]:'Ready',ended?100:Math.round((index+elapsed/6600)/route.length*100));
    }
    function begin(){
      if(ended){index=0;elapsed=0;ended=false;select.value='0'}
      patrol=true;orbit=true;focus=true;toggle(true);
    }
    function draw(g){
      const {time,model}=g;
      if(document.hidden){lastTime=null;return}
      if(time-lastPoll>3000||owner!==hm){lastPoll=time;sync()}
      const signature=JSON.stringify([sky,lights]);
      if(previousScene!==signature&&model?.setAtmosphere){
        previousScene=signature;
        model.setAtmosphere(sky);
        model.setWindowLights?.(...lights.map(v=>v===null?undefined:v));
      }
      if(running){
        const delta=lastTime===null?0:Math.min(200,time-lastTime);lastTime=time;
        elapsed+=delta;
        if(elapsed>=6600){
          if(index===route.length-1){ended=true;orbit=false;toggle(false)}
          else{index++;elapsed=0;select.value=String(index);focus=true}
        }
        if(running)status((index+1)+' / '+route.length+' · '+route[index][1],Math.round((index+elapsed/6600)/route.length*100));
      }
      if(orbit&&model?.orbit&&!reduced.matches){
        model.orbit(flight(index,elapsed));
        if(!running)orbit=false;
      }else if(focus){model?.visit?.(route[index][3]);previousScene=''}
      focus=false;
      const t=reduced.matches?0:time/1000;
      effects(g,sky,t,!!model?.setAtmosphere,chosen==='dusk');
      if(!sky.daylight){
        const show=(l,k)=>{if(l===true||l===null&&chosen==='night')marker(g,k,null,t,true)};
        show(lights[0],'stairs');show(lights[1],'garden');
      }
      const active=new Map();
      for(const r of monitor?.rows||[]){
        const pin=pins.get(JSON.stringify([r.kind,r.name]));
        if(pin&&r.value===true)active.set(pin,motion(r)?active.get(pin)||'#67f4ff':'#ffb96c');
      }
      for(const [key,color] of active)marker(g,key,color,t,!sky.daylight);
      if(patrol&&!ended){
        const [key,title]=route[index],point=g.project(g.points[key]);
        marker(g,key,'#f8feff',t);
        if(point?.visible&&point.x>=0&&point.x<g.w&&point.y>=0&&point.y<g.h)
          studio.label(g,point,title,'#f2feff');
      }
    }
    for(const b of root.querySelectorAll('[data-scene]'))b.onclick=()=>{chosen=b.dataset.scene;sync()};
    play.onclick=()=>running?(orbit=false,toggle(false)):begin();
    select.onchange=()=>{
      patrol=true;index=Number(select.value);elapsed=0;ended=false;orbit=true;focus=true;toggle(false);
    };
    function manual(){if(running){orbit=false;toggle(false)}}
    $('.rsScene').addEventListener('pointerdown',manual);
    $('.rsScene').addEventListener('wheel',manual,{passive:true});
    sync();toggle(false);
    if(start==='patrol')begin();
    studio.stage(draw,{animated:true,camera:'camera',cleanup(){
      running=false;orbit=false;pins.clear();monitor=null;
    }}).catch(()=>{if(root.isConnected){toggle(false);progress.textContent='Scene unavailable';play.disabled=true}});
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={atmosphere,counts,windowState,flight,bindId};
  return {open,summary};
})();
