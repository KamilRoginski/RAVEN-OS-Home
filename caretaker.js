'use strict';
// A local organizer. Hardware values only enter through read-only snapshots.
// No generated text, record, rule or attachment can issue device commands.
globalThis.RavenCaretaker=(()=>{
  const D=86400000,H=3600000,valid=Number.isFinite;
  const text=(s,n)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n):'';
  const date=t=>new Date(t).toISOString().slice(0,10);
  const isDay=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&valid(Date.parse(s))&&date(Date.parse(s))===s;
  const localDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:globalThis.RavenWeather?.timeZone?.()||undefined,
    year:'numeric',month:'2-digit',day:'2-digit'}).format(Date.now());
  const format=n=>Number(n.toFixed(2)).toLocaleString('en-GB',{maximumFractionDigits:2});
  const metrics={solar:['Solar generation','W',0,1e9],siteLoad:['Home demand','W',0,1e9],gridNet:['Net grid','W',-1e9,1e9],
    batterySOC:['Battery charge','%',0,100],outdoor:['Outdoor temperature','°C',-100,100]};
  const tasks={charge:'Suggest EV charging',delay:'Suggest postponing a load',check:'Remind me to inspect',notify:'Show an alert'};
  const kinds={equipment:'Equipment',work:'Renovation',service:'Service',document:'Document reference'};
  const topics={health:'Home health',energy:'Latest meters',service:'Maintenance',plan:'Planner notes'};
  const choices={morning:['service','health','energy'],evening:['energy','plan','health']};
  const sourceScope=()=>RavenSuite.key('care-files');
  const bound=(n,min,max)=>valid(n)&&n>=min&&n<=max;
  function record(r){
    const name=text(r?.name,64);
    if(!name||!Object.hasOwn(kinds,r.kind))return null;
    const out={name,kind:r.kind,serial:text(r.serial,80),note:text(r.note,600)};
    for(const k of ['when','warranty','baseline'])if(isDay(r[k]))out[k]=r[k];
    if(out.baseline&&Number.isInteger(r.interval)&&bound(r.interval,1,600))out.interval=r.interval;
    if(out.baseline&&isDay(r.observed)&&r.observed>out.baseline&&bound(r.hours,.01,1e7)&&bound(r.limit,.01,1e7)){
      out.hours=r.hours;out.limit=r.limit;out.observed=r.observed;
    }
    out.history=Array.isArray(r.history)?r.history.slice(0,20).filter(isDay):[];
    return out;
  }
  function rule(r){
    if(!r||!Object.hasOwn(metrics,r.metric)||!Object.hasOwn(tasks,r.task)||!['above','below'].includes(r.direction)||
       !Number.isInteger(r.minutes)||!bound(r.minutes,0,180))return null;
    const [, ,lo,hi]=metrics[r.metric];
    return bound(r.limit,lo,hi)?{metric:r.metric,direction:r.direction,task:r.task,minutes:r.minutes,limit:r.limit}:null;
  }
  function clean(raw){
    const items=(k,n,fn)=>Array.isArray(raw?.[k])?raw[k].slice(0,n).map(fn).filter(Boolean):[];
    const out={records:items('records',100,record),rules:items('rules',20,rule)};
    for(const key of Object.keys(choices)){
      const selected=Array.isArray(raw?.[key])?Object.keys(topics).filter(t=>raw[key].includes(t)):[];
      out[key]=selected.length?selected:[...choices[key]];
    }
    return out;
  }
  // Clamp 31st, 30th and leap-day anniversaries to the end of shorter months.
  function dueDate(v){
    const r=record(v);
    if(!r?.baseline)return null;
    let scheduled=Infinity,projected=Infinity;
    if(r.interval){
      const base=new Date(r.baseline),first=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+r.interval,1));
      const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
      first.setUTCDate(Math.min(last,base.getUTCDate()));scheduled=+first;
    }
    if(r.observed){
      const origin=Date.parse(r.baseline),elapsed=(Date.parse(r.observed)-origin)/D;
      if(r.hours<=24*elapsed){
        const days=Math.ceil(elapsed*r.limit/r.hours);
        if(days<36525)projected=origin+days*D;
      }
    }
    const next=Math.min(scheduled,projected);
    return valid(next)?{day:date(next),basis:projected<scheduled?'estimated from runtime':'service interval'}:null;
  }
  function agenda(config,asOf){
    if(!isDay(asOf))return [];
    const result=[];
    for(const r of config.records){
      const due=dueDate(r);
      if(due)result.push({item:r.name,service:true,...due});
      if(r.warranty)result.push({item:r.name,day:r.warranty,basis:'warranty ends'});
    }
    return result.map(d=>({...d,days:(Date.parse(d.day)-Date.parse(asOf))/D})).sort((a,b)=>a.days-b.days);
  }
  function checks(devices,dates){
    const known=devices.filter(x=>typeof x?.available==='boolean');
    const due=dates.filter(x=>x.service);
    const total=known.length+due.length,offline=known.filter(d=>!d.available).length,overdue=due.filter(d=>d.days<=0).length;
    return {total,offline,overdue,score:total?Math.round(100*(total-offline-overdue)/total):null};
  }
  // A continuous episode needs a threshold match at every sample. Missing
  // values, restarts and intervals longer than ten minutes break the episode.
  function simulate(input,samples){
    const r=rule(input);
    if(!r||!Array.isArray(samples))return null;
    const [, ,lo,hi]=metrics[r.metric];
    let last=null,from=null,source,fired=false,eligible=0,count=0;
    const times=[];
    for(const sample of samples){
      const at=Date.parse(sample?.at),v=sample?.values?.[r.metric];
      if(!valid(at)||sample?.stale||sample?.gap||!bound(v,lo,hi)){
        last=null;continue;
      }
      if(last===null||at<=last||at-last>600000||sample.source!==source){from=null;fired=false}
      eligible++;last=at;source=sample.source;
      if(r.direction==='above'?v>r.limit:v<r.limit){
        if(from===null)from=at;
        if(!fired&&at-from>=r.minutes*60000){
          fired=true;count++;times.push(at);if(times.length>4)times.shift();
        }
      }else{from=null;fired=false}
    }
    return {count,times,eligible};
  }
  function status(c){
    const dates=agenda(c,localDay()),now=Date.now(),age=now-Date.parse(hm.at);
    const current=!imported&&state.household&&!hm.sample&&hm.session&&!hm.error&&bound(age,-300000,90000);
    const health=checks(current?hm.devices:[],dates);
    const score=health.total?'Home health '+health.score+'/100 from '+health.total+' checks. '+
      health.offline+' offline, '+health.overdue+' services due.':'No device or service checks available.';
    const currentStatus=current?'Current hub snapshot. ':'Live device checks unavailable. ';
    const summary=dates.filter(x=>x.service&&(x.days<=30||x.days===dates.find(d=>d.service)?.days));
    const service=summary.length?summary.slice(0,4).map(x=>x.item+' · '+x.day+' ('+x.basis+')').join('. ')+'.':
      'No maintenance schedule yet. Add equipment with a service interval in Home care.';
    const generic=health.overdue+' services due. '+dates.filter(x=>x.service&&x.days>0&&x.days<=30).length+' upcoming within 30 days.';
    const sample=!imported&&(!state.household||hm.sample),reading=readings().samples.at(-1),v=reading?.values;
    const details=v&&valid(Date.parse(reading.at))&&!reading.stale?Object.keys(metrics).map(k=>{
      const [name,unit,low,high]=metrics[k];
      return bound(v[k],low,high)?name+' '+format(v[k])+' '+unit:null;
    }).filter(Boolean):[];
    const source=sample?'Simulated':imported?'File':current?'Meter':'Historical';
    const energy=details.length?source+' readings at '+dated(reading.at)+'. '+details.join(', ')+'.':'No recent meter values to summarize.';
    const fuel=globalThis.RavenPlanner?.reminders?.(state.planner,localDay()).map(item=>item.text).join(' ')||'No fuel reminders.';
    return {health:currentStatus+score,service,generic,energy,dates,fuel,plan:globalThis.RavenPlanner?.summary()||'No planner notes.'};
  }
  function briefing(c,k,data,privateLabels=true){
    return c[k].map(t=>!privateLabels&&t==='service'?data.generic:!privateLabels&&t==='plan'?data.fuel:data[t]).filter(Boolean).join(' ');
  }
  function answer(q){
    if(typeof q!=='string'||q.length>500||/^(?:switch|turn|set|start|stop|open|run|schedule|activate|cancel|unlock)\b/i.test(q.trim()))return null;
    if(!/\b(morning briefing|evening briefing|home health|house health|health score|service due|maintenance|warrant(?:y|ies)|what needs service)\b/i.test(q))return null;
    const c=clean(state.caretaker),data=status(c);
    if(/\b(morning|evening) briefing\b/i.test(q))return briefing(c,/morning/i.test(q)?'morning':'evening',data);
    if(/\bhealth\b/i.test(q))return data.health+' One check per current availability flag and scheduled service. This does not assess safety.';
    if(/warrant/i.test(q))return data.dates.filter(x=>!x.service).slice(0,5).map(x=>x.item+' · warranty end '+x.day).join('. ')||'No warranty dates on file.';
    return c.records.some(r=>dueDate(r))?data.service:null;
  }

  // Optional AI never receives notes, names, credentials, locations or files.
  // Only an already-installed browser engine is eligible. No network fallback.
  async function summarize(engine,facts,signal){
    if(!engine?.availability||!engine.create)return null;
    const options={expectedInputs:[{type:'text',languages:['en']}],expectedOutputs:[{type:'text',languages:['en']}]};
    let session;
    try{
      if(await engine.availability(options)!=='available'||signal.aborted)return null;
      session=await engine.create({...options,signal});
      const result=await session.prompt('Summarize these household observations in two English sentences. Preserve the source and uncertainty. Use only these facts and never suggest device operations. '+facts.slice(0,2000),{signal});
      return signal.aborted?null:text(result,800)||null;
    }catch{return null}
    finally{session?.destroy?.()}
  }

  const fileTypes={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};
  function allowedFile(type,bytes){
    const prefix=type==='application/pdf'?[37,80,68,70,45]:type==='image/jpeg'?[255,216,255]:
      type==='image/png'?[137,80,78,71,13,10,26,10]:null;
    return !!prefix&&prefix.every((v,i)=>bytes?.[i]===v);
  }
  // Files have a dedicated profile store, never a data URL or a preview.
  // Restore copies metadata only and cannot refer to another home's files.
  function files(mode,fn){
    const scope=sourceScope();
    return new Promise((resolve,reject)=>{
      if(!globalThis.indexedDB)return reject(Error('Local document storage unavailable.'));
      const request=indexedDB.open(scope,1);
      request.onupgradeneeded=()=>request.result.createObjectStore('docs',{keyPath:'id'});
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result;
        try{
          if(scope!==sourceScope())throw Error('Profile changed.');
          const tx=db.transaction('docs',mode),result=fn(tx.objectStore('docs'));
          tx.oncomplete=()=>resolve(result.result);
          tx.onabort=()=>reject(tx.error||Error('Local document storage unavailable.'));
        }catch(e){reject(e)}
        finally{db.close()}
      };
    });
  }
  async function eraseFiles(){
    if(!globalThis.indexedDB)return;
    const name=sourceScope();
    await new Promise((resolve,reject)=>{
      const req=indexedDB.deleteDatabase(name);
      req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(Error('Close other RAVEN windows and try again.'));
    });
  }
  const tabs={brief:'Briefings',records:'Records',files:'Files',rules:'Simulator'};
  const button=(k='brief',current)=>'<button type="button" class="secondary" data-care="'+k+'"'+
    (k===current?' aria-pressed="true"':'')+'>'+(current?tabs[k]:'Home care')+'</button>';
  const cmd=(key,label)=>'<button type="button" class="link" data-do="'+key+'">'+label+'</button>';
  function confirmRemoval(btn){
    if(btn.dataset.armed==='yes')return true;
    btn.dataset.armed='yes';btn.textContent='Confirm removal';return false;
  }
  function open(k='brief'){
    if(!Object.hasOwn(tabs,k))return;
    showModal('plDialog','Home care','<div class="plButtons">'+Object.keys(tabs).map(x=>button(x,k)).join('')+
      '</div><div id="careBody"></div>');
    modal.scrollTop=0;modal.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    const body=modal.querySelector('#careBody'),c=clean(state.caretaker);
    if(k==='brief')showBrief(body,c);
    if(k==='records')showRecords(body,c);
    if(k==='rules')showRules(body,c);
    if(k==='files')showFiles(body);
  }
  function save(c,k){
    const before=state.caretaker;
    state.caretaker=clean(c);
    if(!persist()){state.caretaker=before;toast('Storage unavailable. Free space and try again.');return}
    render();open(k);toast('Saved to this home.');
  }
  function showBrief(body,c){
    const info=status(c);
    body.innerHTML='<section><h3>Home health</h3><p class="plMetric">'+esc(info.health)+'</p>'+
      '<small>One point for each available device and each service still in date. Missing availability flags are skipped. This checklist does not assess safety.</small></section>'+
      '<section><h3>Your next reminders</h3>'+info.dates.filter(x=>x.service||x.days>=0).slice(0,5).map(d=>'<div class="plRow"><span>'+esc(d.item)+
      '<small>'+esc(d.basis)+'</small></span><b class="'+(d.days<=14?'plFlag':'')+'">'+d.day+'</b></div>').join('')+
      '<div class="plButtons">'+button('records','brief')+'</div></section>'+
      '<form>'+Object.keys(choices).map(k=>'<section><h3>'+ (k==='morning'?'Morning':'Evening')+' briefing</h3>'+
        '<p>'+esc(briefing(c,k,info))+'</p><div class="plFields">'+Object.keys(topics).map(t=>'<label class="plCheck"><input type="checkbox" name="'+
        k+'" value="'+t+'" '+(c[k].includes(t)?'checked':'')+'>'+topics[t]+'</label>').join('')+'</div></section>').join('')+
        '<button class="primary" type="submit">Save briefings</button><p>Ask RAVEN for a “morning briefing” or an “evening briefing” at any time.</p></form>'+
      '<section><h3>Optional on-device summary</h3><small>Uses an installed browser model with meter, planning and service totals only. Verify generated text against the readings. No files or record names are sent to the model.</small>'+
      '<div class="plButtons">'+cmd('morning','Summarize morning')+cmd('evening','Summarize evening')+'</div><p role="status"></p></section>';
    body.querySelector('form').onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      const f=new FormData(e.currentTarget);
      if(Object.keys(choices).some(k=>!f.has(k)))return toast('Keep a topic in each briefing.');
      for(const k of Object.keys(choices))c[k]=f.getAll(k);
      save(c,'brief');
    };
    for(const b of body.querySelectorAll('[data-do]'))b.onclick=async()=>{
      const output=body.querySelector('[role=status]'),buttons=body.querySelectorAll('[data-do]');
      for(const item of buttons)item.disabled=true;
      const control=new AbortController(),timer=setTimeout(()=>control.abort(),30000);
      const stop=()=>control.abort();
      modal.addEventListener('close',stop,{once:true});
      const facts=briefing(c,b.dataset.do,info,false);
      output.textContent='Checking for an installed model…';
      try{
        const result=await summarize(globalThis.LanguageModel,facts,control.signal);
        output.textContent=result?'On-device AI · '+result:'Model unavailable. Local briefing · '+facts;
      }finally{
        clearTimeout(timer);modal.removeEventListener('close',stop);
        for(const item of buttons)item.disabled=false;
      }
    };
  }

  function showRecords(body,c){
    const today=localDay();
    body.innerHTML='<section><h3>Property records</h3><small>Store up to 100 entries with this profile. Anyone using the profile can see them. Keep passwords and access codes out of notes.</small>'+
      '<div class="buttons"><button type="button" class="primary" data-add>Add a record</button></div><div id="careEdit"></div></section>'+
      c.records.map((r,i)=>{
        const due=dueDate(r);
        return '<details data-index="'+i+'"><summary>'+esc(r.name)+' · '+kinds[r.kind]+
          (due?' <small class="'+(due.day<=today?'plFlag':'')+'">Service by '+due.day+' · '+due.basis+'</small>':'')+'</summary>'+
          (r.when?'<p>Recorded date · '+r.when+'</p>':'')+(r.serial?'<p>Reference · '+esc(r.serial)+'</p>':'')+
          (r.warranty?'<p>Warranty ends · '+r.warranty+'</p>':'')+(r.baseline?'<p>Service baseline · '+r.baseline+'</p>':'')+
          (r.history.length?'<p>Service history · '+esc(r.history.join(', '))+'</p>':'')+
          (r.note?'<p class="plNote">'+esc(r.note)+'</p>':'')+'<div class="plButtons">'+cmd('edit','Edit')+
          (r.baseline&&r.baseline<today?cmd('complete','Serviced today'):'')+cmd('remove','Remove')+'</div></details>';
      }).join('');
    const edit=body.querySelector('#careEdit');
    function editor(i){
      if(i<0&&c.records.length>=100)return toast('This home already has 100 records.');
      const r=c.records[i]||{};
      const input=(k,title,type='text',attributes='')=>'<label>'+title+'<input name="'+k+'" type="'+type+'" value="'+esc(r[k]??'')+'" '+attributes+'></label>';
      const calendar=(k,title,max='2099-12-31')=>input(k,title,'date','min="2000-01-01" max="'+max+'"');
      edit.innerHTML='<form autocomplete="off"><div class="plFields">'+input('name','Name','text','required maxlength="64"')+
        '<label>Category<select name="kind">'+Object.keys(kinds).map(k=>'<option value="'+k+'" '+(r.kind===k?'selected':'')+'>'+kinds[k]+'</option>').join('')+
        '</select></label>'+calendar('when','Purchase or work date',today)+calendar('warranty','Warranty ends')+
        input('serial','Serial or reference','text','maxlength="80"')+'<label class="plWide">Notes<input name="note" maxlength="600" value="'+esc(r.note||'')+'"></label></div>'+
        '<h3>Service reminder</h3><small>Set a date and interval, a runtime estimate, or both. When both apply, the earlier date wins.</small><div class="plFields">'+
        calendar('baseline','Last service or installation',today)+input('interval','Service every (months)','number','min="1" max="600" step="1"')+
        input('hours','Hours run since last service','number','min="0.01" max="10000000" step="any"')+
        input('limit','Service after (hours)','number','min="0.01" max="10000000" step="any"')+calendar('observed','Runtime reading date',today)+'</div>'+
        '<small>Runtime projection assumes steady use since the service date. Follow the equipment manual for actual service limits.</small>'+
        '<div class="buttons"><button type="submit" class="primary">Save record</button>'+cmd('cancel','Cancel')+'</div><p role="status" class="plFlag"></p></form>';
      const form=edit.querySelector('form'),status=edit.querySelector('[role=status]');
      form.elements.namedItem('name').focus();edit.scrollIntoView({block:'nearest'});
      form.querySelector('[data-do=cancel]').onclick=()=>edit.replaceChildren();
      form.onsubmit=e=>{
        e.preventDefault();e.stopPropagation();
        const raw=Object.fromEntries(new FormData(form));
        for(const k of ['hours','limit','interval'])raw[k]=Number(raw[k]);
        const out=record({...raw,history:r.history});
        if(!out){status.textContent='Enter a name for this record.';return}
        if(out.baseline&&!out.observed&&!out.interval&&!raw.hours&&!raw.limit&&!raw.observed){
          status.textContent='Enter a service interval or add a runtime estimate.';return;
        }
        if(raw.interval&&!out.baseline){status.textContent='Enter the last service date.';return}
        if((raw.hours||raw.limit||raw.observed)&&(!out.observed||raw.hours>24*(Date.parse(raw.observed)-Date.parse(raw.baseline))/D||!dueDate({...out,interval:0}))){
          status.textContent='Add a service date, later runtime reading, hours run and threshold. Check that the hours fit the elapsed days.';return;
        }
        if(i<0)c.records.unshift(out);else c.records[i]=out;
        save(c,'records');
      };
    }
    body.querySelector('[data-add]').onclick=()=>editor(-1);
    for(const row of body.querySelectorAll('details')){
      const i=+row.dataset.index,r=c.records[i];
      for(const b of row.querySelectorAll('[data-do]'))b.onclick=()=>{
        if(b.dataset.do==='edit')return editor(i);
        if(b.dataset.do==='remove'){
          if(!confirmRemoval(b))return;
          c.records.splice(i,1);
        }else{
          if(!b.dataset.armed){b.dataset.armed='yes';b.textContent='Confirm service and reset runtime';return}
          r.history=[r.baseline,...r.history].slice(0,20);
          r.baseline=today;delete r.observed;delete r.hours;delete r.limit;
        }
        save(c,'records');
      };
    }
  }

  async function showFiles(body){
    body.innerHTML='<section><h3>Property documents</h3><p>Keep receipts, manuals or plans on this device. Choose a PDF, PNG or JPEG up to 12 MB.</p>'+
      '<small>Anyone using this profile can download the files. Documents are separate from encrypted backups. Removing the profile clears its files. Keep originals elsewhere.</small>'+
      '<form><div class="plFields"><label class="plWide">Document<input type="file" accept="image/png,image/jpeg,application/pdf" required></label></div>'+
      '<button class="primary" type="submit">Store on this device</button></form><p role="status"></p><div id="careFiles"></div></section>';
    const list=body.querySelector('#careFiles'),status=body.querySelector('[role=status]'),form=body.querySelector('form');
    const scope=sourceScope();
    const available=()=>body.isConnected&&scope===sourceScope();
    const fail=()=>{status.textContent='Document storage unavailable. Check this device’s free space and storage permission.'};
    const safe=async file=>file&&file.size>0&&file.size<=12*1024*1024&&
      allowedFile(file.type,new Uint8Array(await file.slice(0,8).arrayBuffer()));
    async function draw(){
      if(!available())return;
      const rows=await files('readonly',s=>s.getAll());
      if(!available())return;
      rows.sort((a,b)=>b.at-a.at);
      list.innerHTML=rows.map((r,i)=>'<div class="plRow" data-i="'+i+'"><span>'+esc(text(r.name,100))+
        '<small>'+format(r.file.size/1024)+' KB</small></span><div class="plButtons">'+cmd('download','Download')+cmd('remove','Remove')+'</div></div>').join('');
      for(const el of list.querySelectorAll('[data-i]')){
        const r=rows[+el.dataset.i];
        el.querySelector('[data-do=download]').onclick=async()=>{
          if(!await safe(r.file)||!available()){status.textContent='This file cannot be downloaded.';return}
          const a=document.createElement('a');
          // Never navigate to an attachment. Use an inert download and fixed extension.
          a.href=URL.createObjectURL(new Blob([r.file],{type:'application/octet-stream'}));
          a.download='RAVEN-'+text(r.name,90).replace(/\.[^.]+$/,'').replace(/[^a-zA-Z0-9_-]+/g,'-')+'.'+fileTypes[r.file.type];
          a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        };
        el.querySelector('[data-do=remove]').onclick=async e=>{
          if(!confirmRemoval(e.currentTarget)||!available())return;
          try{await files('readwrite',s=>s.delete(r.id));status.textContent='Removed from this profile.';await draw()}catch{fail()}
        };
      }
    }
    form.onsubmit=async e=>{
      e.preventDefault();e.stopPropagation();
      const f=form.querySelector('input').files[0],saveFile=form.querySelector('button');
      if(!f||saveFile.disabled)return;
      saveFile.disabled=true;
      try{
        if(!await safe(f)){status.textContent='Choose a PDF, JPEG or PNG up to 12 MB.';return}
        if(!available())return;
        await files('readwrite',s=>s.add({id:RavenSuite.makeId(),at:Date.now(),name:text(f.name,100),file:f.slice(0,f.size,f.type)}));
        form.reset();status.textContent='Saved locally.';await draw();
      }catch{fail()}
      finally{saveFile.disabled=false}
    };
    try{await draw()}catch{fail()}
  }
  function showRules(body,c){
    const options=(set)=>Object.keys(set).map(k=>'<option value="'+k+'">'+(Array.isArray(set[k])?set[k][0]+' ('+set[k][1]+')':set[k])+'</option>').join('');
    const describe=r=>metrics[r.metric][0]+' '+r.direction+' '+r.limit+' '+metrics[r.metric][1]+' for '+r.minutes+' min · '+tasks[r.task];
    body.innerHTML='<section><h3>Preview a routine</h3><p>Test conditions against meter history. Saved rules run only when you simulate them. No devices, notifications or schedules are changed.</p>'+
      '<form><div class="plFields"><label>When<select name="metric">'+options(metrics)+'</select></label>'+
      '<label>Is<select name="direction"><option value="above">Above</option><option value="below">Below</option></select></label>'+
      '<label>Threshold<input type="number" step="any" name="limit" required></label>'+
      '<label>For at least (minutes)<input type="number" name="minutes" min="0" max="180" required value="15"></label>'+
      '<label class="plWide">Then preview<select name="task">'+options(tasks)+'</select></label></div>'+
      '<small>Positive grid values mean import. Exports are negative. A gap longer than ten minutes or missing readings reset the timer.</small>'+
      '<div class="buttons"><button type="submit" class="primary" value="run">Simulate</button><button type="submit" class="secondary" value="save">Save rule</button></div></form>'+
      '<p class="plMetric" role="status">Results appear here.</p></section>'+
      c.rules.map((r,i)=>'<div class="plRow" data-i="'+i+'"><span>'+esc(describe(r))+'</span><div class="plButtons">'+cmd('load','Load')+
        cmd('remove','Remove')+'</div></div>').join('');
    const form=body.querySelector('form'),out=body.querySelector('[role=status]'),f=form.elements;
    let version=0;
    f.metric.onchange=()=>{
      const [, ,lo,hi]=metrics[f.metric.value];
      f.limit.min=lo;f.limit.max=hi;
    };
    f.metric.onchange();
    form.oninput=()=>{version++;out.textContent='Simulate to test the current rule.'};
    form.onsubmit=async e=>{
      e.preventDefault();e.stopPropagation();
      const r=rule({metric:f.metric.value,limit:f.limit.valueAsNumber,minutes:f.minutes.valueAsNumber,direction:f.direction.value,task:f.task.value});
      if(!r)return;
      if(e.submitter?.value==='save'){
        if(c.rules.length>=20){out.textContent='Remove an old rule to keep up to 20.';return}
        if(c.rules.some(x=>describe(x)===describe(r))){out.textContent='This rule is already saved.';return}
        c.rules.unshift(r);save(c,'rules');return;
      }
      const generation=++version;
      const demo=!imported&&(!state.household||hm.sample),file=!!imported;
      let rows=[],source='Local meter archive';
      out.textContent='Reviewing readings…';
      try{
        if(!file&&!demo&&globalThis.RavenContinuity)rows=await RavenContinuity.read(7);
        if(!out.isConnected||generation!==version)return;
        if(!rows.length){rows=readings().samples;source=file?'Imported readings':demo?'Simulated meters':'Current session'}
        const result=simulate(r,rows);
        out.textContent=source+' · '+(result.eligible?result.eligible+' valid readings. “'+tasks[r.task]+'” would trigger '+
          result.count+' time'+(result.count===1?'':'s')+'.'+(result.count?' Latest matches · '+result.times.map(dated).join(', ')+'.':''):
          'No usable readings for this meter.')+' No actions taken.';
      }catch{out.textContent='Meter history unavailable. Reopen this panel to try again.'}
    };
    for(const item of body.querySelectorAll('[data-i]')){
      const i=+item.dataset.i;
      item.querySelector('[data-do=load]').onclick=()=>{
        for(const [k,v] of Object.entries(c.rules[i]))f[k].value=v;
        f.metric.onchange();form.oninput();f.metric.focus();form.scrollIntoView({block:'nearest'});
      };
      item.querySelector('[data-do=remove]').onclick=e=>{
        if(!confirmRemoval(e.currentTarget))return;
        c.rules.splice(i,1);save(c,'rules');
      };
    }
  }
  if(typeof document!=='undefined')document.addEventListener('click',e=>{
    const b=e.target.closest('button[data-care]');if(b)open(b.dataset.care);
  });
  return {button,open,clean,answer,eraseFiles,dueDate,agenda,checks,simulate,briefing,summarize,allowedFile};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenCaretaker;
