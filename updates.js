'use strict';
// Hosted public edition only. This UI cannot install a URL supplied by a
// page, download arbitrary scripts or rewrite the user's stored profile.
globalThis.RavenUpdates=(()=>{
  let reg,info={},notice='',confirming='',busy=false,reload=false;
  function send(worker,type){
    return new Promise((resolve,reject)=>{
      if(!worker)return reject(Error('No active worker'));
      const channel=new MessageChannel();
      const done=result=>{
        clearTimeout(timeout);channel.port1.close();
        if(result?.ok)resolve(result);else reject(Error('Version unavailable'));
      };
      const timeout=setTimeout(()=>done(null),8000);
      channel.port1.onmessage=event=>done(event.data);
      worker.postMessage({type:'raven:'+type,expected:info.expected},[channel.port2]);
    });
  }
  function body(){
    const btn=(id,label,style='secondary')=>'<button type="button" class="'+style+'" data-raven-update="'+id+'" '+(busy?'disabled':'')+'>'+label+'</button>';
    const version=info.version?'Version '+esc(info.version)+(info.restored?' · restored':''):'Hosted app';
    const backup=info.backup?(info.restored?'Return to ':'Restore ')+esc(info.backup):'';
    const available=!!reg?.waiting;
    const label=confirming==='restore'?backup:'Install update';
    return '<p>'+version+'</p><small role="status">'+esc(notice||(available?'An update is ready. Save open work before reloading.':'Only public app files are cached. Your saved settings stay on this device.'))+'</small>'+
      (confirming?'<p>'+label+' and reload this tab? Unsaved edits and temporary readings will be lost. Other tabs will use the selected version on reload.</p>'+
        '<div class="buttons">'+btn('cancel','Cancel')+btn('confirm','Confirm and reload','primary')+'</div>':
        '<div class="buttons">'+(available?btn('apply','Install update','primary'):'')+btn('check','Check for updates')+(backup?btn('restore',backup):'')+'</div>');
  }
  function paint(){
    const el=document.getElementById('rvUpdate');
    if(el)el.innerHTML=body();
  }
  function drawPanel(){
    if(!reg)return '';
    return panel(heading('App updates')+'<div id="rvUpdate">'+body()+'</div>');
  }
  async function refresh(){
    if(!reg?.active)return;
    try{info=await send(reg.active,'status')}catch{info={}}
    paint();
  }
  function watch(worker){
    if(!worker)return;
    worker.addEventListener('statechange',()=>{
      if(worker.state==='installed'&&navigator.serviceWorker.controller){
        notice='Update downloaded. Review it in Settings or close all app tabs to use it on your next visit.';
        if(typeof toast==='function')toast('Update ready in Settings');
      }
      if(worker.state==='redundant'&&!reg.waiting)notice='The update did not install. The current version is still available.';
      if(worker.state==='activated')refresh();
      paint();
    });
  }
  async function click(e){
    const button=e.target.closest?.('#rvUpdate [data-raven-update]');
    if(!button||busy)return;
    const op=button.dataset.ravenUpdate;
    if(op==='cancel'){confirming='';paint();return}
    if(op==='apply'||op==='restore'){confirming=op;paint();return}
    busy=true;notice='Checking app files…';paint();
    try{
      if(op==='check'){
        await reg.update();
        notice=reg.waiting?'An update is ready.':reg.installing?'Downloading the new version…':'No newer download found.';
        await refresh();
      }else if(op==='confirm'&&confirming){
        const restore=confirming==='restore';
        confirming='';
        reload=!restore;
        notice=restore?'Checking the backup…':'Installing the update…';paint();
        await send(restore?reg.active:reg.waiting,restore?'restore':'apply');
        if(restore)location.reload();
        else setTimeout(()=>{
          if(!reload)return;
          reload=false;notice='Reload to check the selected version.';paint();
        },10000);
      }
    }catch{
      reload=false;notice='Could not finish the request. Check your connection or try again later.';
      await refresh();
    }finally{busy=false;paint()}
  }
  function start(registration){
    if(!registration||reg||globalThis.RavenNative||globalThis.RavenHome)return;
    reg=registration;
    // A direct link to Settings can render before worker registration resolves.
    const slot=document.getElementById('rvUpdateSlot');
    if(slot?.tagName==='TEMPLATE')slot.outerHTML=drawPanel();
    document.addEventListener('click',click);
    reg.addEventListener('updatefound',()=>watch(reg.installing));
    watch(reg.installing);
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(reload){reload=false;location.reload();return}
      refresh();
    });
    if(reg.waiting&&typeof toast==='function')toast('Update ready in Settings');
    paint();refresh();
  }
  return Object.freeze({panel:drawPanel,start});
})();

