'use strict';
// A versioned, authenticated file. Reconstruct only allowed settings and images.
// Never serialize live sessions, credentials, meter identifiers or camera video.
globalThis.RavenVault=(()=>{
  const magic='RAVEN01\n',limit=40*1024*1024;
  const bytes=text=>new TextEncoder().encode(text),label=v=>typeof v==='string'?v.trim().slice(0,120):'';
  const bounded=(n,l,h)=>Number.isFinite(n)&&n>=l&&n<=h;
  const derive=async(secret,salt,usage)=>{
    const material=await crypto.subtle.importKey('raw',bytes(secret),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,
      {name:'AES-GCM',length:256},false,[usage]);
  };
  async function seal(data,secret){
    if(typeof secret!=='string'||secret.trim().length<12)throw Error('Use a passphrase of at least 12 characters.');
    const payload=bytes(JSON.stringify(data));
    if(payload.length>limit-52)throw Error('Backup too large. Try without photos.');
    const header=crypto.getRandomValues(new Uint8Array(36));header.set(bytes(magic));
    const key=await derive(secret,header.slice(8,24),'encrypt');
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv:header.slice(24),additionalData:header},key,payload);
    const out=new Uint8Array(header.length+encrypted.byteLength);out.set(header);out.set(new Uint8Array(encrypted),36);
    return out;
  }
  async function unseal(buffer,secret){
    const data=new Uint8Array(buffer);
    if(data.length<54||data.length>limit||new TextDecoder().decode(data.slice(0,8))!==magic)throw Error('Choose a supported RAVEN backup.');
    try{
      const k=await derive(secret,data.slice(8,24),'decrypt');
      const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(24,36),additionalData:data.slice(0,36)},k,data.subarray(36));
      return JSON.parse(new TextDecoder().decode(plain));
    }catch{throw Error('Wrong passphrase or damaged backup. No changes were made.')}
  }
  function clean(source){
    if(!label(source?.name))throw Error('This backup has no home name.');
    const s={name:label(source.name).slice(0,48),location:label(source.location),weatherLocation:null,
      started:true,household:true,view:source.view==='satellite'?'satellite':'residence',positions:{},
      design:source.design!==false,markers:source.markers!==false,flow:source.flow!==false,log:[],bindings:{},routines:[],layouts:{}};
    const p=source.weatherLocation;
    if(p&&label(p.name)&&bounded(p.latitude,-90,90)&&bounded(p.longitude,-180,180)){
      s.weatherLocation={name:label(p.name),latitude:+p.latitude.toFixed(2),longitude:+p.longitude.toFixed(2)};
      s.location=label(p.name);
    }
    for(const k of ['residence','satellite']){
      const points=source.positions?.[k];
      if(Array.isArray(points)&&[4,5].includes(points.length)&&points.every(pt=>Array.isArray(pt)&&pt.length===2&&pt.every(n=>bounded(n,0,100))))
        s.positions[k]=points.map(([x,y])=>[x,y]);
    }
    for(const k of ['profile','meters','demo'])s.layouts[k]=RavenSuite.cleanLayout(source.layouts?.[k]);
    const t=source.tariff;
    if(t&&['EUR','GBP','USD','CAD','AUD','CHF'].includes(t.currency)&&[t.buy,t.sell].every(r=>bounded(r,0,999999)))
      s.tariff={buy:t.buy,sell:t.sell,currency:t.currency};
    if(globalThis.RavenPlanner)s.planner=RavenPlanner.sanitize(source.planner);
  if(globalThis.RavenCaretaker&&source.caretaker)s.caretaker=RavenCaretaker.clean(source.caretaker);
  if(globalThis.RavenPowerLab&&source.powerLab)s.powerLab=RavenPowerLab.clean(source.powerLab);
    return s;
  }
  function photoString(blob){
    return new Promise((resolve,reject)=>{
      const r=new FileReader();r.onerror=()=>reject(Error('Photo could not be read.'));
      r.onload=()=>resolve(r.result);r.readAsDataURL(blob);
    });
  }
  async function image(uri){
    if(typeof uri!=='string'||uri.length>16000100||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(uri))throw Error('Unsupported backup image.');
    const b=atob(uri.split(',')[1]),type=uri.slice(5,uri.indexOf(';'));
    if(b.length>12000000)throw Error('A photo is over 12 MB.');
    const blob=new Blob([Uint8Array.from(b,c=>c.charCodeAt(0))],{type});
    const img=new Image(),url=URL.createObjectURL(blob);
    try{img.src=url;await img.decode();if(!img.width||img.width*img.height>64000000)throw Error('Photo resolution too high.')}
    finally{URL.revokeObjectURL(url)}
    return blob;
  }
  async function backup(include){
    const body={format:1,profile:clean(state),photos:{}};
    if(include){
      for(const name of ['residence','satellite']){
        const blob=await photoDb('get',name);
        if(blob)body.photos[name]=await photoString(blob);
      }
      const capture=localStorage.getItem(RavenSuite.key('capture'));
      if(capture&&globalThis.RavenCapture?.valid(JSON.parse(capture)))body.design=JSON.parse(capture);
    }
    return body;
  }
  async function inspect(data){
    if(data?.format!==1)throw Error('Unsupported backup version.');
    const info={profile:clean(data.profile),photos:{}};
    for(const name of ['residence','satellite'])if(data.photos?.[name])info.photos[name]=await image(data.photos[name]);
    if(data.design){
      if(!globalThis.RavenCapture?.valid(data.design))throw Error('Unsupported 3D design. Update RAVEN and try again.');
      info.design=data.design;
    }
    return info;
  }
  async function install(data){
    const id=RavenSuite.makeId(),store=RavenSuite.store(id),db='raven-home-v2-images-'+id;
    if(localStorage.getItem(store)||localStorage.getItem(store+':capture'))throw Error('Try creating another profile.');
    try{
      for(const [k,blob] of Object.entries(data.photos))await photoDb('put',k,blob,db);
      if(data.design)localStorage.setItem(store+':capture',JSON.stringify(data.design));
      localStorage.setItem(store,JSON.stringify(data.profile));
    }catch{
      localStorage.removeItem(store+':capture');
      if(globalThis.indexedDB)indexedDB.deleteDatabase(db);
      throw Error('Could not save this home. Check available storage.');
    }
    return id;
  }
  function open(){
    if(!globalThis.crypto?.subtle)return showModal('suiteDialog','Backup and restore','<p>Open RAVEN on localhost or HTTPS to use encrypted backups.</p>');
    showModal('suiteDialog','Backup and restore',
      '<p>Move your home name, weather location, layout, markers, energy settings, manual logs, forecasts, routines and property records. Photos and 3D designs are optional. Hub keys, device assignments, live readings, attached documents, private built-in models and original videos stay behind.</p>'+
      '<form class="hmForm" id="rvSafe"><label>Passphrase · at least 12 characters<input type="password" maxlength="256" minlength="12" required autocomplete="off"></label>'+
      '<small>Keep this passphrase safe. It cannot be recovered. The backup file is encrypted. Active settings stay in normal browser storage.</small>'+
      (state.started?'<label class="rvInclude"><input type="checkbox"> Include saved photos and 3D design</label><button type="button" class="primary" data-save>Download encrypted backup</button>':'')+
      '<label>Restore a backup<input type="file" accept=".raven,application/octet-stream"></label>'+
      '<button class="secondary" type="button" data-load>Preview backup</button><small role="status"></small></form>');
    const form=$('#rvSafe'),pass=form.querySelector('input[type=password]'),note=form.querySelector('[role=status]');
    async function run(btn,fn){
      if(!pass.reportValidity()||form.dataset.busy)return;
      form.dataset.busy='1';btn.disabled=true;note.textContent='Working on this device…';
      try{await fn()}catch(err){note.textContent=err.message||'Unable to process this backup.'}
      finally{pass.value='';delete form.dataset.busy;btn.disabled=false}
    }
    const save=form.querySelector('[data-save]'),load=form.querySelector('[data-load]');
    if(save)save.onclick=()=>run(save,async()=>{
      const file=await seal(await backup(form.querySelector('[type=checkbox]').checked),pass.value);
      if(!form.isConnected)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([file],{type:'application/octet-stream'}));
      link.download='RAVEN-'+new Date().toISOString().slice(0,10)+'.raven';link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      note.textContent='Backup created. Check your downloads before leaving this device.';
    });
    load.onclick=()=>run(load,async()=>{
      const file=form.querySelector('input[type=file]').files[0];
      if(!file||file.size>limit)throw Error('Choose a .raven backup up to 40 MB.');
      const data=await inspect(await unseal(await file.arrayBuffer(),pass.value));
      if(!form.isConnected)return;
      showModal('suiteDialog','Restore as a new home','<p><b>'+esc(data.profile.name)+'</b> · '+Object.keys(data.photos).length+' photos'+(data.design?' · 3D design':'')+'</p>'+
        '<p>A new profile will open in this tab. The current home stays unchanged. Anyone using this browser profile can see the restored home and its photos. Reconnect your equipment after restoring.'+
        (data.profile.weatherLocation?' Weather will use the saved town coordinates.':'')+'</p><div class="buttons">'+
        '<button type="button" class="primary" id="rvRestore">Restore new home</button>'+action('close','Cancel','secondary')+'</div>');
      const restore=$('#rvRestore');
      restore.onclick=async()=>{
        restore.disabled=true;
        try{await RavenSuite.switchHome(await install(data))}catch(err){problem(err)}
      };
    });
  }
  return {open,seal,unseal,clean,inspect,install,backup};
})();

