'use strict';
// Guided setup works on the inventory the user authorized. No probing or
// publishing, and no credentials, endpoint lists or accessory IDs in backups.
globalThis.RavenConnectivity=(()=>{
  const key=()=>profileStore+':hub-address-v1';
  const submitted=new WeakMap(),sessionWarnings=new WeakMap(),seen=new WeakMap();
  const button=(id,label,style='secondary')=>'<button type="button" class="'+style+'" data-setup="'+id+'">'+label+'</button>';

  // Use the same endpoint restrictions as the connector. Never trust a
  // restored browser value as a URL, credential or authorization to connect.
  function endpoint(provider,fields){
    if(!['homey','assistant'].includes(provider)||!fields)return null;
    const address=String(fields.address||'').trim();
    if(provider==='assistant'&&address==='127.0.0.1')return {provider,address,hostname:'',port:8123};
    if(!hmPrivateIP(address))return null;
    if(provider==='homey')return {provider,address};
    const port=Number(fields.port),hostname=String(fields.hostname||'').trim().toLowerCase();
    if(![443,8123].includes(port))return null;
    if(hostname&&(hostname.length>253||!/\.[a-z][a-z0-9-]*$/.test(hostname)||
      hostname.split('.').some(p=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p))))return null;
    return {provider,address,hostname,port};
  }
  function load(){
    try{
      const data=JSON.parse(localStorage.getItem(key()));
      const last=endpoint(data?.provider,data);
      if(last&&/^[a-f0-9]{64}$/.test(data.hub))return {...last,hub:data.hub};
    }catch{}
    return null;
  }
  function clear(){try{localStorage.removeItem(key())}catch{}}
  function remember(form,provider){
    const fields=form.elements;
    if(!fields.rememberHub?.checked){submitted.delete(fields);return}
    const value=endpoint(provider,{address:fields.address.value,port:fields.port?.value,hostname:fields.hostname?.value});
    if(value)submitted.set(fields,value);
    else submitted.delete(fields);
  }
  function connected(hub,fields){
    const value=submitted.get(fields);
    submitted.delete(fields);
    if(!hub.session||hub.sample||!['homey','assistant'].includes(hub.provider))return;
    const previous=load();
    if(previous&&previous.provider===hub.provider&&hub.hub!==previous.hub){
      sessionWarnings.set(hub,'This hub or its inventory changed. Confirm the meter assignments before comparing readings.');
    }
    if(!value||value.provider!==hub.provider||!/^[a-f0-9]{64}$/.test(hub.hub))return;
    try{localStorage.setItem(key(),JSON.stringify({...value,hub:hub.hub}))}
    catch{sessionWarnings.set(hub,'Connected for this session. There was no space to remember the address.')}
  }
  function fill(form,last){
    const fields=form.elements;
    fields.secret.value='';
    fields.address.value=last.address;
    if(fields.hostname)fields.hostname.value=last.hostname||'';
    if(fields.port)fields.port.value=String(last.port||8123);
    hmAddressChanged(fields.address);
    const status=form.querySelector('#hmError');
    status.textContent='Confirm this address in your hub app, then enter a fresh key or token.';
    fields.address.focus();
  }
  function setup(form){
    if(form.querySelector('[name="rememberHub"]'))return;
    form.querySelector('#hmError').insertAdjacentHTML('beforebegin',
      '<label class="hmReverse"><input type="checkbox" name="rememberHub">Remember this hub address on this device</label>'+
      '<small>A successful connection saves the address and hub fingerprint for this home. Keys and tokens stay in memory.</small>');
    form.addEventListener('submit',()=>{if(!hm.pending)remember(form,hm.provider)},true);
    // Changing the destination after pasting a key must never send that key
    // to the newly selected endpoint.
    form.addEventListener('input',event=>{
      if(['address','hostname','port'].includes(event.target.name))form.elements.secret.value='';
    });
    const last=load();
    if(!last)return;
    form.insertAdjacentHTML('beforebegin','<div class="hmLookup" id="knownHub">'+
      '<b>'+esc(hmProviders[last.provider])+' · '+esc(last.address)+'</b>'+
      '<small>Saved on this device. Check the address before entering your credentials.</small>'+
      '<div class="buttons">'+button('relink','Use saved address')+button('forget','Forget address','link')+'</div></div>');
  }

  const extraRooms=[
    ['Dining room',/\b(dining room|esszimmer|dining area)\b/],
    ['Laundry',/\b(laundry|waschküche|washroom|waschkueche)\b/],
    ['Balcony',/\b(balcony|balkon)\b/],
    ['Entry',/\b(entryway|entrance|eingang|foyer|front door|haustür|haustuer)\b/],
    ['Attic',/\b(attic|loft|dachboden)\b/],
    ['Stairs',/\b(stairs|staircase|treppe|treppenhaus)\b/],
    ['Porch',/\b(porch|veranda)\b/],
    ['Workshop',/\b(workshop|werkstatt)\b/],
    ['Guest room',/\b(guest room|gästezimmer|gaestezimmer)\b/]
  ];
  function suggestion(device,standard,entity){
    const text=(device.name+' '+(entity?device.id:'')).replace(/[_-]/g,' ').toLowerCase();
    const matches=extraRooms.filter(([,pattern])=>pattern.test(text));
    if(matches.length>1||standard&&matches.length)return '';
    return standard||matches[0]?.[0]||'';
  }
  function inspect(hub,rooms,now){
    const links=new Map(),unresolved=[],items=[];
    for(const k of Object.keys(model.metrics)){
      const b=hub.bindings[k];
      if(b)links.set(b.id,k);
      if(hub.ambiguous.includes(k))unresolved.push(model.metrics[k].label+' has several candidates. Choose its source.');
    }
    const found=new Set();
    for(const d of hub.devices){
      const issues=[],meters=[];
      if(!d.available)issues.push('Offline. Check power and the hub connection.');
      for(const c of d.capabilities){
        const id=hmKey(d,c),k=links.get(id);
        if(k){
          found.add(id);
          meters.push(model.metrics[k].label+(hub.auto[k]?' · automatic':' · assigned'));
        }
        if(!d.available)continue;
        if(hmStale(c,now))issues.push(c.title+' is outdated. Refresh it in the hub.');
        else if(k&&hmValue(k,{d,c},hub.bindings[k].reverse,now)===null){
          issues.push(model.metrics[k].label+' is unusable. Check its unit, reading and sign.');
        }else if(c.units==='%'&&/battery/i.test(c.id)&&k!=='batterySOC'&&Number.isFinite(c.value)&&c.value>=0&&c.value<=15){
          issues.push(c.title+' is at '+c.value+'%. Check the accessory battery.');
        }
      }
      const room=rooms.get(d.id)||'';
      const proposed=room?'':suggestion(d,hmRoomSuggestion(d),hub.provider==='assistant');
      items.push({id:d.id,name:d.name,room,proposed,issues,meters});
    }
    for(const [id,k] of links)if(!found.has(id))unresolved.push(model.metrics[k].label+' is no longer present. Review its assignment.');
    if(hub.conflicts)unresolved.push('Resolve conflicting device IDs in your hub, then refresh.');
    if(!items.length)unresolved.push('No compatible devices returned. Check the permissions and supported units in your hub.');
    return {items,unresolved};
  }
  function diagnostics(){
    if(!hmActive()||hm.error)return;
    const current=hm,rooms=hmRooms();
    const {items,unresolved}=inspect(current,rooms,hm.sample?Date.parse(hm.at):Date.now());
    const warning=sessionWarnings.get(current);
    if(warning)unresolved.unshift(warning);
    const issues=items.filter(item=>item.issues.length);
    const names=items.filter(item=>!item.room&&item.proposed).length;
    const known=seen.get(current)||new Set(items.map(item=>item.id));
    const actions=hmCanMap()?action('hm:map',hmAppleActive()?'Assign sensors':'Assign meters','secondary'):'';
    showModal('hmDialog','Device review',
      '<p>'+esc(hm.sample?'Sample inventory':hmName())+' · '+items.length+' detected · '+issues.length+' with warnings · '+names+' room suggestions</p>'+
      unresolved.map(msg=>'<p class="gold">'+esc(msg)+'</p>').join('')+
      '<div class="buttons">'+actions+action('hm:rooms','Edit all rooms','secondary')+'</div>'+
      (items.length?'<div class="hmForm"><label>Find devices<input id="reviewSearch" type="search" autocomplete="off" placeholder="Search by device, room or meter"></label>'+
       '<label>Show<select id="reviewFilter"><option value="all">All devices</option><option value="issues">Needs attention</option><option value="new">New this session</option><option value="rooms">Room suggestions</option><option value="meters">Linked meters</option></select></label>'+
       '<small id="reviewCount" role="status"></small><div id="reviewItems"></div>'+
       (names?'<small>'+esc(hm.sample||hmAppleActive()?'Room choices last only for this connection.':'Chosen rooms are saved in this profile.')+'</small>'+
       button('save','Save chosen rooms','primary'):'')+'</div>':''));
    if(!items.length)return;
    const list=$('#reviewItems'),search=$('#reviewSearch'),filter=$('#reviewFilter'),count=$('#reviewCount');
    list.innerHTML=items.map((item,i)=>'<div class="hmLookup"><b>'+esc(item.name)+'</b>'+
      (item.room?'<small>'+esc(item.room)+'</small>':item.proposed?
        '<label class="hmReverse"><input type="checkbox" data-room-index="'+i+'">Assign to '+esc(item.proposed)+'</label>':'<small>No clear room. Use Edit all rooms.</small>')+
      item.meters.map(m=>'<small>'+esc(m)+'</small>').join('')+
      item.issues.map(m=>'<small class="gold">'+esc(m)+'</small>').join('')+
      (!known.has(item.id)?'<small>New this session</small>':'')+'</div>').join('');
    function show(){
      const query=search.value.trim().toLowerCase();
      let total=0;
      items.forEach((item,i)=>{
        const types={all:true,new:!known.has(item.id),issues:item.issues.length,meters:item.meters.length,rooms:item.proposed};
        const visible=types[filter.value]&&[item.name,item.room,item.proposed,...item.meters].some(text=>text.toLowerCase().includes(query));
        list.children[i].hidden=!visible;
        if(visible)total++;
      });
      count.textContent=total+' shown · '+list.querySelectorAll('input:checked').length+' chosen across all filters';
    }
    show();
    search.oninput=filter.onchange=list.onchange=show;
    const save=$('[data-setup="save"]');
    if(!save)return;
    save.onclick=()=>{
      if(hm!==current||hm.error||!hmActive()){closeModal();return}
      const chosen=[...list.querySelectorAll('input:checked')].map(input=>items[Number(input.dataset.roomIndex)]);
      if(!chosen.length){count.textContent='Choose a suggested room first.';return}
      const next=hmRooms(),currentIds=new Set(hm.devices.map(d=>d.id));
      for(const item of chosen){
        if(!item?.proposed||next.has(item.id)||!currentIds.has(item.id)){
          count.textContent='Inventory changed. Close and reopen Device review.';return;
        }
        next.set(item.id,item.proposed);
      }
      let saved=true;
      if(hm.sample||hmAppleActive())hm.rooms=[...next];
      else{(state.deviceRooms??={})[hm.hub]=[...next];saved=persist()}
      closeModal();render();
      toast(saved?'Applied '+chosen.length+' room choices.':'Storage unavailable. Room choices apply to this tab only.');
    };
  }
  function mount(){
    if(page!=='devices'||!state.household)return;
    const stack=$('#content .stack');
    if(!stack)return;
    const form=$('#hmConnect');
    if(form){setup(form);return}
    if(!hmActive()||stack.querySelector('.deviceCheck'))return;
    if(hm.error){
      stack.insertAdjacentHTML('beforeend',panel(heading('Connection check',badge('Paused','demo'))+
        '<p>Automatic retries use your current session. Check the hub and local network, then select Refresh. If your key changed, disconnect and sign in again.</p>'+
        '<div class="buttons">'+action('hm:refresh','Retry now','secondary')+'</div>','deviceCheck'));
      return;
    }
    if(!seen.has(hm))seen.set(hm,new Set(hm.devices.map(d=>d.id)));
    const newCount=hm.devices.filter(d=>!seen.get(hm).has(d.id)).length;
    const warning=sessionWarnings.get(hm);
    const html='<div class="hmHealth deviceCheck"><small class="'+(warning?'gold':'')+'">'+
      esc(warning||(newCount?newCount+' new this session. ':'')+'Check assignments, review warnings and confirm suggested rooms.')+
      '</small>'+button('check','Review devices')+'</div>';
    const columns=stack.querySelector('.columns');
    if(columns)columns.insertAdjacentHTML('afterend',html);
    else stack.insertAdjacentHTML('beforeend',html);
  }
  function handle(id){
    if(id==='check')return diagnostics();
    if(id==='forget'){
      clear();$('#knownHub')?.remove();
      const f=$('#hmConnect');
      if(f){f.elements.rememberHub.checked=false;f.elements.secret.value='';submitted.delete(f.elements)}
      return;
    }
    if(id!=='relink'||hm.pending||hmActive())return;
    const last=load();
    if(!last)return;
    if(last.provider!==hm.provider)hmChooseProvider(last.provider);
    const form=$('#hmConnect');
    if(form&&hm.provider===last.provider)fill(form,last);
  }
  if(typeof document!=='undefined')document.addEventListener('click',event=>{
    const btn=event.target.closest('[data-setup]');
    if(btn)handle(btn.dataset.setup);
  });
  const api={mount,connected,clear};
  if(typeof module!=='undefined'&&module.exports)module.exports={...api,inspect,suggestion,load,remember,fill,endpoint};
  return api;
})();
