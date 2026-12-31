'use strict';
globalThis.RavenReadiness=(()=>{
  // Report only a small, deliberately anonymous checklist. Never dump a profile.
  const version='2.5.0 preview';
  function report(x){
    const checks={
      household:x.household===true,property:x.property===true,location:x.location===true,
      hub:!!(x.connected&&!x.sample&&!x.imported&&!x.error),
      reading:false,archive:x.archive===true,backup:x.crypto===true,storage:x.storage===true
    };
    checks.reading=checks.hub&&Number.isFinite(x.age)&&x.age>=-5000&&x.age<90000&&x.reading===true;
    return {version,mode:x.imported?'file':x.sample?'sample':checks.hub?'connected':'offline',checks};
  }
  function status(){
    let design=false,archive=false,storage=false;
    try{
      design=!!localStorage.getItem(RavenSuite.key('capture'));
      archive=localStorage.getItem(RavenSuite.key('meter-archive-v1'))==='yes';
      storage=!!localStorage.getItem(profileStore)&&!!globalThis.indexedDB;
    }catch{}
    return report({household:state.household,property:!!residence||design||!!images.residence||!!images.satellite,
      location:!!state.weatherLocation,connected:!!hm.session,sample:hm.sample,imported:!!imported,error:!!hm.error,
      reading:Object.values(hm.samples.at(-1)?.values||{}).some(Number.isFinite),age:Date.now()-new Date(hm.at).getTime(),
      crypto:!!globalThis.crypto?.subtle,archive,storage});
  }
  function panelHTML(){
    const data=status(),c=data.checks;
    const rows=[
      ['household','Household',c.household?'Set up':'Demo','suite:homes','Manage homes'],
      ['property','Property',c.property?'Personalized':'Sample views','suite:design','Design house'],
      ['location','Weather',c.location?'Location set':'Choose a town','weather-location','Set location'],
      ['hub','Hardware',({sample:'Sample meters',file:'File view',connected:'Connected',offline:'Disconnected'})[data.mode],
        c.hub||data.mode!=='offline'?'nav:devices':'hardware',c.hub||data.mode!=='offline'?'Review devices':'Connect hardware'],
      ['reading','Meter data',c.reading?'Fresh':'No fresh reading','nav:devices','Check meters'],
      ['archive','Meter archive',c.archive?'Enabled':'Optional · off','nav:energy','View energy'],
      ['backup','Encrypted exports',c.backup?'Available':'Unavailable','suite:backup','Backup and restore'],
      ['storage','Profile storage',c.storage?'Saved locally':'Not verified','suite:homes','Review profile']
    ];
    return panel(heading('Setup and diagnostics',badge(version))+
      '<p>Open any check to review it. Sample data and imported files never count as a live connection.</p>'+
      '<div class="readyChecks">'+rows.map(([key,label,description,id,go])=>'<div class="readyRow"><span class="'+(c[key]?'readyOK':'')+'"><b>'+label+'</b><small>'+description+'</small></span>'+
        action(id,go,'link')+'</div>').join('')+'</div>'+
      '<div class="buttons"><button class="secondary" type="button" data-readiness>View diagnostic report</button></div>','readyBox');
  }
  function open(){
    const body=JSON.stringify(status(),null,2);
    showModal('suiteDialog','Diagnostic report','<p>Review before sharing. Only the version, connection mode and setup checks are included.</p>'+
      '<pre class="readyBody">'+esc(body)+'</pre><button type="button" class="primary" data-save-report>Save report</button>');
    modal.querySelector('[data-save-report]').onclick=()=>{
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([body],{type:'application/json'}));
      a.download='RAVEN-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    };
  }
  if(typeof document!=='undefined')document.addEventListener('click',e=>{if(e.target.closest('[data-readiness]'))open()});
  if(typeof module!=='undefined'&&module.exports)module.exports={report};
  return {panel:panelHTML};
})();
