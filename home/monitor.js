'use strict';
// A separate optional projection of the two read-only hub responses. These
// channels never join the meter inventory, backups or household exports.
globalThis.RavenMonitor=(()=>{
  const homey={alarm_contact:'contact',alarm_motion:'motion',alarm_water:'water',alarm_presence:'occupancy',alarm_occupancy:'occupancy'};
  const assistant={door:'door',window:'window',opening:'contact',garage_door:'door',motion:'motion',occupancy:'occupancy',moisture:'moisture'};
  const states={
    contact:['Contact','Closed','Open'],door:['Door','Closed','Open'],window:['Window','Closed','Open'],
    motion:['Motion','Quiet','Motion detected'],occupancy:['Occupancy','No presence signal','Presence detected'],
    moisture:['Moisture','No moisture signal','Moisture detected'],water:['Water','No water signal','Water detected']
  };
  const awayChecks=['Check doors and windows in person','Check water sensors and batteries','Confirm the hub is online','Confirm a trusted contact can reach the home'];
  const display=(str,fallback)=>typeof str==='string'&&str.trim()?str.trim().slice(0,160):fallback;
  const activity=k=>k==='motion'||k==='occupancy';
  const typed=v=>typeof v==='boolean'?v:null;
  function project(raw,provider){
    const sensors=new Map();
    function add(id,channel,kind,name,value){
      if(!id||typeof id!=='string'||id.length>256||channel.length>180||sensors.size>=512)return;
      const key=JSON.stringify([id,channel]);
      if(sensors.has(key)){sensors.get(key).value=null;return}
      sensors.set(key,{id,channel,kind,name:display(name,states[kind][0]),value:typed(value)});
    }
    if(provider==='homey'&&raw&&!Array.isArray(raw)&&typeof raw==='object'){
      for(const [key,d] of Object.entries(raw)){
        if(!d?.capabilitiesObj||typeof d.capabilitiesObj!=='object')continue;
        for(const [channel,c] of Object.entries(d.capabilitiesObj)){
          const tag=channel.split('.')[0];
          if(!Object.hasOwn(homey,tag)||!c||typeof c!=='object')continue;
          const kind=tag==='alarm_contact'&&['door','window'].includes(d.class)?d.class:homey[tag];
          add(display(d.id,key),channel,kind,d.name,d.available===false||d.ready===false?null:c.value);
        }
      }
    }else if(provider==='assistant'&&Array.isArray(raw)){
      for(const d of raw){
        const id=d?.entity_id,kind=d?.attributes?.device_class;
        if(typeof id!=='string'||!/^binary_sensor\.[a-z0-9_]{1,240}$/.test(id)||typeof kind!=='string'||!Object.hasOwn(assistant,kind))continue;
        add(id,kind,assistant[kind],d.attributes.friendly_name,d.state==='on'?true:d.state==='off'?false:null);
      }
    }
    return [...sensors.values()];
  }
  function fresh(h,now=Date.now()){
    const age=now-Date.parse(h?.at);
    return Boolean(h?.session&&!h.sample&&!h.error&&age>=-5000&&age<90000);
  }
  const keyOf=row=>JSON.stringify([row.id,row.channel,row.kind]);
  function transition(before,rows,at){
    const next=new Map(),events=[];
    for(const row of rows){
      if(!row||!Object.hasOwn(states,row.kind)||typeof row.name!=='string')continue;
      const key=keyOf(row),prev=before.get(key),value=typed(row.value);
      const changed=Boolean(prev&&prev.value!==value);
      const item={id:row.id,channel:row.channel,name:row.name,kind:row.kind,value,
        since:changed||!prev?at:prev.since};
      next.set(key,item);
      if(changed)events.push({...item,at});
    }
    // A vanished contact is unknown, never inferred to have closed.
    for(const [k,item] of before)if(!next.has(k)&&item.value!==null)events.push({...item,value:null,at});
    return {next,events};
  }
  function relevant(events,away){
    return events.filter(e=>e.value===true&&(away||!activity(e.kind)));
  }
  function status(row){
    return row.value===null?'Unavailable':states[row.kind][row.value?2:1];
  }
  if(typeof module!=='undefined'&&module.exports){
    module.exports={project,transition,fresh,relevant,status};
    return;
  }
  const pref=()=>profileStore+':away-checks-v1';
  function load(){
    try{
      const data=JSON.parse(localStorage.getItem(pref()));
      return {away:data?.away===true,checks:awayChecks.map((_,i)=>data?.checks?.[i]===true)};
    }catch{return {away:false,checks:[]}}
  }
  const prefs=load();
  function save(){
    try{localStorage.setItem(pref(),JSON.stringify(prefs))}
    catch{toast('Checklist changes apply to this tab only.')}
  }
  let owner=null,lastAt=null,live=new Map(),changes=[],alerts=false,notice='';
  function stop(){
    owner=null;lastAt=null;live.clear();changes=[];alerts=false;notice='';
    if(typeof mode!=='undefined'&&mode==='monitorDialog')closeModal();
  }
  function clear(){stop();try{localStorage.removeItem(pref())}catch{}}
  function observe(h){
    if(!Array.isArray(h.watch)||h.sample||!h.session||!['homey','assistant'].includes(h.provider))return;
    if(owner!==h){stop();owner=h}
    if(!fresh(h)||lastAt&&h.at<=lastAt)return;
    const breaking=lastAt&&Date.parse(h.at)-Date.parse(lastAt)>90000;
    const {next,events}=transition(live,h.watch,h.at);
    live=next;lastAt=h.at;
    changes=events.map(e=>({...e,gap:Boolean(breaking)})).concat(changes).slice(0,100);
    const count=relevant(events,prefs.away).length;
    if(count&&alerts){
      const message=count===1?'A sensor needs review.':count+' sensors need review.';
      notice=stamp(h.at)+' · '+message;
      if(typeof toast==='function')toast(message+' Open Home monitor.');
      // Generic wording keeps household and contact details off lock screens.
      if(globalThis.Notification?.permission==='granted'){
        try{new Notification('RAVEN OS',{body:message+' Open Home monitor.',tag:'raven-monitor',silent:true})}catch{}
      }
    }
    draw();
  }
  const button=(id,label,style='secondary',attr='')=>'<button type="button" class="'+style+'" data-monitor="'+id+'" '+attr+'>'+label+'</button>';
  function confirmSetup(){
    const form=$('#hmConnect');
    if(!form||form.querySelector('[name="ravenMonitor"]'))return;
    form.querySelector('#hmError').insertAdjacentHTML('beforebegin',
      '<label class="hmReverse"><input type="checkbox" name="ravenMonitor">Include contact, motion, presence and water sensors</label>'+
      '<small>Optional and read-only. States and changes stay in this session. Disconnect to clear them.</small>');
  }
  function mount(){
    if(!state.household)return;
    const nav=$('#side nav');
    if(nav&&!nav.querySelector('[data-monitor]')){
      nav.insertAdjacentHTML('beforeend',button('open',icon('security',20)+'<span>Home monitor</span>','navlink','aria-label="Home monitor" title="Home monitor"'));
    }
    if(page==='devices')confirmSetup();
    draw();
  }
  function open(){
    document.body.classList.remove('menu');
    showModal('monitorDialog','Home monitor',
      '<div class="watchTools">'+button('wall','Wall display')+button('away','Vacation mode')+button('alerts','Local alerts')+'</div>'+
      '<small id="watchConsent" role="status"></small><div id="watchNotice" role="status" class="gold"></div><div id="watchReadings"></div>'+
      '<details class="watchChecklist"><summary>Before you leave</summary>'+
      awayChecks.map((s,i)=>'<label><input type="checkbox" data-depart="'+i+'" '+(prefs.checks[i]?'checked':'')+'>'+s+'</label>').join('')+
      button('reset','Clear checklist','link')+'</details>'+
      '<small class="watchNote">Read-only snapshots while the app is visible. Short events can be missed. Vacation mode includes motion and presence changes in local alerts. No locks, alarms or devices are operated.</small>');
    draw();
  }
  function roomFor(row,rooms){
    return rooms.get(row.id)||hmRoomSuggestion({id:row.id,name:row.name})||'';
  }
  function label(item,rooms){
    const room=roomFor(item,rooms);
    return esc(room?room+' · '+item.name:item.name);
  }
  function panelHtml(){
    const online=fresh(hm),canWatch=owner===hm&&Array.isArray(hm.watch);
    const rows=canWatch&&online?[...live.values()]:[];
    const warnings=rows.filter(r=>r.value===true&&!activity(r.kind));
    const active=rows.filter(r=>r.value===true&&activity(r.kind));
    const unknown=rows.filter(r=>r.value===null);
    const rooms=hmRooms();
    const weather=globalThis.RavenWeather?.observation?.();
    const sample=hm.samples?.at(-1);
    const values=online&&sample?.at===hm.at?sample.values:{};
    const reading=(k,suffix)=>Number.isFinite(values?.[k])?(Math.abs(values[k])/1000).toFixed(2)+' '+suffix:'—';
    const value=(title,v)=>'<div><small>'+esc(title)+'</small><strong>'+esc(v)+'</strong></div>';
    let info='<div class="watchTime"><b>'+stamp(Date.now())+'</b><span>'+dateFmt.format(Date.now())+'</span>'+
      badge(prefs.away?'Vacation mode':'Home mode',prefs.away?'demo':'')+'</div>'+
      '<div class="watchStats">'+value('Solar',reading('solar','kW'))+value('Consumption',reading('siteLoad','kW'))+
      value(values?.gridNet<0?'Grid export':'Grid import',reading('gridNet','kW'))+
      value('Weather',Number.isFinite(weather?.temperature)?Math.round(weather.temperature)+' °C':'—')+'</div>';
    if(!canWatch){
      const text=hm.sample?'Exit sample meters to connect a real hub.':hm.session?
        'This connection does not include monitoring. Disconnect and choose the sensor option when connecting a supported hub.':
        'Choose Homey Pro or Home Assistant, then check “Include contact, motion, presence and water sensors” when connecting.';
      return info+'<p>'+text+'</p>'+action('nav:devices','Open Devices','secondary');
    }
    if(!online)info+='<p class="gold" role="status">Sensor readings paused. Current states are unknown.</p>';
    else if(!rows.length)info+='<p>This hub returned no supported contact, motion, presence or water sensors.</p>';
    else{
      const spaces=[...new Set(active.map(r=>roomFor(r,rooms)||r.name))];
      info+='<div class="watchStatus" role="status">'+badge(warnings.length+' open or wet',warnings.length?'demo':'')+
        badge(unknown.length+' unavailable',unknown.length?'demo':'')+
        '<small>Checked '+esc(dated(hm.at))+'</small></div>'+
        '<p><strong>Motion or presence signals</strong> · '+(spaces.length?esc(spaces.join(', ')):'None active on reporting sensors')+
        '</p><small>A sensor signal cannot confirm who is present or whether a room is empty.</small>'+
        '<div class="watchGrid">'+[...rows].sort((a,b)=>Number(b.value===true)-Number(a.value===true)).map(row=>
          '<div class="watchTile"><small>'+esc(states[row.kind][0])+'</small><b>'+label(row,rooms)+'</b>'+
          '<span class="'+(row.value===null?'':row.value?activity(row.kind)&&!prefs.away?'cyan':'gold':'green')+'">'+status(row)+'</span></div>').join('')+'</div>';
    }
    info+='<h3>Observed changes · this connection</h3>';
    if(!changes.length)return info+'<small>Changes will appear after the first reading.</small>';
    return info+'<ol class="watchEvents">'+changes.map(row=>'<li><time>'+esc(dated(row.at))+'</time>'+
      '<span>'+label(row,rooms)+(row.gap?' · after gap':'')+'</span><b>'+status(row)+'</b></li>').join('')+'</ol>';
  }
  function draw(){
    const root=$('#watchReadings');
    if(!root||mode!=='monitorDialog')return;
    const wall=modal.classList.contains('wallView');
    const toggle=(id,on,text)=>{
      const b=modal.querySelector('[data-monitor="'+id+'"]');
      b.setAttribute('aria-pressed',String(on));b.textContent=text;
    };
    toggle('wall',wall,wall?'Exit wall display':'Wall display');
    toggle('away',prefs.away,prefs.away?'Vacation on':'Vacation mode');
    toggle('alerts',alerts,alerts?'Local alerts on':'Enable local alerts');
    modal.querySelector('[data-monitor="alerts"]').disabled=owner!==hm||!hm.session;
    $('#watchConsent').textContent=alerts?
      (globalThis.Notification?.permission==='granted'?'Local alerts enabled. This device may show generic notices.':'In-app alerts enabled for this session.'):
      'Alerts are off. Enabling alerts may ask for notification permission on this device.';
    $('#watchNotice').textContent=alerts?notice:'';
    root.innerHTML=panelHtml();
  }
  async function handle(id){
    if(id==='open')return open();
    if(mode!=='monitorDialog')return;
    if(id==='wall')modal.classList.toggle('wallView');
    if(id==='reset'){
      prefs.checks=[];save();
      modal.querySelectorAll('[data-depart]').forEach(input=>{input.checked=false});
    }
    if(id==='away'){prefs.away=!prefs.away;save()}
    if(id==='alerts'&&owner===hm&&hm.session){
      alerts=!alerts;notice='';
      if(alerts&&globalThis.Notification?.permission==='default'){
        try{await Notification.requestPermission()}catch{}
      }
    }
    draw();
  }
  if(typeof document!=='undefined'){
    document.addEventListener('click',e=>{
      const btn=e.target.closest('[data-monitor]');
      if(btn)handle(btn.dataset.monitor).catch(problem);
    });
    document.addEventListener('change',e=>{
      const input=e.target.closest('[data-depart]');
      if(input&&mode==='monitorDialog'){prefs.checks[Number(input.dataset.depart)]=input.checked;save()}
    });
    window.addEventListener('pagehide',stop);
    setInterval(()=>{if(mode==='monitorDialog')draw()},15000);
  }
  function snapshot(){
    if(owner!==hm||!fresh(hm)||!Array.isArray(hm.watch))return null;
    return {at:lastAt,rows:Array.from(live.values(),({name,kind,value})=>({name,kind,value,status:status({kind,value})}))};
  }
  return {mount,observe,stop,clear,project,snapshot};
})();
