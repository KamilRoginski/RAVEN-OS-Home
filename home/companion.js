'use strict';
// An opt-in local journal. Sensor names are displayed transiently and never
// become evidence of a particular animal's presence or activity.
globalThis.RavenCompanion=(()=>{
  const journal='pet-journal-v1';
  const kinds={meal:'Meal',walk:'Walk',garden:'Garden',water:'Water',check:'Check-in'};
  const text=(s,n)=>typeof s==='string'?s.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n):'';
  const local=t=>new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,16);
  const date=t=>new Date(t).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const validTime=t=>Number.isSafeInteger(t)&&t>=946684800000&&t<4102444800000;
  const number=x=>Number(x.toFixed(1)).toLocaleString('en-GB');
  // A link to the root of a private LAN camera dashboard, opened only by
  // the user. No credentials, deep links, ambiguous IPv4 or external names.
  function camera(raw){
    if(typeof raw!=='string'||!/^https:\/\/(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?::[0-9]{1,5})?\/?$/.test(raw))return '';
    try{
      const url=new URL(raw),[a,b]=url.hostname.split('.').map(Number);
      if(url.hostname!==raw.slice(8).split(/[:/]/)[0]||url.port==='0')return '';
      return a===10||a===192&&b===168||a===172&&b>=16&&b<=31?url.href:'';
    }catch{return ''}
  }
  function event(raw){
    const name=text(raw?.name,36),kind=raw?.kind;
    if(!name||typeof kind!=='string'||!Object.hasOwn(kinds,kind)||!validTime(raw.at))return null;
    const minutes=raw.minutes;
    if(!Number.isInteger(minutes)||minutes<0||minutes>1440)return null;
    return {name,kind,at:raw.at,minutes:['walk','garden'].includes(kind)?minutes:0,note:text(raw.note,160)};
  }
  function clean(raw){
    const rows=(k,count)=>Array.isArray(raw?.[k])?raw[k].slice(0,count).map(event).filter(Boolean):[];
    return {name:text(raw?.name,36),camera:camera(raw?.camera),
      log:rows('log',180).sort((a,b)=>b.at-a.at),remind:rows('remind',20).sort((a,b)=>a.at-b.at)};
  }
  const read=()=>clean(RavenStudio.load(journal,{}));
  const save=data=>RavenStudio.save(journal,clean(data));
  const clear=()=>RavenStudio.save(journal,null);
  function today(c,now=Date.now()){
    const day=local(now).slice(0,10),r={meals:0,walk:0,garden:0,due:0,checks:0};
    for(const entry of c.log){
      if(entry.at>now||local(entry.at).slice(0,10)!==day)continue;
      if(entry.kind==='meal')r.meals++;
      if(entry.kind==='walk'||entry.kind==='garden')r[entry.kind]+=entry.minutes;
      r.checks++;
    }
    r.due=c.remind.filter(e=>e.at<=now).length;return r;
  }
  function summary(){
    const c=read(),t=today(c);
    if(!c.log.length&&!c.remind.length)return 'Open Pet care to start a local journal or set a reminder.';
    return 'Today across all pets, '+t.meals+' meals, '+t.walk+' minutes walking and '+t.garden+' minutes in the garden logged. '+
      t.due+' reminders due.'+(!t.due&&c.remind.length?' Next reminder '+date(c.remind[0].at)+'.':'');
  }
  function sensors(h,watch,now=Date.now()){
    const fresh=t=>{const age=now-Date.parse(t);return age>=-5000&&age<90000};
    if(!h?.session||h.sample||h.error||!fresh(h.at))return [];
    const readings=[];
    for(const d of h.devices||[]){
      if(!d?.available)continue;
      for(const c of d.capabilities||[]){
        if(!Number.isFinite(c.value)||!['°C','°F'].includes(c.units))continue;
        const age=now-Date.parse(c.lastUpdated);
        if(c.lastUpdated&&!(age>=-5000&&age<900000))continue;
        const t=c.units==='°F'?(c.value-32)*5/9:c.value;
        if(t<-90||t>90)continue;
        readings.push({name:text(d.name,60)||'Temperature sensor',value:number(t)+' °C'});
      }
    }
    if(fresh(watch?.at))for(const r of watch.rows||[]){
      if(!['motion','occupancy'].includes(r.kind)||typeof r.value!=='boolean')continue;
      readings.push({name:text(r.name,60)||'Activity sensor',value:r.value?'Activity':'Quiet'});
    }
    return readings;
  }
  function open(){
    RavenStudio.view('Pet care','<section id="pcPanel"></section>');
    const panel=modal.querySelector('#pcPanel');
    let c=read(),expanded=false;
    function activity(){
      const t=today(c);
      const stats=[['Meals',t.meals],['Walk · min',t.walk],['Garden · min',t.garden]];
      panel.querySelector('#pcToday').innerHTML=stats.map(([k,v])=>'<div><strong>'+v+'</strong><small>'+k+'</small></div>').join('');
      const available=sensors(hm,globalThis.RavenMonitor?.snapshot?.());
      panel.querySelector('#pcWatch').innerHTML=available.map(r=>'<div class="pcRow"><span>'+esc(r.name)+'</span><b>'+esc(r.value)+'</b></div>').join('')||
        '<small>No fresh readings. Connect a temperature sensor or opt into Home monitor for motion activity.</small>';
      for(const el of panel.querySelectorAll('[data-due]')){
        const due=c.remind[+el.dataset.due]?.at<=Date.now();
        el.textContent=due?'Due':'Upcoming';el.classList.toggle('gold',due);
      }
    }
    function row(entry,i,reminder){
      const what=kinds[entry.kind]+(entry.minutes?' · '+entry.minutes+' min':'');
      return '<div class="pcRow"><div><b>'+esc(entry.name)+' · '+what+'</b><small>'+
        (reminder?'<span data-due="'+i+'"></span> · ':'')+esc(date(entry.at))+'</small>'+
        (entry.note?'<span>'+esc(entry.note)+'</span>':'')+'</div><div class="pcButtons">'+
        (reminder?'<button class="rsChip" type="button" data-finish="'+i+'">Log now</button>':'')+
        '<button type="button" class="link" data-delete="'+i+'" data-list="'+(reminder?'remind':'log')+'">'+
        (reminder?'Cancel':'Remove')+'</button></div></div>';
    }
    function commit(next,message){
      const before=JSON.stringify(c);
      if(JSON.stringify(read())!==before){toast('The journal changed in another window. Reopen Pet care.');return}
      if(!save(next))return;
      c=clean(next);render();toast(message);
    }
    function render(){
      const browser=['http:','https:','file:'].includes(location.protocol)&&!globalThis.RavenNative;
      panel.innerHTML='<div class="pcIntro"><div><h3>Today at home</h3><small>All pets · this device’s clock</small></div>'+
        '<svg width="48" height="48" viewBox="0 0 46 46" fill="currentColor" aria-hidden="true"><ellipse cx="9" cy="19" rx="4" ry="6"/><ellipse cx="18" cy="10" rx="4" ry="6"/><ellipse cx="29" cy="10" rx="4" ry="6"/><ellipse cx="37" cy="19" rx="4" ry="6"/><path d="M12 30Q23 11 34 30Q40 40 31 40Q23 36 15 40Q6 40 12 30Z"/></svg></div>'+
        '<div id="pcToday"></div><div class="pcGrid"><div><form id="pcEntry" autocomplete="off">'+
        '<div class="rsFields"><label>Pet name<input name="pet" required maxlength="36" value="'+esc(c.name)+'"></label>'+
        '<label>Activity<select name="kind">'+Object.entries(kinds).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
        '<label id="pcMinutes" hidden>Minutes<input type="number" step="1" min="0" max="1440" name="minutes" value="0"></label></div>'+
        '<label>Note (optional)<input name="note" maxlength="160" placeholder="Food, route or check-in"></label>'+
        '<div class="rsFields"><label>Save as<select name="intent"><option value="log">Journal entry</option><option value="remind">Reminder</option></select></label>'+
        '<label>When<input type="datetime-local" required name="when" value="'+local(Date.now())+'"></label></div>'+
        '<button class="primary" type="submit">Add entry</button><small id="pcStatus" role="status"></small></form>'+
        '<h3>Reminders</h3><small>Shown here while open. No background alerts. Log only completed activities.</small>'+
        (c.remind.map((r,i)=>row(r,i,true)).join('')||'<p>No pending reminders.</p>')+'</div>'+
        '<div><h3>Home sensors</h3><small>Check your room sensor by name. Motion cannot identify a pet. No sensor events are added to the journal.</small><div id="pcWatch"></div>'+
        '<details><summary>Local camera dashboard</summary><small>Optional private HTTPS address on your network. Only a numeric address, optional port and root path are supported. No sign-in details, automatic requests or embedded feed.</small>'+
        '<form id="pcCamera" autocomplete="off"><label>Camera address<input name="url" type="url" maxlength="64" value="'+esc(c.camera)+'" placeholder="https://192.168.1.20/"></label>'+
        '<div class="rsBar"><button type="submit" class="rsChip">Save address</button>'+
        (c.camera?'<button type="button" class="link" id="pcClear">Forget</button>':'')+'</div></form>'+
        (c.camera?(browser?'<a class="link pcLink" target="_blank" rel="noopener noreferrer" href="'+esc(c.camera)+'">Open saved dashboard</a>':
          '<small>Copy the address into your browser to open the dashboard.</small>'):'')+
        '</details><h3>Journal</h3><small>Latest 180 entries for this home, stored only on this device.</small>'+
        (c.log.slice(0,expanded?180:5).map((r,i)=>row(r,i,false)).join('')||'<p>Your first entry will appear here.</p>')+
        (c.log.length>5?'<button class="link" type="button" id="pcExpand">'+(expanded?'Show recent':'Show all '+c.log.length)+'</button>':'')+
        '</div></div>';
      activity();
      const form=panel.querySelector('#pcEntry'),els=form.elements,status=panel.querySelector('#pcStatus');
      els.kind.onchange=()=>panel.querySelector('#pcMinutes').hidden=!['walk','garden'].includes(els.kind.value);
      els.intent.onchange=()=>{
        const soon=els.intent.value==='remind';
        form.querySelector('button').textContent=soon?'Set reminder':'Add entry';
        els.when.value=local(Date.now()+(soon?3600000:0));
      };
      form.onsubmit=e=>{
        e.preventDefault();e.stopPropagation();
        const at=Date.parse(els.when.value),list=els.intent.value;
        const r=event({name:els.pet.value,kind:els.kind.value,at,minutes:els.minutes.valueAsNumber||0,note:els.note.value});
        if(!r||local(at)!==els.when.value){status.textContent='Enter a pet name, valid local time and duration.';return}
        if(list==='remind'&&at<=Date.now()){status.textContent='Choose a future reminder time.';return}
        if(list==='log'&&at>Date.now()){status.textContent='Choose a completed time or set a reminder.';return}
        if(list==='remind'&&c.remind.length>=20){status.textContent='Resolve a reminder before adding another.';return}
        commit({...c,name:r.name,[list]:[r,...c[list]].sort((a,b)=>b.at-a.at)},list==='log'?'Journal entry saved.':'Reminder added.');
      };
      const cameraForm=panel.querySelector('#pcCamera');
      cameraForm.onsubmit=e=>{
        e.preventDefault();e.stopPropagation();
        const url=camera(cameraForm.elements.url.value);
        if(!url){toast('Use a private HTTPS address without a path, account or query.');return}
        commit({...c,camera:url},'Camera address saved.');
        panel.querySelector('details').open=true;
      };
      if(c.camera)panel.querySelector('#pcClear').onclick=()=>commit({...c,camera:''},'Camera address forgotten.');
      for(const btn of panel.querySelectorAll('[data-delete]'))btn.onclick=()=>{
        if(btn.textContent!=='Confirm'){btn.textContent='Confirm';return}
        const k=btn.dataset.list;
        commit({...c,[k]:c[k].filter((_,i)=>i!==+btn.dataset.delete)},'Removed.');
      };
      for(const btn of panel.querySelectorAll('[data-finish]'))btn.onclick=()=>{
        const i=+btn.dataset.finish,r=c.remind[i];
        commit({...c,log:[{...r,at:Date.now()},...c.log],remind:c.remind.filter((_,idx)=>idx!==i)},'Activity logged.');
      };
      if(c.log.length>5)panel.querySelector('#pcExpand').onclick=()=>{expanded=!expanded;render()};
    }
    render();
    const timer=setInterval(activity,15000);
    RavenStudio.lifetime(panel,()=>clearInterval(timer));
  }
  return {open,clear,summary,clean,today,camera,sensors};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenCompanion;
