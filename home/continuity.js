'use strict';
// A separate archive for each profile. Nothing here participates in login.
// No profile export, diagnostic log, or shared package includes this database.
globalThis.RavenContinuity=(()=>{
  const day=86400000, retention=31;
  const fields=['solar','siteLoad','gridNet','garage','batterySOC','outdoor','hotWater','compressor'];
  const providers={homey:'Homey Pro',assistant:'Home Assistant'};
  const key=()=>profileStore+':meter-archive-v1';
  const runs=new WeakMap();
  let failed=false, writes=Promise.resolve();
  function consent(){
    try{return localStorage.getItem(key())==='yes'}catch{return false}
  }
  function real(hub){
    return !!(hub?.session&&!hub.sample&&!hub.error&&Object.hasOwn(providers,hub.provider)&&hub.hub);
  }
  function clean(values){
    const out={};
    for(const k of fields){
      const v=values?.[k];
      out[k]=Number.isFinite(v)&&Math.abs(v)<=1e9?v:null;
    }
    return out;
  }
  // Match a source across reconnections only when provider, hub, every
  // assigned channel and the direction of every reading still agree.
  async function fingerprint(hub){
    const bindings=fields.map(k=>{
      const b=hub.bindings?.[k];
      return b?.id?[b.id,!!b.reverse]:null;
    });
    const text=JSON.stringify([hub.provider,hub.hub,bindings]);
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  }
  function transact(name,mode,operation){
    return new Promise((resolve,reject)=>{
      const db=indexedDB.open(name,1);
      db.onupgradeneeded=()=>{
        const entries=db.result.createObjectStore('samples',{keyPath:['time','source']});
        entries.createIndex('bySource',['source','time']);
      };
      db.onerror=()=>reject(db.error);
      db.onsuccess=()=>{
        const handle=db.result;
        try{
          const tx=handle.transaction('samples',mode);
          const request=operation(tx.objectStore('samples'));
          tx.oncomplete=()=>resolve(request?.result);
          tx.onabort=()=>reject(tx.error||Error('Archive unavailable'));
        }catch(e){reject(e)}
        finally{handle.close()}
      };
    });
  }
  function expire(store,now=Date.now()){
    // Rows use a [time, source] composite key, so all earlier sources expire.
    store.delete(IDBKeyRange.upperBound([now-retention*day],true));
  }
  function warning(){
    if(!failed&&typeof toast==='function')toast('Meter archive unavailable. Check storage space or browser privacy settings.');
    failed=true;
  }
  function record(hub){
    if(!consent()||!real(hub))return;
    const latest=hub.samples.at(-1),time=Date.parse(latest?.at);
    if(!Number.isFinite(time)||time<Date.now()-retention*day||time>Date.now()+300000)return;
    const values=clean(latest.values);
    if(!Object.values(values).some(Number.isFinite))return;
    const run=runs.get(hub)||RavenSuite.makeId();
    runs.set(hub,run);
    const name=key(),provider=hub.provider;
    const source=fingerprint(hub).catch(()=>null);
    writes=writes.then(async()=>{
      const digest=await source;
      if(!digest)throw Error('Missing source fingerprint');
      if(name!==key()||!consent())return;
      await transact(name,'readwrite',store=>{
        if(!consent()||name!==key())return;
        expire(store);
        store.put({time,provider,values,run,source:digest});
      });
      failed=false;
    }).catch(warning);
    return writes;
  }

  // Never connect a graph or calculate costs across a restart or missed polls.
  function timeline(rows){
    let previous;
    const results=[];
    for(const row of rows){
      if(!Number.isFinite(row.time)||row.time<=previous?.time)continue;
      if(previous&&(row.run!==previous.run||row.source!==previous.source||row.time-previous.time>75000)){
        if(row.time-previous.time>1)results.push({at:new Date(previous.time+1).toISOString(),
          values:clean(),source:row.source,gap:true});
      }
      results.push({at:new Date(row.time).toISOString(),values:clean(row.values),source:row.source});
      previous=row;
    }
    return results;
  }
  async function latestSource(name,end){
    const cursor=await transact(name,'readonly',s=>s.openCursor(IDBKeyRange.upperBound([end+1]),'prev'));
    return cursor?.value?.source;
  }
  async function read(days=7){
    const name=key(),owner=hm;
    if(!consent()||owner.sample||owner.provider==='apple'&&owner.session||imported)return [];
    await writes;
    const end=Date.now(),start=end-day*Math.min(retention,Math.max(1,Number(days)||7));
    const source=owner.session?await fingerprint(owner):await latestSource(name,end);
    if(!source||!consent()||name!==key()||hm!==owner)return [];
    const rows=await transact(name,'readonly',s=>s.index('bySource').getAll(IDBKeyRange.bound([source,start],[source,end])));
    return consent()&&hm===owner&&name===key()&&!imported?timeline(rows):[];
  }
  async function clear(){
    const name=key();
    localStorage.removeItem(name);
    await writes;
    if(!globalThis.indexedDB)return;
    await new Promise((resolve,reject)=>{
      const request=indexedDB.deleteDatabase(name);
      request.onsuccess=()=>resolve();
      request.onerror=()=>reject(Error('Close other RAVEN windows and try clearing readings again.'));
    });
    failed=false;
  }
  async function enable(){
    const name=key();
    await transact(name,'readwrite',s=>expire(s));
    if(name!==key())return;
    localStorage.setItem(name,'yes');
    failed=false;
    await record(hm);
  }
  const button=(id,label,style='secondary')=>'<button type="button" class="'+style+'" data-archive="'+id+'">'+label+'</button>';
  function mount(){
    if(page!=='energy'||!state.household||imported)return;
    const target=$('#content .stack');
    if(!target||target.querySelector('.meterArchive'))return;
    const saved=consent();
    target.insertAdjacentHTML('beforeend',panel(heading('Meter archive',badge(failed?'Check storage':saved?'Enabled':'Off',failed?'demo':saved?'green':''))+
      '<p>Keep 31 days of Homey Pro and Home Assistant meter readings on this device. Anyone using this profile can review them. Sample, Apple Home and imported data stay out of the archive.</p>'+
      '<small>Recording requires an open app and a working hub connection. The archive is separate from backups.</small>'+
      '<div class="buttons">'+(saved?button('review','Replay readings','primary')+button('remove','Turn off and erase','link'):
        button('enable','Enable local history'))+'</div>','meterArchive'));
  }
  // A replay never replaces the live dashboard. Query just one local day at
  // a time, including on daylight-saving transitions.
  function bounds(offset,now=new Date()){
    const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()-offset);
    const next=new Date(midnight);
    next.setDate(next.getDate()+1);
    const to=Math.min(+now+1,+next);
    return [Math.min(to,Math.max(+midnight,+now-day*retention)),to];
  }
  async function replay(){
    const name=key(),now=new Date();
    const options=Array.from({length:retention+2},(_,i)=>{
      const [from,to]=bounds(i,now);
      if(from>=to)return '';
      return '<option value="'+i+'">'+(i===0?'Today':i===1?'Yesterday':esc(dateFmt.format(from)))+'</option>';
    }).join('');
    showModal('archiveDialog','Replay readings',
      '<p>Saved observations only. Drag to move between readings. Missing intervals stay blank.</p>'+
      '<div class="hmForm"><label>Day<select id="archiveDay">'+options+'</select></label>'+
      '<label hidden id="archiveFeedLabel">Connection and meter set<select id="archiveFeed"></select></label>'+
      '<label hidden id="archiveTime">Time<input type="range" min="0" step="1" id="archiveSlider"></label></div>'+
      '<div id="archiveData" role="status">Opening local readings…</div>');
    const select=$('#archiveDay'),feed=$('#archiveFeed'),slider=$('#archiveSlider'),data=$('#archiveData');
    let revision=0,groups=[],rows=[];
    function display(){
      if(!select.isConnected||!consent()||key()!==name)return;
      const i=Number(slider.value),row=rows[i];
      if(!row)return;
      slider.setAttribute('aria-valuetext',dated(row.at));
      const prev=rows[i-1];
      const gap=prev&&(row.time-prev.time>75000||prev.run!==row.run);
      data.innerHTML=heading(esc(dated(row.at)),badge('Recorded'))+
        (gap?'<small class="gold">Recording gap since '+esc(stamp(prev.at))+'.</small>':'')+
        fields.filter(k=>Number.isFinite(row.values[k])).map(k=>detailRow(model.metrics[k].label,metric(k,row.values[k]))).join('');
    }
    function choose(){
      rows=groups[Number(feed.value)]||[];
      $('#archiveTime').hidden=rows.length<2;
      if(!rows.length){data.textContent='No readings saved for this day. Choose another date or check the hub connection.';return}
      slider.max=String(rows.length-1);
      slider.value=slider.max;
      display();
    }
    async function load(){
      const own=++revision,[from,to]=bounds(Number(select.value),now);
      const all=await transact(name,'readonly',s=>s.getAll(IDBKeyRange.bound([from],[to],false,true)));
      if(!select.isConnected||revision!==own||!consent()||name!==key())return;
      const series=new Map();
      for(const row of all){
        if(!Object.hasOwn(providers,row.provider))continue;
        if(!series.has(row.source))series.set(row.source,[]);
        series.get(row.source).push({...row,at:new Date(row.time).toISOString(),values:clean(row.values)});
      }
      groups=[...series.values()].sort((a,b)=>b.at(-1).time-a.at(-1).time);
      feed.innerHTML=groups.map((set,i)=>'<option value="'+i+'">'+providers[set[0].provider]+' · '+(i+1)+' · '+stamp(set[0].at)+' – '+stamp(set.at(-1).at)+'</option>').join('');
      $('#archiveFeedLabel').hidden=groups.length<2;
      choose();
    }
    select.onchange=()=>load().catch(()=>{data.textContent='Could not read the archive.'});
    feed.onchange=choose;
    slider.oninput=display;
    await writes;
    await load();
  }
  async function handle(id){
    if(!state.household)return;
    if(id==='review'&&consent())return replay();
    if(id==='remove')return showModal('archiveDialog','Erase saved meter readings?',
      '<p>All archived meter readings for this home will be deleted from this device. The current connection and live chart stay open.</p>'+
      '<div class="buttons">'+button('erase','Erase readings','primary')+action('close','Cancel','secondary')+'</div>');
    if(id==='erase'){await clear();closeModal()}
    else if(id==='enable')await enable();
    else return;
    if(page==='energy')render();
  }
  if(typeof document!=='undefined'){
    document.addEventListener('click',event=>{
      const btn=event.target.closest('[data-archive]');
      if(btn)handle(btn.dataset.archive).catch(warning);
    });
    window.addEventListener('storage',e=>{
      if(e.key!==key()&&e.key!==null)return;
      if(mode==='archiveDialog')closeModal();
      if(page==='energy')render();
    });
    if(consent())transact(key(),'readwrite',s=>expire(s)).catch(()=>{failed=true});
  }
  const api={mount,record,read,clear};
  if(typeof module!=='undefined'&&module.exports)module.exports={...api,enable,real,bounds,clean,timeline,fingerprint};
  return api;
})();
