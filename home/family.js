'use strict';
// A separate, minimal interchange format for one read-only view. Never use
// profile backup/restore here. Role labels restrict the fields in the file,
// not the people who can see it once the passphrase has been shared.
globalThis.RavenFamily=(()=>{
  const format='raven-view-1',limit=8192;
  const roles={
    restricted:['Restricted',['sun']],
    guest:['Guest',['sun','outside']],
    family:['Family',['sun','outside','storage','grid']],
    custom:['Custom',['sun','outside','storage','grid','solar']]
  };
  const labels={outside:'Outdoor temperature',sun:'Solar status',storage:'Home battery',grid:'Grid direction',solar:'Solar power'};
  const sources={recorded:'Recorded readings',sample:'Sample readings',file:'Imported readings'};
  const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const bounded=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
  const nickname=s=>typeof s==='string'&&s===s.trim()&&s.length<=40&&/^\p{L}[\p{L}\p{M} '.’-]*$/u.test(s);
  function validate(input){
    const fail=()=>{throw Error('Unsupported or invalid summary. Choose an encrypted RAVEN view file.')};
    if(!plain(input)||input.format!==format||
       Object.keys(input).some(k=>!['format','for','role','source','at','fields'].includes(k))||
       !nickname(input.for)||typeof input.role!=='string'||!Object.hasOwn(roles,input.role)||
       typeof input.source!=='string'||!Object.hasOwn(sources,input.source)||
       !bounded(input.at,Date.UTC(2000,0,1),Date.now()+300000)||!plain(input.fields))fail();
    const allowed=roles[input.role][1],fields={};
    for(const [key,value] of Object.entries(input.fields)){
      if(!allowed.includes(key))fail();
      const ok=key==='sun'?typeof value==='boolean':key==='outside'?bounded(value,-100,75):
        key==='storage'?bounded(value,0,100):key==='grid'?[-1,0,1].includes(value):bounded(value,0,1000000000);
      if(!ok)fail();
      fields[key]=value;
    }
    if(!Object.keys(fields).length)fail();
    return {format,for:input.for,role:input.role,source:input.source,at:input.at,fields};
  }
  function current(){
    if(hm.provider==='apple'||(imported&&/apple|homekit/i.test(imported.source||'')))return null;
    const source=imported?'file':(!state.household||hm.sample)?'sample':'recorded';
    if(source==='recorded'&&(!hm.session||hm.error))return null;
    const sample=readings()?.samples?.at(-1);
    const at=Date.parse(sample?.at);
    if(!bounded(at,Date.UTC(2000,0,1),Date.now()+300000)||sample.stale||
       (source==='recorded'&&Date.now()-at>90000))return null;
    const values=sample.values||{},fields={};
    if(Number.isFinite(values.solar)&&values.solar>=0&&values.solar<=1e9){
      fields.sun=values.solar>0;fields.solar=Math.round(values.solar);
    }
    if(Number.isFinite(values.outdoor)&&values.outdoor>=-100&&values.outdoor<=75)fields.outside=Math.round(values.outdoor);
    if(Number.isFinite(values.batterySOC)&&values.batterySOC>=0&&values.batterySOC<=100)fields.storage=Math.round(values.batterySOC);
    if(Number.isFinite(values.gridNet))fields.grid=Math.sign(values.gridNet);
    return Object.keys(fields).length?{source,at,fields}:null;
  }
  function prepare(snapshot,recipient,role,selected){
    if(!snapshot||!Object.hasOwn(roles,role)||!Array.isArray(selected))throw Error('Choose a view and at least one reading.');
    if(!nickname(recipient))throw Error('Enter a nickname using up to 40 letters, spaces or punctuation.');
    const fields={};
    for(const k of roles[role][1]){
      if(selected.includes(k)&&Object.hasOwn(snapshot.fields,k))fields[k]=snapshot.fields[k];
    }
    if(!Object.keys(fields).length)throw Error('Choose at least one available reading.');
    return validate({format,for:recipient,role,source:snapshot.source,at:snapshot.at,fields});
  }
  function value(k,v){
    if(k==='sun')return v?'Generating':'Idle';
    if(k==='grid')return v===0?'Balanced':v>0?'Importing':'Exporting';
    return v+({outside:' °C',solar:' W',storage:'%'}[k]);
  }
  const timestamp=view=>sources[view.source]+' · '+new Date(view.at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
  const row=(k,v)=>'<div class="detail"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>';
  function summary(view){
    return '<p>'+esc(timestamp(view))+'</p>'+row('For',view.for)+row('View',roles[view.role][0])+
      Object.entries(view.fields).map(([k,v])=>row(labels[k],value(k,v))).join('')+
      '<p>This is a one-time summary. It cannot update, operate devices or sign anyone in.</p>';
  }
  function ready(){
    if(globalThis.crypto?.subtle&&globalThis.RavenVault)return true;
    showModal('suiteDialog','Encrypted summaries','<p>Open RAVEN in a secure browser or the local app to use encrypted files.</p>');
    return false;
  }
  const password=(label,name,mode)=>'<label>'+label+'<input type="password" name="'+name+'" autocomplete="'+mode+'" required minlength="12" maxlength="512"></label>';
  function bind(operation){
    const form=$('#rvViewForm'),note=form.querySelector('[role=status]'),button=form.querySelector('.primary');
    form.onsubmit=async e=>{
      e.preventDefault();e.stopPropagation();
      if(button.disabled||!form.reportValidity())return;
      button.disabled=true;note.textContent='Working on this device…';
      const first=form.elements.pass,confirm=form.elements.again;
      const secret=first.value,mismatch=confirm&&confirm.value!==secret;
      first.value='';if(confirm)confirm.value='';
      try{
        if(mismatch)throw Error('The passphrases did not match.');
        if(secret.trim().length<12)throw Error('Use a passphrase of at least 12 characters.');
        await operation(form,secret,note);
      }catch(error){note.textContent=error.message||'Unable to open the view.'}
      finally{button.disabled=false}
    };
  }
  function read(){
    if(!ready())return;
    showModal('suiteDialog','Open a family view','<p>Choose the encrypted summary and enter the passphrase provided separately. The file opens in this dialog only.</p>'+
      '<form class="hmForm" id="rvViewForm" method="dialog" autocomplete="off">'+
      '<label>Summary file<input type="file" name="viewFile" required accept=".ravenview"></label>'+
      password('Passphrase','pass','off')+'<button class="primary">Open read-only view</button><small role="status"></small></form>');
    bind(async(form,secret)=>{
      const file=form.elements.viewFile.files[0];
      if(!file||!file.name.toLowerCase().endsWith('.ravenview')||!bounded(file.size,54,limit))throw Error('Choose a .ravenview file of up to 8 KB.');
      let view;
      try{view=validate(await RavenVault.unseal(await file.arrayBuffer(),secret))}
      catch{throw Error('Incorrect passphrase or invalid family view. Nothing was imported.')}
      if(!form.isConnected)return;
      showModal('suiteDialog','Read-only summary',summary(view)+action('close','Close summary','primary'));
    });
  }
  function review(view){
    showModal('suiteDialog','Review the summary',summary(view)+
      '<p>Anyone with the file and passphrase can read it. The nickname is a label. You cannot revoke copies. Send the passphrase separately.</p>'+
      '<form class="hmForm" id="rvViewForm" method="dialog" autocomplete="off">'+password('New passphrase · 12+ characters','pass','new-password')+
      password('Repeat passphrase','again','new-password')+'<button class="primary">Download encrypted summary</button>'+
      '<button class="secondary" type="button" id="rvViewEdit">Choose different details</button><small role="status"></small></form>');
    $('#rvViewEdit').onclick=open;
    bind(async(form,secret,note)=>{
      const file=await RavenVault.seal(view,secret);
      if(!form.isConnected)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([file],{type:'application/octet-stream'}));
      link.download='RAVEN-view-'+new Date(view.at).toISOString().slice(0,10)+'.ravenview';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      note.textContent='Download requested. Check your downloads. Nothing was sent.';
    });
  }
  function open(){
    if(!ready())return;
    const snapshot=current();
    const load='<button type="button" class="secondary" id="rvViewRead">Open a family view</button>';
    showModal('suiteDialog','Family views','<p>Share selected readings in an encrypted file. Photos, addresses, device names, Apple Home data and sign-in details stay out.</p>'+
      '<div class="buttons">'+load+'</div>'+
      (snapshot?'<p>'+esc(timestamp(snapshot))+'</p><form class="hmForm" id="rvSelections" method="dialog">'+
        '<label>Recipient nickname<input name="recipient" maxlength="40" autocomplete="off" placeholder="Guest" required></label>'+
        '<label>Visible details<select name="audience">'+Object.entries(roles).map(([k,[name]])=>'<option value="'+k+'">'+name+'</option>').join('')+'</select></label>'+
        '<div id="rvViewFields"></div><button class="primary">Review before saving</button><small role="status"></small></form>':
        '<p>No eligible readings. Connect a hub, try sample meters or open a supported meter file.</p>'));
    $('#rvViewRead').onclick=read;
    if(!snapshot)return;
    const form=$('#rvSelections'),menu=form.elements.audience,box=$('#rvViewFields'),note=form.querySelector('[role=status]');
    menu.value=Object.keys(roles).find(k=>roles[k][1].some(f=>Object.hasOwn(snapshot.fields,f)));
    menu.onchange=()=>{
      const keys=roles[menu.value][1].filter(k=>Object.hasOwn(snapshot.fields,k));
      box.innerHTML=keys.map(k=>'<label class="rvInclude"><input type="checkbox" name="choice" value="'+k+'" '+(menu.value==='custom'?'':'checked')+'>'+labels[k]+' · '+value(k,snapshot.fields[k])+'</label>').join('')||'<small>No readings available for this view. Try Custom.</small>';
      note.textContent='';
    };
    menu.onchange();
    form.onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      try{
        const selected=[...box.querySelectorAll('input:checked')].map(el=>el.value);
        review(prepare(snapshot,form.elements.recipient.value.trim(),menu.value,selected));
      }catch(error){note.textContent=error.message}
    };
  }
  return Object.freeze({open,read,validate,prepare,current});
})();

