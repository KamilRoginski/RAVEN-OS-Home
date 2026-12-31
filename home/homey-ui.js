'use strict';

// The household profile and meter IDs live in this browser. The session and
// measurements exist only in this tab, including during the guided preview.
const hmPages=['overview','energy','devices','settings'];
const hmHosted=['raven://app','http://127.0.0.1:8792','http://127.0.0.1:8793'].includes(location.origin);
const hmFields=Object.keys(model.metrics);
const hmWatts={W:1,kW:1000,MW:1000000,mW:.001};
const hmDirectApple=globalThis.RavenNative?.homeKit===true;
const hmProviders={homey:'Homey Pro',assistant:'Home Assistant'};
if(hmDirectApple)hmProviders.apple='Apple Home';
const hmBlank=(provider='homey')=>({provider,session:'',hub:'',at:null,devices:[],bindings:{},auto:{},ambiguous:[],samples:[],pending:false,error:'',sample:false});
let hm=hmBlank();
const hmName=()=>hmProviders[hm.provider];
const hmEntities=()=>!hm.sample&&hm.provider==='assistant';
const hmActive=()=>Boolean(hm.session||hm.sample);
const hmAppleActive=()=>hm.provider==='apple'&&Boolean(hm.session);
const hmAppleFields=['outdoor','hotWater'];
const hmMapFields=()=>hmAppleActive()?hmAppleFields:hmFields;
const hmCanMap=()=>!hmAppleActive()||hmOptions().some(o=>hmSupports('outdoor',o.c));
const hmHasData=()=>hm.samples.some(s=>Object.values(s.values).some(finite));
const hmLabel=()=>hm.sample?'Sample meters':hm.error?hmName()+' offline':hm.session?hmName()+' connected':'Disconnected';
const hmBadge=()=>action(imported?'data':'nav:devices',badge(imported?'Imported file':hmLabel(),imported||hm.sample?'demo':hm.session&&!hm.error?'green':''),'dataBtn');
const hmStatus=()=>badge(hmLabel(),hm.sample?'demo':hm.session&&!hm.error?'green':'');
const hmKey=(d,c)=>JSON.stringify([d.id,c.id]);
const hmOptions=()=>hm.devices.flatMap(d=>d.capabilities.map(c=>({d,c,id:hmKey(d,c)})));
// Manual choices belong to this hub. Automatically inferred channels stay in
// memory and are rechecked every time the hub supplies a new list.
function hmSyncMeters(){
  // HomeKit reports accessory battery percentages, never a storage inverter's
  // state of charge. Only its temperature sensors can feed dashboard meters.
  const metrics=hmAppleActive()?Object.fromEntries(hmAppleFields.map(k=>[k,model.metrics[k]])):model.metrics;
  const found=hmAutoMatch(hm.devices,metrics,hm.sample?Date.parse(hm.at):Date.now());
  const saved=hm.sample?{}:hmAppleActive()?hm.manual||{}:state.bindings[hm.hub]||{};
  const excluded=new Set(hm.sample?[]:hmAppleActive()?hm.excluded:state.unassigned?.[hm.hub]||[]);
  const used=new Set(Object.values(saved).map(v=>v.id));
  const eligible=k=>!Object.hasOwn(saved,k)&&!excluded.has(k);
  hm.ambiguous=found.ambiguous.filter(eligible);
  hm.auto={};
  for(const [k,v] of Object.entries(found.bindings)){
    if(!eligible(k)||used.has(v.id))continue;
    // Swapping a source would silently mix two instruments in one chart.
    if(hm.sources?.[k]&&hm.sources[k]!==v.id){hm.ambiguous.push(k);continue}
    (hm.sources??={})[k]=v.id;
    hm.auto[k]=v;
  }
  hm.bindings={...hm.auto,...saved};
}
function hmLinked(){
  const count=Object.keys(hm.auto).length;
  const review=hm.ambiguous.map(k=>model.metrics[k].label);
  return (count?detailRow('Automatically matched',count+' meter'+(count===1?'':'s')):'')+
    (review.length?'<p class="gold">Choose a source for '+esc(review.join(', '))+'. Multiple readings could fit.</p>':'');
}
function hmDownload(){
  if(!/^[a-z0-9-]+\.github\.io$/i.test(location.hostname)||!location.pathname.startsWith('/RAVEN-OS-Home/'))return '';
  const repo='https://github.com/'+location.hostname.split('.')[0]+'/RAVEN-OS-Home';
  return '<a class="secondary hmZip" href="'+repo+'/archive/refs/heads/main.zip">Download Windows / Mac ZIP</a>';
}
function hmLocalSteps(provider){
  const hub=hmProviders[provider];
  return '<p>Real devices use the local app on your home network. This web preview only uses sample readings. Keep your hub key on your own computer.</p>'+
    '<div class="buttons">'+hmDownload()+'</div><ol class="hmSteps">'+
    '<li>Extract the ZIP and install Node.js 22.2 or newer.</li>'+
    '<li>On Windows, open <b>Start_RAVEN.cmd</b>. On Mac, run <b>sh Start_RAVEN.command</b> in the extracted folder.</li>'+
    '<li>Choose <b>Connect hardware</b>, then <b>'+hub+'</b>. RAVEN adds compatible readings automatically.</li></ol>'+
    '<p>Already running on this computer? <a href="http://127.0.0.1:'+(residence?8792:8793)+'/home/#connect-'+provider+'">Open local '+hub+' setup</a></p>';
}
function hmSupports(k,c){
  const unit=model.metrics[k].unit;
  if(unit==='W')return Object.hasOwn(hmWatts,c.units);
  if(unit==='°C')return ['°C','°F'].includes(c.units);
  return unit===c.units;
}
function hmStale(c,now=Date.now()){
  if(!c.lastUpdated)return false;
  const elapsed=now-Date.parse(c.lastUpdated);
  return elapsed < -300000 || (Object.hasOwn(hmWatts,c.units)&&elapsed>900000);
}
function hmValue(k,o,reverse,now){
  if(!o||!o.d.available||!finite(o.c.value)||!hmSupports(k,o.c)||hmStale(o.c,now))return null;
  const {units,value}=o.c;
  let v=units==='°F'?(value-32)*5/9:value*(hmWatts[units]??1);
  if(reverse&&model.metrics[k].unit==='W')v=-v;
  if(!finite(v)||Math.abs(v)>1e9||
    (['siteLoad','solar','garage','batterySOC','compressor'].includes(k)&&v<0)||
    (k==='batterySOC'&&v>100))return null;
  return +v.toFixed(3);
}
function hmSnapshot(){
  globalThis.RavenMonitor?.observe(hm);
  if(hm.sample&&!hm.samples.length)hm.samples=hmDemoHistory();
  const options=new Map(hmOptions().map(o=>[o.id,o]));
  const values={};
  for(const k of hmFields){
    const binding=hm.bindings[k];
    values[k]=hmValue(k,options.get(binding?.id),binding?.reverse,Date.parse(hm.at));
  }
  if(!hmHasData()&&!Object.values(values).some(finite))return;
  hm.samples=hm.samples.filter(s=>s.at<hm.at&&Date.parse(hm.at)-Date.parse(s.at)<=86400000).slice(-2879);
  hm.samples.push({at:hm.at,values});
  globalThis.RavenContinuity?.record(hm);
  globalThis.RavenReplay?.record(hm);
}
function hmReadings(){
  const samples=hm.samples.length?hm.samples:[{at:new Date().toISOString(),values:{}}];
  return {schemaVersion:1,source:hm.sample?'RAVEN · sample meters':hmName()+' · read only',samples};
}
function hmSource(){
  return `<div class="source"><b>${hmLabel()}</b><small>${hm.at?(hm.sample?'Scenario at ':'Last check ')+dated(hm.at)+' · '+hm.samples.length+' snapshots in this tab':'Choose Devices to set up a local connection.'}</small></div>`;
}
function hmWelcome(){
  document.title='RAVEN OS · Welcome';
  $('#head').replaceChildren();
  $('#side').replaceChildren();
  $('#content').innerHTML=`<div class="hmWelcome">
    <div class="hmCover">
      <div class="brand"><img src="assets/raven.svg" alt=""><b>RAVEN</b><span>OS</span></div>
      <div class="hmViewTag">${icon('layers',17)} Sample property</div>
    </div>
    <div class="hmIntro">
      <div class="hmKicker">${icon('overview',17)} Household setup</div>
      <h1>Make RAVEN <br>your own.</h1>
      <p>Start with a front photo of your house. Add the other sides or a video to build your own 3D view.</p>
      <form id="hmWelcome" class="hmForm">
        <label>Home name<input name="home" required maxlength="48" placeholder="My home" autocomplete="off"></label>
        ${action('suite:design',icon('layers',17)+'Design from photos','primary')}
        <details class="rsLocation"><summary>Weather location <span>Optional</span></summary>${RavenWeather.field('',null)}</details>
        <button class="secondary">Set up my home ${icon('next',18)}</button>
        ${hardwareButton()}
        ${action('hm:demo','Explore the demo','secondary')}
      </form>
      <div class="rsWelcomeTools">${action('suite:backup','Restore a backup','link')}${action('suite:guest','Open a family view','link')}${RavenSuite.homes().length?action('suite:homes','Open a saved home','link'):''}</div>
      <small class="hmPrivacy">${icon('lock',15)}<span>Your profile, photos and meter choices stay in this browser.</span></small>
    </div>
  </div>`;
}
function hmHouseholdPanel(){
  const notice=residence?
    'Your photos, settings and meter assignments stay in this browser. Resetting restores your private defaults. <a href="index.html">Open the previous local profile</a>.':
    'Share the original RAVEN OS ZIP so each person can set up their home and connect their own equipment.';
  return panel(heading('Household',state.household?hmStatus():badge('Demo','demo'))+
    '<p>'+notice+'</p><div class="buttons">'+
    hardwareButton()+
    (state.household?action('nav:devices','Manage devices','secondary'):action('hm:setup','Set up my home','secondary'))+
    action('hm:forget',residence?'Reset local changes':'Remove local profile','link')+'</div>','hmHousehold');
}
function hmSettings(){
  return hmHouseholdPanel()+
    panel(heading('Share RAVEN OS',icon('devices',21))+
      '<p>Give someone a fresh start with the sample house. The ZIP excludes your home profile, readings, key and agent activity.</p>'+
      (hmHosted?action('hm:share','Download clean copy','secondary'):
        '<small>Share the original ZIP or start the local RAVEN server to download a fresh copy.</small>'));
}
function hmPins(v){
  if(residence&&!imported&&!hmHasData()){
    return [['sun','Solar'],['grid','Grid'],['overview','Home'],['battery','Battery']].map(([glyph,title])=>['energy',glyph,title,title]);
  }
  return [
    ['energy','sun',power(v.solar)+' kW','Solar generation'],
    ['energy','grid',(finite(v.gridNet)?(v.gridNet<0?'↑ ':'↓ '):'')+power(v.gridNet)+' kW',gridLabel(v.gridNet)],
    ['energy','overview',power(v.siteLoad)+' kW','Total consumption'],
    ['energy','battery',metric('batterySOC',v.batterySOC),'Battery charge']
  ];
}
function hmOverview(){
  const v=nowValues();
  const summary=imported?panel(heading('Imported file')+sourceInfo()+dataActions()):hmSummary();
  if(residence&&!imported&&!hmHasData()){
    const equipment=residence.equipment.map(([glyph,label,value])=>
      detailRow(icon(glyph,18)+esc(label),esc(value))).join('');
    return `<div class="dashboard">${mapHtml()}
      ${panel(heading(esc(residence.owner)+'’s home',badge('Profile'))+equipment+
        '<small>Saved equipment details. No live readings.</small>','hmEquipment')}
      ${summary}
      ${panel(heading('Energy history',action('nav:energy','Energy','link'))+
        '<p>Import a meter file to see generation, demand and battery levels without a hub.</p>'+dataActions())}
    </div>`;
  }
  const k=['garage','outdoor','hotWater','compressor'];
  return `<div class="dashboard">${mapHtml()}${energyPanel()}${summary}
    ${panel(heading('Other readings',action('nav:devices','Devices','link'))+
      k.map(key=>detailRow(model.metrics[key].label,metric(key,v[key]))).join(''))}</div>`;
}
function hmEnergyDetails(v){
  return panel(heading('Meter readings',imported||!hmCanMap()?'':action('hm:map',hmAppleActive()?'Assign sensors':'Assign meters','link'))+
    ['gridNet','garage','outdoor','hotWater','compressor'].map(k=>detailRow(k==='gridNet'?gridLabel(v[k]):model.metrics[k].label,metric(k,v[k]))).join(''));
}
function hmNoEnergy(){
  return `<div class="stack">${hmSummary()}${panel(heading('Reading history')+'<p>Charts begin with the first usable meter reading. To review a saved file, import a PRMGR Observatory JSON export.</p>'+dataActions())}</div>`;
}
function hmSummary(){
  const active=hmActive(), warning=hm.error?`<p class="gold" role="alert">${esc(hm.error)}</p>`:'';
  let tip=hmDirectApple?'Connect Apple Home directly or use a local hub for read-only measurements.':'Connect Homey Pro or Home Assistant for local, read-only measurements.';
  if(hm.sample)tip='This simulated day ends at 13:00. End the preview to connect your own equipment.';
  else if(hmAppleActive())tip='Readings refresh every 30 seconds while RAVEN is open. Disconnect to clear Apple Home data and sensor assignments.';
  else if(active&&!Object.keys(hm.bindings).length)tip='No clear meter matches yet. Use Assign meters to choose a source or check the device list.';
  else if(active&&!hmHasData()&&!warning)tip='No current measurements. Check availability, units and sign direction in Devices.';
  else if(active)tip='New devices and readings sync every 30 seconds while this tab is visible. Check the matches against your hub.';
  if(active&&hm.error)tip='Readings paused. RAVEN retries in this tab after '+(hmRetryMs(hm.failures||1)/1000)+' seconds. Select Refresh to try now.';
  const title=hm.sample?'Meter preview':active?hmName():'Hardware';
  const status=active&&!hm.sample?badge(hm.error?'Offline':'Read only',hm.error?'demo':'green'):hmStatus();
  return panel(heading(title,status)+warning+`<p>${tip}</p>`+
    (hmAppleActive()?detailRow('Selected home',esc(hm.homeName)):'')+
    (active?detailRow(hmEntities()?'Compatible entities':'Compatible devices',hm.devices.length)+(hm.error?'':hmLinked())+detailRow(hm.sample?'Sample time':'Last check',hm.at?stamp(hm.at):'-'):'')+
    '<div class="buttons">'+(active?
      (hm.error||!hmCanMap()?'':action('hm:map',hmAppleActive()?'Assign sensors':'Assign meters','primary'))+
      (hm.sample?'':action('hm:refresh','Refresh','secondary'))+
      action('hm:disconnect',hm.sample?'End preview':'Disconnect','link')+hardwareButton():
      hardwareButton()+action('hm:sample','Try sample meters','secondary'))+'</div>');
}

function hmChooseProvider(provider){
  if(!Object.hasOwn(hmProviders,provider))return;
  if(hmActive()){
    navigate('devices');
    if(hm.sample)return toast('End the preview before connecting hardware.');
    if(provider!==hm.provider)toast('Disconnect '+hmName()+' before connecting '+hmProviders[provider]+'.');
    return;
  }
  if(hm.pending)return toast('Wait for the connection attempt to finish.');
  if(hmDirectApple)RavenNative.cancelHomes();
  hm=hmBlank(provider);
  navigate('devices');
  $(provider==='apple'?'#hmApple button':'#hmConnect input[name="address"]')?.focus({preventScroll:true});
}

function hmAppleConnection(){
  const homes=hm.homes||[];
  const label=hm.pending?(homes.length?'Reading accessories…':'Checking access…'):homes.length?'Connect Apple Home':'Choose an Apple home';
  return `<div class="columns">
    ${panel(heading('Apple Home',badge('Read only'))+
      '<p>Allow HomeKit access on this device, then select which home RAVEN should read. Your accessories stay paired with Apple Home.</p>'+
      '<form id="hmApple" class="hmForm" autocomplete="off">'+
      (homes.length?'<label>Apple home<select name="homeIndex" required><option value="">Select a home</option>'+
        homes.map(({name},i)=>'<option value="'+i+'" '+(i===hm.selection?'selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label>':'')+
      '<small id="hmError" class="gold" role="alert">'+esc(hm.error)+'</small>'+
      '<button class="primary" '+(hm.pending?'disabled':'')+'>'+label+'</button>'+
      (homes.length||hm.pending?action('hm:apple-cancel','Cancel','link'):'')+'</form>')}
    ${hmAppleGuide()}
  </div>`;
}
function hmAppleGuide(){
  return panel(heading('What RAVEN can read')+
    '<p>See on/off states, temperature and battery levels from supported accessories. For solar and whole-home power, choose a hub with energy meters.</p>'+
    '<small>Apple Home readings stay in memory and are excluded from exports. Disconnect to clear them. You can revoke permission in iOS privacy settings.</small>');
}
// Vendor guides are routing help. Only the local hub adapter or native
// HomeKit bridge can supply readings. Never request a vendor login here.
const hmCatalog={
  solar:['SMA Solar','sun','sma','Choose the inverter or meter in Home Assistant. Look for current AC generation in watts, then confirm the Solar generation assignment.'],
  vehicle:['Tesla Fleet','car','tesla_fleet','Complete account and key setup with Home Assistant. Check for charging power or battery sensors. Vehicle controls stay in the original app.'],
  nuki:['Nuki','lock','nuki','Use a compatible bridge or the Matter setup. Check for a battery sensor. RAVEN cannot unlock or operate the door.'],
  shelly:['Shelly','energy','shelly','Add your compatible plug, relay or meter to the hub. Check the switch state and power sensor separately.'],
  hue:['Philips Hue','light','hue','Finish linking the Hue bridge in your hub. Check one lamp state or temperature reading before syncing.'],
  ikea:['IKEA','devices','tradfri','Use the TRÅDFRI gateway integration or pair a supported DIRIGERA hub through Matter. Look for lights and outlets in your hub.']
};
function hmMoreHardware(){
  return '<div class="hmGuideLink">'+action('hm:catalog',icon('devices',17)+'Find my brand'+icon('next',16),'secondary')+
    '<small>Solar, charging, locks and lighting</small></div>';
}
function hmCatalogView(id){
  const back=action('hardware','All connection options','link');
  if(!Object.hasOwn(hmCatalog,id)){
    return showModal('hardware','Find my brand',back+
      '<p>Select your equipment for instructions. The hub handles account access and pairing.</p><div class="hwTiles">'+
      Object.entries(hmCatalog).map(([k,[name,glyph]])=>action('hm:brand-'+k,icon(glyph,20)+'<span><b>'+name+'</b><small>Via a hub</small></span>'+icon('next',16),'hwTile')).join('')+'</div>');
  }
  const [name,,slug,guide]=hmCatalog[id];
  const next=hmActive()?hm.sample||hmAppleActive()?action('nav:devices','Manage current connection','secondary'):
    action('hardware-refresh','Sync from '+hmName(),'primary'):
    action('hardware:assistant','Connect Home Assistant','primary')+action('hardware:homey','Connect Homey Pro','secondary');
  showModal('hardware',name,action('hm:catalog','All brands','link')+
    '<h3>1. Check your hub</h3><p>'+guide+'</p>'+
    '<div class="hwLinks"><a href="https://www.home-assistant.io/integrations/'+slug+'/" target="_blank" rel="noopener noreferrer">Home Assistant setup guide ↗</a></div>'+
    '<h3>2. Bring in the readings</h3><p>If your devices already appear in Homey Pro, use that hub instead. RAVEN reads compatible sensors and switch states through one connection at a time.</p>'+
    '<div class="buttons">'+next+'</div>'+
    (['nuki','ikea'].includes(id)?action('hardware:matter','Matter instructions','link'):''));
}
function hmPairAssist(route){
  if(route!=='matter'||!globalThis.BarcodeDetector||!globalThis.createImageBitmap)return '';
  return '<div class="hmScan">'+action('hm:qr','Check a Matter QR photo','secondary')+
    '<small id="hmQRStatus" role="status">Checks the code type on this device. Pairing still happens in the hub app.</small></div>';
}
function hmQRType(results){
  if(results.length!==1)return 'Choose a clear picture of a single QR code, or scan the code directly in the hub app.';
  return /^MT:[A-Z0-9.-]{19,1024}$/.test(results[0].rawValue)?
    'Matter format detected. Scan the original with the hub app. For an existing pairing, use a fresh sharing code.':
    'No standard Matter prefix detected. Check the setup label on the accessory.';
}
function hmCheckQR(){
  const status=$('#hmQRStatus');
  if(!status||!globalThis.BarcodeDetector||!globalThis.createImageBitmap)return;
  const file=document.createElement('input');
  file.type='file';file.accept='image/jpeg,image/png,image/webp';
  file.onchange=async()=>{
    const photo=file.files[0];file.value='';
    if(!photo||!status.isConnected)return;
    if(!/^image\/(?:jpeg|png|webp)$/.test(photo.type)||photo.size>10*1024*1024){
      status.textContent='Choose a JPEG, PNG or WebP photo under 10 MB.';return;
    }
    let bitmap;
    try{
      const detector=new BarcodeDetector({formats:['qr_code']});
      status.textContent='Checking this image on your device…';
      bitmap=await createImageBitmap(photo,{resizeWidth:1280,resizeQuality:'high'});
      if(status.isConnected)status.textContent=hmQRType(await detector.detect(bitmap));
    }catch{status.textContent='Photo scanning unavailable here. Scan directly with the hub app.'}
    finally{bitmap?.close()}
  };
  file.click();
}

function hmSearchPanel(){
  return '<div class="hmLookup">'+action('hm:discover',icon('devices',16)+'Find '+hmName()+' nearby','secondary')+
    '<small id="hmFound" role="status">Ask for this hub on the local network, or enter its address below. Discovery sends no credentials.</small>'+
    '<div id="hmResults" class="buttons"></div></div>';
}
async function hmDiscover(){
  const current=hm,form=$('#hmConnect'),status=$('#hmFound'),results=$('#hmResults'),start=$('[data-action="hm:discover"]');
  if(!hmHosted||!form||!start||!results||!status||hmActive()||hm.pending||start.disabled||!['homey','assistant'].includes(hm.provider))return;
  start.disabled=true;results.replaceChildren();status.textContent='Looking for '+hmName()+' on your network…';
  try{
    const reply=await hmPost('discover',{provider:current.provider},'');
    if(current!==hm||hm.pending||!form.isConnected)return;
    const addresses=reply.provider===hm.provider&&Array.isArray(reply.addresses)?
      reply.addresses.filter(a=>typeof a==='string'&&hmPrivateIP(a)).slice(0,12):[];
    if(!addresses.length){
      status.textContent='No announcement received. Join the same network as your hub or enter the address from its network settings.';return;
    }
    status.textContent='Verify the address in your hub app before selecting it. Discovery cannot verify identity.';
    for(const address of addresses){
      const choice=document.createElement('button');
      choice.type='button';choice.className='secondary';choice.textContent=address;
      choice.onclick=()=>{
        if(current!==hm||hm.pending||hmActive()||!form.isConnected)return;
        const fields=form.elements;
        if(fields.address.value.trim()!==address){
          fields.secret.value='';
          if(fields.hostname)fields.hostname.value='';
          if(fields.port)fields.port.value='8123';
        }
        fields.address.value=address;hmAddressChanged(fields.address);
        results.replaceChildren();
        status.textContent='Address selected. Check your settings before connecting.';
        form.querySelector('#hmError').textContent='';
        (fields.hostname||fields.secret).focus();
      };
      results.append(choice);
    }
  }catch(e){
    if(form.isConnected)status.textContent=e.status===404?'Restart your local RAVEN server to use discovery. You can also enter the IP manually.':e.message;
  }finally{start.disabled=false}
}
function hmDiagnostic(error,provider){
  if(provider==='apple')return error.message;
  if(error.status===401)return 'Session ended. Sign in to the same hub again. Your saved meter assignments are unchanged.';
  if(error.status===403)return error.message+' Reconnect with a valid '+(provider==='assistant'?'access token.':'device read key.');
  if(error.status===504)return error.message+' Check that both devices are on the same home network and the hub is awake.';
  if(error.status===502)return error.message+' '+(provider==='assistant'?'Confirm the HTTPS port and certificate hostname.':'Confirm the IP in the Homey app.');
  return error.message;
}
function hmRetryMs(failures){
  return Math.min(300000,30000*2**Math.max(0,failures-1));
}
function hmPoll(recovered=false){
  if(document.hidden||!hm.session||mode==='hmDialog'||hm.pending)return;
  if(!recovered&&hm.retryAt>Date.now())return;
  return hmUpdate();
}

function hmConnection(){
  const assistant=hmEntities();
  const providers=Object.entries(hmProviders).map(([id,name])=>
    action('hm:'+id,name,'','aria-pressed="'+(hm.provider===id)+'"')).join('');
  const tools=`<div class="hmSetupTools"><div class="hmProviders${hmDirectApple?' hmWithApple':''}" role="group" aria-label="Connection type">${providers}</div>${hardwareButton()}</div>`;
  if(hm.provider==='apple')return tools+hmAppleConnection();
  const connection=hmHosted?`<form id="hmConnect" class="hmForm" method="post" autocomplete="off">
    <label>${hmName()} IPv4 address<input name="address" maxlength="15" required inputmode="decimal" placeholder="192.168.1.20" spellcheck="false"></label>
    ${assistant?`<div class="hmEndpoint">
      <label>Certificate hostname <span>Optional</span><input name="hostname" maxlength="253" placeholder="ha.example.com" spellcheck="false" autocapitalize="off"></label>
      <label>Port<select name="port"><option value="8123">8123</option><option value="443">443</option></select></label>
    </div><small id="hmTransport">LAN connections require HTTPS. Use 127.0.0.1 for HTTP on this computer.</small>`:''}
    <label>${assistant?'Long-lived access token':'Read-only API key'}<input name="secret" required type="password" maxlength="4096" autocomplete="off" placeholder="Paste your ${assistant?'token':'key'} here"></label>
    <small id="hmError" class="gold" role="alert">${esc(hm.error)}</small>
    <button class="primary" ${hm.pending?'disabled':''}>${hm.pending?'Connecting…':'Connect '+hmName()}</button>
  </form>`:hmLocalSteps(hm.provider);
  const guide=assistant?`<ol class="hmSteps">
    <li>In Home Assistant, check that your meters appear under Settings → Devices &amp; services → Entities.</li>
    <li>Under Profile → Security, create a long-lived access token. Use a dedicated non-admin account where possible. The token can grant more access than RAVEN uses.</li>
    <li>Enter the local IPv4 address. If the certificate uses a DNS name, enter that name too. Choose 443 only for an HTTPS proxy.</li>
    <li>RAVEN matches compatible entities automatically. Check the results under Devices.</li></ol>
    <a href="https://www.home-assistant.io/docs/authentication/#managing-account-access" target="_blank" rel="noopener noreferrer">Home Assistant token guide ↗</a>`:
    `<ol class="hmSteps">
    <li>Pair your meters, solar inverter, battery and other supported devices in Homey.</li>
    <li>In the <a href="https://my.homey.app/" target="_blank" rel="noopener noreferrer">Homey Web App</a>, open Settings → API Keys → New API Key. Grant read access to Devices only.</li>
    <li>Find the hub’s local IPv4 address in its network settings. RAVEN matches compatible devices automatically when you connect.</li></ol>
    <a href="https://support.homey.app/hc/en-us/articles/8178797067292" target="_blank" rel="noopener noreferrer">Homey API key guide ↗</a>`;
  return `${tools}
    <div class="columns">${panel(heading('Connect '+hmName(),badge('Read only'))+
      '<p>RAVEN keeps your '+(assistant?'token':'key')+' in memory for this session. RAVEN only reads device data.</p>'+
      (hmHosted&&!globalThis.RavenNative?hmSearchPanel():'')+connection)}
    ${panel(heading('Before you connect')+guide)}</div>`;
}
// IDs can repeat when a bridge reports the same source twice. Keep one
// copy of identical records. Quarantine conflicting readings rather than
// choosing an arbitrary value or combining measurements.
function hmInventory(devices){
  const unique=new Map(),conflicts=new Set();
  let duplicates=0;
  for(const d of devices){
    if(!d||typeof d.id!=='string'||!d.id||!Array.isArray(d.capabilities))continue;
    const ids=new Set(d.capabilities.map(c=>c?.id));
    if(ids.size!==d.capabilities.length||d.capabilities.some(c=>!c?.id)){
      conflicts.add(d.id);duplicates++;continue;
    }
    const first=unique.get(d.id);
    if(!first){unique.set(d.id,d);continue}
    duplicates++;
    if(JSON.stringify(first)!==JSON.stringify(d))conflicts.add(d.id);
  }
  for(const id of conflicts)unique.delete(id);
  return {devices:[...unique.values()],duplicates,conflicts:conflicts.size};
}
function hmRoomSuggestion(d){
  const text=(d.name+' '+(hmEntities()?d.id:'')).replace(/[_-]/g,' ').toLowerCase();
  const pattern=[
    ['Kitchen',/\b(kitchen|küche|kueche)\b/],
    ['Living room',/\b(living room|lounge|wohnzimmer)\b/],
    ['Bedroom',/\b(bedroom|schlafzimmer)\b/],
    ['Bath',/\b(bathroom|bath|badezimmer)\b/],
    ['Garage',/\b(garage|garagensteckdose|carport)\b/],
    ['Garden',/\b(garden|yard|garten|patio)\b/],
    ['Office',/\b(office|study|studio|büro|buero)\b/],
    ['Basement',/\b(basement|cellar|keller)\b/],
    ['Roof',/\b(roof|dach)\b/],
    ['Hallway',/\b(hall|hallway|flur)\b/],
    ['Utility room',/\b(utility room|boiler room|heizraum)\b/]
  ];
  const matched=pattern.filter(([,test])=>test.test(text));
  return matched.length===1?matched[0][0]:'';
}
function hmRooms(){
  const raw=hm.sample||hmAppleActive()?hm.rooms:state.deviceRooms?.[hm.hub];
  return new Map((Array.isArray(raw)?raw:[]).filter(pair=>Array.isArray(pair)&&pair.length===2&&
    typeof pair[0]==='string'&&typeof pair[1]==='string'&&pair[1].length<=48));
}
const hmRoomForms=new WeakMap();
function hmRoomEditor(){
  if(!hmActive()||hm.error||!hm.devices.length)return;
  const rooms=hmRooms();
  showModal('hmDialog','Organize rooms','<p>Names in grey are suggestions from device labels. Add your own room name to override one. '+(hm.sample||hmAppleActive()?'Changes last for this connection.':'Labels stay in this browser.')+'</p>'+
    '<form id="hmRooms" class="hmForm">'+hm.devices.map((d,i)=>
      '<label>'+esc(d.name)+'<input autocomplete="off" name="room'+i+'" maxlength="48" placeholder="'+esc(hmRoomSuggestion(d)||'Other devices')+'" value="'+esc(rooms.get(d.id)||'')+'"></label>').join('')+
    '<button class="primary hmSave">Save rooms</button></form>');
  const form=$('#hmRooms');
  hmRoomForms.set(form,{source:hm,deviceIds:hm.devices.map(d=>d.id)});
}
function hmSaveRooms(form){
  const draft=hmRoomForms.get(form);
  if(draft?.source!==hm||!hmActive()||hm.error)return closeModal();
  const rooms=hmRooms();
  draft.deviceIds.forEach((id,i)=>{
    const value=form.elements['room'+i].value.trim().slice(0,48);
    if(value)rooms.set(id,value);else rooms.delete(id);
  });
  if(hm.sample||hmAppleActive())hm.rooms=[...rooms];
  else{
    (state.deviceRooms??={})[hm.hub]=[...rooms];
    if(!persist())toast('Room labels apply to this tab only.');
  }
  closeModal();navigate('devices');
}
function hmHealth(){
  const unavailable=hm.devices.filter(d=>!d.available).length;
  const stale=hm.devices.flatMap(d=>d.capabilities).filter(c=>hmStale(c,hm.sample?Date.parse(hm.at):Date.now())).length;
  const low=hm.devices.filter(d=>d.available&&d.capabilities.some(c=>
    c.units==='%'&&/battery/i.test(c.id)&&finite(c.value)&&c.value>=0&&c.value<=15&&hm.bindings.batterySOC?.id!==hmKey(d,c))).length;
  const issues=[
    unavailable&&unavailable+' offline',stale&&stale+' outdated '+(stale===1?'reading':'readings'),low&&low+' low '+(low===1?'battery':'batteries'),
    hm.duplicates&&hm.duplicates+' repeated source '+(hm.duplicates===1?'ID':'IDs'),
    hm.conflicts&&hm.conflicts+' conflicting '+(hm.conflicts===1?'source hidden':'sources hidden')
  ].filter(Boolean);
  return '<div class="hmHealth">'+(issues.length?'<span class="gold">'+esc(issues.join(' · '))+'</span>':'<small>Rooms are suggested from device names.</small>')+
    action('hm:rooms','Edit rooms','secondary')+'</div>';
}

function hmDeviceList(){
  if(!hm.devices.length&&hm.conflicts)return panel(heading('Conflicting devices')+'<p>Some readings share one ID but disagree. Resolve duplicate IDs in your hub, then refresh.</p>');
  if(!hm.devices.length)return panel(heading('Device list')+'<p>No supported readings found. Check your devices and read access in '+hmName()+', then refresh.</p>');
  const rooms=hmRooms(),groups=new Map();
  for(const d of hm.devices){
    const room=rooms.get(d.id)||hmRoomSuggestion(d)||'Other devices';
    if(!groups.has(room))groups.set(room,[]);
    groups.get(room).push(d);
  }
  const card=d=>panel(heading(esc(d.name),badge(d.available?'Available':'Offline',d.available?'green':'demo'))+
    d.capabilities.map(c=>{
      const stale=hmStale(c,hm.sample?Date.parse(hm.at):Date.now());
      const value=stale||c.value===null?'—':typeof c.value==='boolean'?(c.value?'On':'Off'):esc(c.value+' '+c.units);
      const hint=hmAppleActive()?(c.lastUpdated?'Checked at ':'No reading'):stale?'Outdated · ':c.lastUpdated?'':'Update time unknown';
      const linked=hmFields.filter(k=>hm.bindings[k]?.id===hmKey(d,c)).map(k=>(hm.auto[k]?'Auto · ':'Assigned · ')+model.metrics[k].label);
      return `<div class="detail"><span>${esc(c.title)}<small>${hint}${c.lastUpdated?dated(c.lastUpdated):''}</small>${linked.length?'<small class="hmLinked">'+esc(linked.join(', '))+'</small>':''}</span><b>${value}</b></div>`;
    }).join(''),'hmCard');
  return hmHealth()+'<div class="hmList">'+[...groups].sort(([a],[b])=>a.localeCompare(b)).map(([room,members])=>
    '<h3 class="hmGroup">'+esc(room)+' <small>'+members.length+'</small></h3>'+members.map(card).join('')).join('')+'</div>';
}
function hmDevices(){
  if(!hmActive())return `<div class="stack">${hmConnection()}${panel(heading(hmDirectApple?'Explore sample devices':'No hub yet?')+
    '<p>Practice connecting devices with a simulated household. You can also customize your property views without any equipment.</p><div class="buttons">'+
    action('hm:sample','Try sample meters','primary')+action('nav:settings','Add home photos','secondary')+action('nav:overview','View dashboard','link')+'</div>')}</div>`;
  return `<div class="stack"><div class="columns">${hmSummary()}
    ${hmAppleActive()?hmAppleGuide():panel(heading('Dashboard meters',action('nav:overview','Open overview','link'))+
      ['solar','siteLoad','batterySOC','gridNet'].map(k=>detailRow(model.metrics[k].label,metric(k,model.latest(hmReadings()).values[k]))).join(''))}
    </div>${heading('Device readings',badge(hm.devices.length+' '+(hmEntities()?(hm.devices.length===1?'entity':'entities'):(hm.devices.length===1?'device':'devices'))))}
    <small>${hmAppleActive()?'Times show when RAVEN read each accessory. A dash means no reading.':
      (hm.sample?'Device times are simulated.':'Update times come from '+hmName()+'.')+' Power older than 15 minutes is hidden. Cumulative energy in kWh stays separate from current power in W.'}</small>
    ${hm.error?'':hmDeviceList()}</div>`;
}
function hmAnswer(topic,v,source,solar,load,battery,kw){
  const answers={solar,usage:load,battery,grid:gridLabel(v.gridNet)+' is '+kw(v.gridNet)+'.',briefing:solar+' '+load+' '+battery,
    climate:'Outdoor temperature is '+metric('outdoor',v.outdoor)+'.',garage:'Garage consumption is '+kw(v.garage)+'.'};
  if(Object.hasOwn(answers,topic))return source+answers[topic];
  if(topic==='time')return dated(Date.now());
  if(topic==='identity')return 'I’m RAVEN, your local home assistant.';
  if(topic==='help')return 'Try “Show devices”, “How much solar?” or “Give me a briefing”. Your household is read-only.';
  return 'I don’t have this reading. Open Devices to check the available sensors.';
}

function hmMapping(){
  if(!hmActive()||hm.error)return navigate('devices');
  const opts=hmOptions();
  const rows=hmMapFields().map(k=>{
    const {unit,label}=model.metrics[k], selected=hm.bindings[k];
    const list=opts.filter(o=>hmSupports(k,o.c));
    const choices=list.map(({d,c,id})=>`<option value="${esc(id)}" ${selected?.id===id?'selected':''}>${esc(d.name+' · '+c.title+' · '+(c.value??'-')+' '+c.units+(hmAppleActive()?'':' · '+c.id))}</option>`).join('');
    const tag=hm.auto[k]?'Auto':hm.ambiguous.includes(k)?'Choose source':'';
    const missing=selected&&!list.some(o=>o.id===selected.id)?'<option value="'+esc(selected.id)+'" selected>Saved source unavailable</option>':'';
    return `<div class="hmField"><label>${label} · ${unit}${tag?'<span class="hmLinked">'+tag+'</span>':''}<select name="${k}"><option value="">${list.length?'Unassigned':'No compatible sensor'}</option>${missing}${choices}</select></label>
      ${unit==='W'?`<label class="hmReverse"><input type="checkbox" name="${k}Reverse" ${selected?.reverse?'checked':''}> Reverse sign</label>`:''}</div>`;
  }).join('');
  const instructions=hmAppleActive()?'Choose the temperature sensor for each reading. These choices last for this connection.':
    'Use a whole-home meter for site consumption. Choose net grid power with positive import and negative export. Solar generation should be positive. Reverse a reading if needed.';
  showModal('hmDialog',hm.sample?'Assign sample meters':hmAppleActive()?'Assign sensors':'Assign meters',`<p>${instructions}</p>
    <form id="hmMap" class="hmForm">${rows}
    <small>Leave missing readings blank. Changing assignments resets this tab’s chart history.</small>
    <button class="primary hmSave">Save and view dashboard</button></form>`);
}
// Keep the preview at a fixed, clearly labelled daytime snapshot. Only
// simulate historical channels that have an assigned sample capability.
function hmDemoHistory(){
  const end=Date.parse(hm.at), options=hmOptions();
  const devices=new Map(options.map(o=>[o.id,o]));
  const data=model.demo(end).samples.slice(0,-1);
  return data.map(({at,values:v})=>{
    const weight=clamp(1-(end-Date.parse(at))/3600000,0,1);
    const past={pv:v.solar===null?null:v.solar/1000,load:v.siteLoad,grid:v.gridNet,
      storage:v.batterySOC,plug:v.garage,temp:v.outdoor};
    const values={};
    for(const k of hmFields){
      const assignment=hm.bindings[k], o=devices.get(assignment?.id);
      if(!o)continue;
      const prev=o.c.id==='measure_power'&&o.d.id==='storage'?0:past[o.d.id];
      const value=prev===null?null:prev*(1-weight)+o.c.value*weight;
      values[k]=hmValue(k,{d:o.d,c:{...o.c,value,lastUpdated:at}},assignment.reverse,Date.parse(at));
    }
    return {at,values};
  }).filter(s=>Object.values(s.values).some(finite));
}
function hmSimulate(){
  const clock=new Date();
  if(clock.getHours()<13)clock.setDate(clock.getDate()-1);
  clock.setHours(13,0,0,0);
  const at=clock.toISOString();
  const device=(id,name,items)=>({id,name,available:true,capabilities:items.map(([id,title,units,value])=>({id,title,units,value,lastUpdated:at}))});
  return {at,hub:'sample',devices:[
    device('pv','Roof inverter',[['measure_power','Generation','kW',3.84],['meter_power','Lifetime yield','kWh',2409.4]]),
    device('load','Home energy monitor',[['measure_power','Total demand','W',1960],['measure_voltage','Voltage','V',230.2],['measure_current','Current','A',8.52]]),
    device('grid','Bidirectional meter',[['measure_power','Net grid','W',-880],['meter_power','Energy imported','kWh',822.3]]),
    device('storage','Home battery',[['measure_battery','State of charge','%',74],['measure_power','Charging','W',1000]]),
    device('plug','Garage outlet',[['measure_power','Power','W',120],['onoff','Outlet','',true]]),
    device('temp','Garden sensor',[['measure_temperature','Outdoor air','°C',16.5]])
  ]};
}
function hmLoadPreview(){
  if(hmActive()||hm.pending)return;
  if(hmDirectApple)RavenNative.cancelHomes();
  imported=null;
  hm={...hmBlank(hm.provider),...hmSimulate(),sample:true};
  hmSyncMeters();
  hmSnapshot();navigate('devices');hmMapping();
}
async function hmPost(action,payload={},session=hm.session){
  if(!hmHosted)throw Error('Start the local RAVEN server first.');
  const headers={'Content-Type':'application/json'};
  if(session)headers['X-Raven-Session']=session;
  let res,data;
  try{
    res=await fetch('/homey/'+action,{method:'POST',mode:'same-origin',redirect:'error',headers,
      body:JSON.stringify(payload),signal:AbortSignal.timeout(14000),keepalive:action==='disconnect'});
    data=await res.json();
  }catch{throw Error('Local server unavailable. Check the RAVEN window and retry.')}
  if(!res.ok)throw Object.assign(Error(data.error||'Connection request failed.'),{status:res.status});
  return data;
}
function hmClose(){
  globalThis.RavenMonitor?.stop();
  globalThis.RavenReplay?.clear();
  globalThis.RavenAccess?.stop();
  const session=hm.session;
  if(hmDirectApple&&!session)RavenNative.cancelHomes();
  hm=hmBlank(hm.provider);
  if(session)return hmPost('disconnect',{},session).catch(e=>{
    if(e.status!==401)toast('Local view cleared. Close RAVEN to end any remaining session.');
  });
}
async function hmUpdate(force=false){
  if(hm.pending||!hm.session)return;
  const current=hm;current.pending=true;
  try{
    const data=await hmPost('read');
    if(current!==hm)return;
    if(data.hub!==hm.hub||(data.provider??'homey')!==hm.provider)
      throw Object.assign(Error('The connected system changed. Please reconnect.'),{status:401});
    const previous=new Set(hm.devices.map(d=>d.id));
    const recovered=Boolean(hm.error);
    Object.assign(hm,{at:data.at,watch:data.watch,...hmInventory(data.devices),error:'',failures:0,retryAt:0});
    if(hm.savedSamples){
      hm.samples=hm.savedSamples;delete hm.savedSamples;
      // Break chart lines across an outage rather than inventing measurements.
      if(hm.gapAt>hm.samples.at(-1)?.at&&hm.gapAt<hm.at)
        hm.samples.push({at:hm.gapAt,values:Object.fromEntries(hmFields.map(k=>[k,null]))});
      delete hm.gapAt;
    }
    hmSyncMeters();
    hmSnapshot();
    const added=hm.devices.filter(d=>!previous.has(d.id)).length;
    if(recovered)toast(hmName()+' reconnected');
    else if(force)toast(added?added+' new device'+(added===1?'':'s')+' synced':hmName()+' is up to date');
  }catch(e){
    if(current!==hm)return;
    if([401,403].includes(e.status))hmClose();
    else{
      hm.failures=(hm.failures||0)+1;
      hm.retryAt=Date.now()+hmRetryMs(hm.failures);
      if(hm.samples.length){
        hm.savedSamples=hm.samples;
        hm.gapAt=new Date().toISOString();
      }
    }
    hm.error=hmDiagnostic(e,hm.provider);hm.devices=[];hm.samples=[];hm.at=null;
  }finally{
    current.pending=false;
  }
  if(hm.error&&mode==='hmDialog')closeModal();
  if(page!=='settings')render();
  else{
    header();
    // Preserve in-progress edits in the residence form during polling.
    const household=$('#content .hmHousehold'), source=$('#content .source');
    if(household)household.outerHTML=hmHouseholdPanel();
    if(source&&!imported){
      const buttons=source.nextElementSibling;
      source.outerHTML=hmSource();
      if(buttons?.classList.contains('buttons'))buttons.outerHTML=dataActions();
    }
  }
}
function hmPrivateIP(address){
  const parts=address.split('.');
  if(parts.length!==4||parts.some(s=>!/^(0|[1-9]\d{0,2})$/.test(s)||Number(s)>255))return false;
  const [a,b]=parts.map(Number);
  return a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
}
function hmAddressChanged(input){
  const form=input.form;
  if(form?.id!=='hmConnect'||input.name!=='address'||!form.elements.port)return;
  const local=input.value.trim()==='127.0.0.1';
  form.querySelector('.hmEndpoint').hidden=local;
  form.elements.port.disabled=local;
  form.elements.hostname.disabled=local;
  form.querySelector('#hmTransport').textContent=local?
    'Using HTTP on port 8123. Home Assistant must run on this computer.':
    'LAN connections require HTTPS. Use 127.0.0.1 for HTTP on this computer.';
}
async function hmConnect(form){
  if(hm.pending||hmActive()||!hmHosted)return;
  const fields=form.elements;
  const address=fields.address.value.trim(), key=fields.secret.value.trim();
  const local=hmEntities()&&address==='127.0.0.1';
  const error=form.querySelector('#hmError');
  if(!local&&!hmPrivateIP(address)){
    error.textContent='Enter the private IPv4 address of '+hmName()+(hmEntities()?' or 127.0.0.1 for this computer.':'.');
    fields.address.focus();return;
  }
  if(!key){error.textContent='Enter your '+(hmEntities()?'access token.':'API key.');fields.secret.focus();return}
  const payload={provider:hm.provider,address,key};
  if(fields.ravenMonitor?.checked)payload.monitor=true;
  if(hmEntities()){
    payload.port=local?8123:Number(fields.port.value);
    payload.hostname=local?'':fields.hostname.value.trim();
  }
  const current=hm;current.pending=true;
  const button=form.querySelector('button');
  button.disabled=true;button.textContent='Connecting…';
  error.textContent='';
  fields.secret.value='';
  try{
    const data=await hmPost('connect',payload);
    if(!data.token||!data.hub||!Array.isArray(data.devices)||(data.provider??'homey')!==current.provider){
      if(data.token)await hmPost('disconnect',{},data.token);
      throw Error('Unexpected connection response. Restart the local server and try again.');
    }
    if(hm!==current||!form.isConnected){
      await hmPost('disconnect',{},data.token);return;
    }
    hm={...hmBlank(current.provider),session:data.token,hub:data.hub,at:data.at,watch:data.watch,...hmInventory(data.devices)};
  globalThis.RavenConnectivity?.connected(hm,fields);
    hmSyncMeters();
    imported=null;hmSnapshot();navigate('devices');
    toast(hmName()+' connected · '+hm.devices.length+' compatible '+(hmEntities()?'entities':'devices'));
  }catch(e){
    if(hm===current){
      hm.error=hmDiagnostic(e,hm.provider);
      error.textContent=hm.error;
      button.disabled=false;button.textContent='Connect '+hmName();
    }
  }finally{
    current.pending=false;
    const replacement=$('#hmConnect button');
    if(hm===current&&!form.isConnected&&replacement){
      replacement.disabled=false;replacement.textContent='Connect '+hmName();
    }
  }
}
function hmStart(){
  document.addEventListener('input',event=>hmAddressChanged(event.target));
  setInterval(()=>{if(!hm.error)hmPoll()},30000);
  // An upstream timeout can occur between the normal 30 s polls. Keep
  // retry timing close to the displayed delay without extra requests.
  setInterval(()=>{if(hm.error)hmPoll()},5000);
  window.addEventListener('online',()=>{if(hm.error)hmPoll(true)});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&hm.session&&(hmAppleActive()||!hm.at||Date.now()-Date.parse(hm.at)>30000))hmPoll();
  });
  window.addEventListener('pagehide',()=>{
    const secret=$('#hmConnect input[name="secret"]');
    if(secret)secret.value='';
    hmClose();
  });
  window.addEventListener('pageshow',e=>{if(e.persisted&&state.household)render()});
  window.addEventListener('storage',e=>{
    if(e.key===profileStore&&!e.newValue){hmClose();location.reload()}
  });
}
async function hmAppleConnect(form){
  if(!hmDirectApple||hm.provider!=='apple'||hm.pending||hmActive())return;
  const current=hm;
  const choice=form.elements.homeIndex?.value;
  const selected=choice?current.homes?.[Number(choice)]:null;
  if(current.homes&&!selected)return;
  current.error='';current.pending=true;
  render();
  try{
    if(!selected){
      const homes=await RavenNative.homes();
      if(hm!==current)return;
      current.homes=homes;
      current.selection=homes.length===1?0:-1;
      return;
    }
    const data=await hmPost('connect',{provider:'apple',homeId:selected.id});
    if(hm!==current){
      await hmPost('disconnect',{},data.token);
      return;
    }
    hm={...hmBlank('apple'),session:data.token,hub:data.hub,at:data.at,watch:data.watch,...hmInventory(data.devices),homeName:selected.name};
    hmSyncMeters();
    imported=null;hmSnapshot();
    if(page==='devices')navigate('devices');else render();
    toast('Apple Home connected');
  }catch(e){
    if(hm!==current)return;
    RavenNative.cancelHomes();
    delete current.homes;
    current.error=e.message;
  }finally{
    current.pending=false;
    if(hm===current&&page==='devices'){
      render();
      $('#hmApple select')?.focus({preventScroll:true});
    }
  }
}
async function hmSubmit(form){
  if(form.id==='hmRooms')return hmSaveRooms(form);
  if(form.id==='hmConnect')return hmConnect(form);
  if(form.id==='hmApple')return hmAppleConnect(form);
  const f=new FormData(form);
  if(form.id==='hmWelcome'){
    const name=f.get('home').trim();
    if(!name)return toast('Enter a home name');
    state={...defaults,name,location:f.get('place').trim(),weatherLocation:RavenWeather.selection(form),started:true,household:true,log:[],routines:[],positions:{},bindings:{}};
    if(!persist())toast('Storage unavailable. Changes apply to this tab only.');
    imported=null;navigate('devices');return;
  }
  if(form.id==='hmMap'&&hmActive()){
    const bindings={};
    for(const k of hmMapFields()){
      const id=f.get(k);
      if(id)bindings[k]={id,reverse:f.has(k+'Reverse')};
    }
    const ids=new Set();
    for(const [field,binding] of Object.entries(bindings)){
      if(ids.has(binding.id)){
        form.elements[field].focus();
        return toast('This sensor is already assigned. Use a different sensor or leave the reading blank.');
      }
      ids.add(binding.id);
    }
    const skipped=new Set(hmAppleActive()?hm.excluded:state.unassigned?.[hm.hub]||[]);
    let changed=false;
    for(const k of hmFields){
      if(JSON.stringify(bindings[k])===JSON.stringify(hm.bindings[k]))continue;
      changed=true;
      if(bindings[k])skipped.delete(k);else skipped.add(k);
      delete hm.auto[k];
    }
    if(changed)hm.samples=[];
    hm.bindings=bindings;
    hm.ambiguous=hm.ambiguous.filter(k=>!bindings[k]);
    const manual=Object.fromEntries(Object.entries(bindings).filter(([k])=>!hm.auto[k]));
    if(hmAppleActive()){
      hm.manual=manual;
      hm.excluded=skipped;
    }else if(!hm.sample){
      state.bindings[hm.hub]=manual;
      (state.unassigned??={})[hm.hub]=[...skipped];
      if(!persist())toast('Assignments apply to this tab only.');
    }
    hmSnapshot();imported=null;navigate('overview');
    if(!hm.sample&&Date.now()-Date.parse(hm.at)>30000)hmUpdate();
  }
}
async function hmHandle(arg){
  if(arg.startsWith('brand-'))return hmCatalogView(arg.slice(6));
  switch(arg){
    case 'catalog':return hmCatalogView();
    case 'qr':return hmCheckQR();
    case 'discover':return hmDiscover();
    case 'rooms':return hmRoomEditor();
    case 'apple':case 'homey':case 'assistant':return hmChooseProvider(arg);
    case 'apple-cancel':
      if(hmDirectApple&&hm.provider==='apple'&&!hmActive()){hmClose();navigate('devices')}
      return;
    case 'share':{
      if(!hmHosted)return;
      const button=$('[data-action="hm:share"]');
      button.disabled=true;
      try{
        const response=await fetch('/clean-copy',{mode:'same-origin',redirect:'error',headers:{'X-Raven-Copy':'download'}});
        if(!response.ok||response.headers.get('content-type')!=='application/zip')throw Error('Unable to verify the original app files. Share the unmodified ZIP you received.');
        const link=document.createElement('a'),url=URL.createObjectURL(await response.blob());
        link.href=url;link.download='RAVEN_OS_Homey.zip';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
        toast('Clean copy ready. Share the downloaded ZIP.');
      }finally{button.disabled=false}
      return;
    }
    case 'setup':
      if(state.household)return navigate('devices');
      return RavenSuite.switchHome(RavenSuite.makeId());
    case 'demo':
      if(state.household)return;
      state.started=true;state.name='Demo house';state.weatherLocation=RavenWeather.selection($('#hmWelcome'));state.location=state.weatherLocation?.name||'Simulated home';startDemoLog();persist();navigate('overview');return;
    case 'map':return hmMapping();
    case 'sample':return hmLoadPreview();
    case 'refresh':return hmUpdate(true);
    case 'disconnect':{
      const reset=hmClose();imported=null;navigate('devices');await reset;return;
    }
    case 'forget':
      return showModal('hmForget',residence?'Reset this home?':'Remove this profile?',`<p>This clears the local profile, photos, meter assignments, readings and demo preferences in this browser. Your equipment settings stay unchanged.${residence?' Your private defaults will be restored.':''}</p><div class="buttons">${action('close','Cancel','secondary')}${action('hm:clear',residence?'Reset home':'Remove profile','primary')}</div>`);
    case 'clear':
      await hmClose();
      imported=null;
      for(const k of Object.keys(views)){
        await photoDb('delete',k);
        if(images[k])URL.revokeObjectURL(images[k]);
        delete images[k];
      }
      await globalThis.RavenContinuity?.clear();
      globalThis.RavenStudio?.clear();
  globalThis.RavenConnectivity?.clear();
  await globalThis.RavenCaretaker?.eraseFiles();
  globalThis.RavenMonitor?.clear();
      globalThis.RavenSuite?.clean();
      localStorage.removeItem(profileStore);
      history.replaceState(null,'',location.href.split('#')[0]);location.reload();return;
  }
}
