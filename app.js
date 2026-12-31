'use strict';
const $=s=>document.querySelector(s);
const pages={overview:'Overview',energy:'Energy',security:'Security',climate:'Climate',garage:'Garage',automations:'Automations',activity:'Activity',devices:'Devices',settings:'Settings'};
let page='overview',zoom=1,pan={x:0,y:0},wide=false,editing=false,selected=0,logFilter='all',toastTimer,drag,mode='',recorder,activeField='residence';
const images={}, modal=$('#modal');
const action=(id,label,cls='',attr='')=>`<button type="button" class="${cls}" data-action="${esc(id)}" ${attr}>${label}</button>`;
const btn=(id,ic,title,cls='iconBtn',size=19)=>action(id,icon(ic,size),cls,`aria-label="${title}" title="${title}"`);
const badge=(txt,cls='')=>`<span class="badge ${cls}">${txt}</span>`;
const heading=(name,addon='')=>`<div class="heading"><h2>${name}</h2>${addon}</div>`;
const panel=(html,cls='')=>`<section class="panel ${cls}">${html}</section>`;
function toast(msg){
  const n=$('#toast');n.textContent=msg;n.classList.add('visible');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.classList.remove('visible'),3500);
}
function orb(){
  const lines=Array.from({length:36},(_,i)=>{
    const a=2*Math.PI*i/36,b=Math.sin(a),c=Math.cos(a);
    return `<path d="M 12 50 C ${18+b*22} ${-4+c*28}, ${72+18*c} ${14+b*40}, 88 50 S ${24+32*b} ${105+c*20}, 12 50Z" fill="none" stroke="hsl(${183+20*(1+c)},98%,${65+b*15}%)" stroke-opacity=".55" stroke-width=".58" transform="rotate(${i*5} 50 50)"/>`;
  }).join('');
  return '<svg class="orb" viewBox="-4 -4 108 108" aria-hidden="true">'+lines+'</svg>';
}
function navEntry(id){
  return action('nav:'+id,icon(id,20)+'<span>'+pages[id]+'</span>','navlink','aria-label="'+pages[id]+'" title="'+pages[id]+'" '+(page===id?'aria-current="page"':''));
}
function sidebar(){
  const office=residence?'<a class="navlink" href="../office/index.html" aria-label="Agent office" title="Agent office">'+icon('office')+'<span>Agent office</span></a>':'';
  $('#side').innerHTML=`<div class="brand"><img src="assets/raven.svg" alt=""><b>RAVEN</b><span>OS</span>${btn('menu-close','close','Close menu','smallOnly iconBtn')}</div>
  <nav aria-label="Main">${(state.household?hmPages.slice(0,-1):Object.keys(pages).slice(0,7)).map(navEntry).join('')}${action('studio',icon('layers',20)+'<span>Home studio</span>','navlink','aria-label="Home studio" title="Home studio"')}${office}</nav>
  <div class="flexSpace"></div>
  ${action('ask',orb()+'<strong>Ask RAVEN</strong><small>Ctrl + K</small>','raven','aria-label="Ask RAVEN"')}
  <div class="bottom">${action('hardware',icon('plus',20)+'<span>Connect hardware</span>','navlink hwNav','title="Connect hardware" aria-label="Connect hardware"')}${navEntry('settings')}
  <div class="user"><span class="avatar">${icon('overview',18)}</span><div><b>${esc(residence?.owner||state.name)}</b><small>${residence?'Private home':state.household?'Local household':'Demo profile'}</small></div></div></div>`;
  $('.mobileAsk').innerHTML=icon('audio',24);
}
function header(){
  const v=nowValues();
  const temp=finite(v.outdoor)?Math.round(v.outdoor)+'°C':'—';
  $('#head').innerHTML=`
    ${btn('menu','menu','Open menu','smallOnly iconBtn',24)}
    <div class="pageTitle"><h1>${page==='overview'?esc(state.name):pages[page]}</h1>
    ${page==='overview'?action('weather-location',icon('pin',15)+'<span>'+esc(state.location||'Set weather location')+'</span>'+icon('down',13),'location wxShortcut','aria-label="Choose weather location"'):'<div class="location">'+icon('pin',15)+esc(state.name)+'</div>'}</div>
    <div class="hRight">
      ${state.household?hmBadge():action('hm:setup',badge(imported?'Imported · Set up':'Demo · Set up','demo'),'dataBtn')}
      ${RavenWeather.header(`<div class="weather" title="Outdoor reading">${icon('weather',25)} ${temp}</div>`)}
      <div class="clock"><b>${stamp(Date.now())}</b><small>${dateFmt.format(Date.now())}</small></div>
      ${state.household?btn('nav:devices','devices','Connected devices'):btn('alerts','bell','Notifications','bell iconBtn'+(state.log.some(l=>l.at>state.read)?' unread':''),21)}
    </div>`;
  RavenWeather.sync();
  document.title='RAVEN OS · '+pages[page];
}
const views={residence:'Aerial view',satellite:'Satellite view'};
const defaultPositions={residence:[[50,26],[28,49],[52,60],[81,49]],satellite:[[50,45],[36,34],[49,66],[74,58]]};
function mapPoints(){
  return state.household?RavenFlow.points(state.view,state.positions[state.view]):
    (state.positions[state.view]||defaultPositions[state.view]).map(p=>[...p]);
}
function pins(){
  const v=nowValues();
  const list=state.household?hmPins(v):[
    ['energy','sun',power(v.solar)+' kW','Solar generation'],
    ['climate','climate','21.5°C','Indoor temperature'],
    ['security',state.locked?'lock':'unlock',state.locked?'Locked':'Unlocked','Front door'],
    ['garage','garage',state.gate?'Open':'Closed','Garage door']
  ];
  const points=mapPoints();
  if(state.household&&editing)list.push(['energy','energy','Junction','Distribution point']);
  return list.map(([p,ic,label,title],i)=>{
    const [x,y]=points[i];
    if(editing&&state.household)label=RavenFlow.labels[i];
    return action(editing?'select:'+i:'nav:'+p,`<span class="pinDot"></span><span class="pinLabel">${icon(ic,17)}<span>${label}</span></span>`,'pin pin'+i+(state.household&&i===1&&v.gridNet<0?' export':'')+(editing&&selected===i?' sel':'')+(y<23?' below':y>73?' above':''),`aria-label="${title} · ${label}" title="${title}" style="left:${x}%;top:${y}%"`);
  }).join('');
}
const propertyView=globalThis.RavenProperty;
// Keep the built-in model as the default until this household explicitly switches.
if(propertyView && (state.propertyMode==='photo'||(state.propertyMode==='design'&&RavenCapture.has())))propertyView.photos();
function designChoice(){
  return (RavenCapture.has()?action('design','My 3D design'+icon('layers',16)):'')+
    action('suite:design',RavenCapture.has()?'Edit design':'Design from photos');
}
function designHtml(){
  return '<section id="map" aria-label="My 3D design" class="map designMap '+(wide?'wide':'')+'">'+
    '<div class="designMount"></div><div class="mapTop">'+
    action('layers',icon('layers',17)+'My 3D design'+icon('down',15),'glass viewBtn','aria-expanded="false"')+
    '<div class="dsTop">'+action('suite:design','Edit design','glass viewBtn')+
    btn('wide',wide?'shrink':'expand',wide?'Exit full view':'Expand property','iconBtn glass')+'</div></div>'+
    '<div class="layers" hidden>'+(propertyView?.choice()||'')+Object.keys(views).map(k=>action('view:'+k,views[k])).join('')+'</div></section>';
}
function mapHtml(){
  if(!editing&&propertyView?.active)return propertyView.html();
  if(!editing&&state.design!==false&&RavenCapture.has())return designHtml();
  const src=images[state.view]||'assets/'+state.view+'.png';
  return `<section id="map" aria-label="Property" class="map ${wide?'wide':''} ${editing?'editing':''}">
    <div class="plane"><img src="${src}" draggable="false" alt="${images[state.view]?'Custom':'Illustrative'} ${views[state.view].toLowerCase()} of the property">
    ${RavenFlow.layer()}${(state.markers||editing)?pins():''}</div>
    <div class="mapTop">${action('layers',icon('layers',17)+views[state.view]+icon('down',15),'glass viewBtn','aria-expanded="false"')}${btn('wide',wide?'shrink':'expand',wide?'Exit full view':'Expand property','iconBtn glass')}</div>
    <div class="layers" hidden>${propertyView?.choice()||''}${designChoice()}${Object.keys(views).map(k=>action('view:'+k,views[k]+(k===state.view?icon('check',16):''))).join('')}
    ${action('markers',state.markers?'Hide markers':'Show markers')}${action('edit','Position markers')}${action('upload:'+state.view,'Use a photo')}</div>
    ${editing?`<div class="editBar"><span>Select a marker, then tap its location.</span>${state.household?'<select id="pinChoice" aria-label="Marker to move">'+RavenFlow.labels.map((label,i)=>'<option value="'+i+'" '+(selected===i?'selected':'')+'>'+label+'</option>').join('')+'</select>':''}${action('edit-reset','Reset','link')}${action('edit-done','Done','primary')}</div>`:
    `<div class="mapBottom"><div class="zoom glass">${btn('in','plus','Zoom in')}${btn('out','minus','Zoom out')}</div>${btn('center','target','Reset view','iconBtn glass')}${RavenFlow.button()}<span class="mapInfo">${images[state.view]?'Local photo':'Sample property'}</span></div>`}
  </section>`;
}
function position(){
  const el=$('#map');if(!el)return;
  const plane=el.querySelector('.plane'),pic=el.querySelector('.plane img');
  if(!plane||!pic)return;
  const w=el.clientWidth,h=el.clientHeight, ratio=pic.naturalWidth?pic.naturalWidth/pic.naturalHeight:16/9;
  const cover=!(images[state.view]||wide||editing);
  const W=(cover?Math.max:Math.min)(w,h*ratio)*zoom,H=W/ratio;
  const dx=Math.max(0,(W-w)/2),dy=Math.max(0,(H-h)/2);
  pan.x=clamp(pan.x,-dx,dx);pan.y=clamp(pan.y,-dy,dy);
  Object.assign(plane.style,{width:W+'px',height:H+'px',left:((w-W)/2+pan.x)+'px',top:((h-H)/2+pan.y)+'px'});
  el.classList.toggle('draggable',zoom>1);
  const out=el.querySelector('[data-action="out"]'),zin=el.querySelector('[data-action="in"]');
  if(out)out.disabled=zoom<=1;if(zin)zin.disabled=zoom>=3;
  el.querySelectorAll('.pin').forEach(p=>{
    const f=p.querySelector('.pinLabel');f.style.removeProperty('--shift');
    const b=f.getBoundingClientRect(),a=el.getBoundingClientRect();
    const cx=p.getBoundingClientRect().x+15-a.x;
    if(cx<0||cx>w)return;
    const shift=Math.max(0,a.x+5-b.left)-Math.max(0,b.right-a.right+5);
    f.style.setProperty('--shift',shift+'px');
  });
}
function wireMap(){
  RavenSuite.apply();
  propertyView?.mount();
  const design=$('#map .designMount');
  if(design)RavenCapture.mount(design);
  const im=$('.plane img');if(!im)return;
  im.onload=position;position();
}
function resetZoom(){zoom=1;pan={x:0,y:0};position()}
function renderMap(){
  if(!$('#map'))return;
  $('#map').outerHTML=mapHtml();wireMap();
  document.body.classList.toggle('full',wide);
}
const stats=()=>{
  const v=nowValues();
  const cells=[
    ['sun','Solar',power(v.solar),'kW','gold'],
    ['overview','Consumption',power(v.siteLoad),'kW','cyan'],
    ['battery','Battery',finite(v.batterySOC)?v.batterySOC:'—','%','green'],
    ['grid',gridLabel(v.gridNet),power(v.gridNet),'kW','violet']
  ];
  return '<div class="stats">'+cells.map(([ic,l,d,u,c])=>`<div><div class="statLabel"><span class="${c}">${icon(ic,18)}</span>${l}</div><div class="statVal">${d} <span>${u}</span></div></div>`).join('')+'</div>';
};
const legend=(a='Solar',b='Consumption')=>`<div class="legend"><span>${a}</span><span>${b}</span></div>`;
const rangeControl=()=>`<label class="range"><select aria-label="History range" id="range">${Object.entries(rangeLabels).map(([v,s])=>`<option value="${v}" ${Number(v)===range?'selected':''}>${s}</option>`).join('')}</select>${icon('down',14)}</label>`;
function energyPanel(){
  return panel(heading('Energy overview',btn('nav:energy','next','Explore energy','subtle iconBtn'))+stats()+
    '<div class="chartHead">'+legend()+rangeControl()+'</div>'+chart(['solar','siteLoad'],true),'energySummary');
}
const switched=(on)=>`<span class="switch ${on?'on':''}" aria-hidden="true"></span>`;
function control(key){
  const [title,off,on,ic]=actions[key],yes=state[key];
  return action('toggle:'+key,`<div class="controlTop"><span class="deviceIcon ${yes?'cyan':''}">${icon(key==='locked'&&!yes?'unlock':ic,23)}</span>${switched(yes)}</div><div class="controlTitle">${title}</div><small>${yes?on:off}</small>`,'control','role="switch" aria-checked="'+yes+'" aria-label="'+title+'"');
}
const controlGrid=(keys)=>'<div class="controls">'+keys.map(control).join('')+'</div>';
function events(filter=logFilter,limit=60){
  const entries=state.log.filter(l=>filter==='all'||l.category===filter).slice(0,limit);
  return entries.length?'<div class="events">'+entries.map(l=>`<div class="event"><span class="eventIcon ${l.color||''}">${icon(l.icon,17)}</span><div>${esc(l.title)}</div><time>${dateFmt.format(l.at)===dateFmt.format(Date.now())?stamp(l.at):dated(l.at)}</time></div>`).join('')+'</div>':'<div class="empty">No events to show.</div>';
}
function log(title,ic='activity',category='automations',color='cyan',at=Date.now()){
  state.log.unshift({title,icon:ic,category,color,at});state.log=state.log.slice(0,60);persist();
}
function startDemoLog(){
  if(state.household||state.log.length)return;
  log('Perimeter armed','security','security','green',Date.now()-65*60000);
  log('Exterior lights turned on','light','security','gold',Date.now()-38*60000);
  log('Garage door closed','garage','garage','violet',Date.now()-16*60000);
  log('Front door locked','lock','security','cyan',Date.now()-6*60000);
}
function overview(){
  if(state.household)return hmOverview();
  return `<div class="dashboard">
    ${mapHtml()}${energyPanel()}
    ${panel(heading('Quick controls',action('scenes',icon('layers',16)+'Scenes'+icon('down',14),'sceneBtn'))+controlGrid(['locked','lights','gate','armed']),'quick')}
    ${panel(heading('Recent activity',action('nav:activity','View all','link'))+events('all',4),'recent')}
  </div>`;
}
function detailRow(name,value){
  return '<div class="detail"><span>'+name+'</span><b>'+value+'</b></div>';
}
const dataActions=()=>'<div class="buttons">'+action('import','Import JSON','primary')+(hmAppleActive()||state.household&&!imported&&!hmHasData()?'':action('export','Export JSON','secondary'))+(imported?action('demo',state.household?'Close import':'Use demo','secondary'):'')+'</div>';
function sourceInfo(){
  if(state.household&&!imported)return hmSource();
  const data=readings();
  return `<div class="source"><b>${esc(data.source)}</b><small>${data.samples.length} samples · Last reading ${dated(model.latest(data).at)} · local time${model.age(data)>600000?' · Historical':''}</small></div>`;
}
function energy(){
  const data=readings(), v=model.latest(data).values, keys=Object.keys(model.metrics).filter(k=>data.samples.some(s=>finite(s.values[k])));
  if(state.household&&!imported&&!hmHasData())return '<div class="stack">'+RavenPlanner.card()+hmNoEnergy()+'</div>';
  return `<div class="stack">
    ${panel(heading('Electricity',rangeControl())+stats()+legend('Solar generation · kW','Consumption · kW')+chart(['solar','siteLoad']),'energyDetail')}
    ${RavenInsights.section(data,range)}
    ${RavenPlanner.card()}
    <div class="columns">
      ${state.household?hmEnergyDetails(v):panel(heading('Consumption split')+detailRow('House',power(model.houseLoad(v))+' kW')+detailRow('Garage',power(v.garage)+' kW')+detailRow('Total',power(v.siteLoad)+' kW')+'<p>Garage consumption is included in the total.</p>')}
      ${panel(heading('Readings',action('data','Format guide','link'))+sourceInfo()+dataActions())}
    </div>
    ${panel(heading('Latest readings',badge('Last '+Math.min(12,data.samples.length)))+`<div class="tableWrap"><table><thead><tr><th>local time</th>${keys.map(k=>'<th>'+model.metrics[k].label+'</th>').join('')}</tr></thead><tbody>${data.samples.slice(-12).reverse().map(s=>'<tr><td>'+dated(s.at)+'</td>'+keys.map(k=>'<td>'+metric(k,s.values[k])+'</td>').join('')+'</tr>').join('')}</tbody></table></div><p>Positive grid values indicate import. Negative values indicate export. A dash means no reading.</p>`)}
  </div>`;
}
function security(){
  const safe=state.armed&&state.locked&&!state.gate;
  return `<div class="stack">${panel(heading('Property access',badge(safe?'Secured':'Check access',safe?'green':'gold'))+controlGrid(['locked','armed','lights','gate']))}
    <div class="columns">${panel(heading('Perimeter status')+detailRow('Front entrance',state.locked?'Locked':'Unlocked')+detailRow('Garage entrance',state.gate?'Open':'Closed')+detailRow('Monitoring',state.armed?'Armed':'Disarmed')+'<p>Simulated access controls. No camera or physical lock is connected.</p>')}
    ${panel(heading('Security activity')+events('security',5))}</div></div>`;
}
function climate(){
  const v=nowValues();
  return `<div class="stack"><div class="columns">
    ${panel(heading('Thermostat',action('toggle:heat',(state.heat?'Heating on':'Heating off')+switched(state.heat),'toggleLine'))+`
     <div class="temperature">${btn('cooler','minus','Decrease temperature','iconBtn secondary',24)}<div><b>${state.target.toFixed(1)}°</b><small>Target temperature · °C</small></div>${btn('warmer','plus','Increase temperature','iconBtn secondary',24)}</div>
     ${detailRow('Indoor','21.5 °C')}${detailRow('Outdoor',metric('outdoor',v.outdoor))}`)}
    ${panel(heading('Oil heating',badge('Demo'))+'<div class="tank"><b>63%</b><span>Fuel remaining</span><div><i style="width:63%"></i></div></div>'+detailRow('Hot water',metric('hotWater',v.hotWater))+detailRow('Compressor',metric('compressor',v.compressor)))}
    </div>${panel(heading('Temperature history',rangeControl())+legend('Hot water · °C','Outdoor · °C')+chart(['hotWater','outdoor']))}
    ${finite(v.compressor)?panel(heading('Compressor frequency · Hz')+chart(['compressor'])):''}
  </div>`;
}
function garage(){
  const v=nowValues();
  return `<div class="stack"><div class="columns">
  ${panel(heading('Garage',badge(state.gate?'Open':'Closed',state.gate?'gold':'green'))+controlGrid(['gate','charging'])+detailRow('Garage consumption',power(v.garage)+' kW'))}
  ${panel(heading('Vehicles',icon('car',24))+detailRow('Electric vehicle',state.charging?'Charging · 3.7 kW':'Plugged in')+detailRow('EV battery','72%')+detailRow('Second vehicle','Parked')+'<p>Vehicle states are simulated. Charging changes affect demo consumption only.</p>')}
  </div>${panel(heading('Garage history · kW',rangeControl())+chart(['garage']))}</div>`;
}
function sceneList(){
  return '<div class="sceneList">'+Object.entries(scenes).map(([id,s])=>action('scene:'+id,icon(s.icon,24)+'<div><b>'+s.title+'</b><small>'+s.desc+'</small></div>'+ (state.mode===id?icon('check'):'') ,'sceneItem '+(state.mode===id?'active':''))).join('')+'</div>';
}
function automations(){
  return '<div class="stack">'+panel(heading('Scenes')+sceneList())+
    panel(heading('Daily schedule')+'<p>Simulated routines run on local time while this dashboard is open. Missed times are skipped.</p>'+
      '<form id="schedule"><label>Time<input type="time" required name="time" value="22:00"></label><label>Scene<select name="scene"><option value="night">Night</option><option value="away">Away</option><option value="home">Home</option></select></label><button class="primary">Add routine</button></form>'+
      state.routines.map(r=>`<div class="routine">${icon('clock')}<b>${r.time}</b><span>${scenes[r.scene].title}</span>${action('run:'+r.id,'Run now','link')}${action('enable:'+r.id,switched(r.on),'','aria-label="Toggle routine" aria-pressed="'+r.on+'"')}${btn('remove:'+r.id,'trash','Remove routine')}</div>`).join(''))+'</div>';
}
function activity(){
  const filter='<label class="range"><select id="filter" aria-label="Filter activity">'+['all','security','garage','climate','automations'].map(k=>'<option value="'+k+'" '+(logFilter===k?'selected':'')+'>'+(pages[k]||'All events')+'</option>').join('')+'</select>'+icon('down',14)+'</label>';
  return panel(heading('Activity log',filter)+events()+'<p>The last 60 simulated events are stored in this browser.</p>');
}
function settings(){
  return `<div class="stack">
    ${RavenSuite.settings()}
    ${globalThis.RavenReadiness?.panel()||''}
    ${globalThis.RavenUpdates?.panel()||'<template id="rvUpdateSlot"></template>'}
    ${hmSettings()}
    ${panel(heading('Property views')+'<p>Use your own JPG, PNG or WebP image up to 12 MB. Photos stay in this browser. Place the markers independently in each photo. In a connected household, the junction anchors the power lines.</p><div class="columns">'+Object.entries(views).map(([k,v])=>`<div class="photoCard"><img src="${images[k]||'assets/'+k+'.png'}" alt="${v}"><h3>${v} · ${images[k]?'Local photo':'Sample'}</h3><div class="buttons">${action('upload:'+k,'Choose photo','secondary')}${action('position:'+k,'Position markers','link')}${images[k]?action('restore:'+k,'Use sample','link'):''}</div></div>`).join('')+'</div>')}
    <div class="columns">${panel(heading('Residence')+`<form id="profile"><label>Display name<input maxlength="48" name="name" required value="${esc(state.name)}"></label>${RavenWeather.field(state.location,state.weatherLocation)}<button class="primary">Save changes</button></form>`)}
    ${panel(heading('Data source',action('data','Format guide','link'))+sourceInfo()+dataActions()+'<p>Imports last until you refresh or close the import. Hardware control is disabled.</p>')}</div>
    ${panel(heading('RAVEN OS',badge('v3.0.0'))+'<p>Personal home dashboard</p>'+detailRow('Read replies aloud',action('speech',switched(state.spoken),'','aria-label="Read replies aloud" aria-pressed="'+state.spoken+'"'))+'<p>Typed commands are interpreted locally. Optional voice input may use your browser’s online speech service. No always-on listening.</p><p>Reading model from PRMGR Observatory Starter · <a href="LICENSE" target="_blank" rel="noopener">MIT license</a></p>')}
  </div>`;
}
const screens={overview,energy,security,climate,garage,automations,activity,devices:hmDevices,settings};
function render(){
  document.body.classList.toggle('firstRun',!state.started);
  if(!state.started)return hmWelcome();
  document.body.classList.toggle('household',state.household);
  if(state.household&&!hmPages.includes(page))page='overview';
  if(!state.household&&page==='devices')page='settings';
  sidebar();header();
  $('#content').innerHTML=(imported&&page!=='settings'?'<div class="importBar"><span>Imported readings · '+esc(dated(model.latest(imported).at))+' · File view</span>'+action('demo',state.household?'Close import':'Use demo','link')+'</div>':'')+screens[page]();
  if(page==='overview'&&state.household&&$('.dashboard'))$('.dashboard').insertAdjacentHTML('beforeend',RavenPlanner.card());
  globalThis.RavenContinuity?.mount();
  globalThis.RavenConnectivity?.mount();
  globalThis.RavenMonitor?.mount();
  wireMap();document.body.classList.toggle('full',wide);
  globalThis.RavenReplay?.mount();
  globalThis.RavenGuide?.mount();
}
function navigate(id){
  if(state.household&&!hmPages.includes(id))return toast('This screen is available in the demo only.');
  if(!state.household&&id==='devices')return hmHandle('setup');
  if(!Object.hasOwn(screens,id))return;
  closeModal();page=id;wide=false;editing=false;zoom=1;pan={x:0,y:0};
  document.body.classList.remove('menu');
  if(id==='activity'){state.read=Date.now();persist()}
  if(location.hash!=='#'+id)history.pushState(null,'','#'+id);
  render();scrollTo(0,0);$('#content').focus({preventScroll:true});
}
function change(key,value){
  if(key==='target')value=clamp(Math.round(value*10)/10,12,28);
  if(state[key]===value)return key==='target'?'Target is already '+value+'°C.':actions[key][0]+' already '+actions[key][value?2:1].toLowerCase()+'.';
  state[key]=value;state.mode='';
  const a=actions[key];
  const msg=key==='target'?'Target set to '+value+'°C':a[0]+' '+(key==='charging'&&value?'started':a[value?2:1].toLowerCase());
  log(msg,key==='target'?'climate':key==='locked'&&!value?'unlock':a[3],a?.[4]||'climate',key==='lights'?'gold':'cyan');render();return msg+'.';
}
function runScene(id){
  const scene=scenes[id];Object.assign(state,scene.set,{mode:id});
  log(scene.title+' scene activated',scene.icon,'automations');render();return scene.title+' scene activated. '+scene.desc;
}
function showModal(id,title,html){
  mode=id;modal.className=id;
  modal.innerHTML=heading(title,btn('close','close','Close dialog'))+html;
  modal.setAttribute('aria-label',title);
  if(!modal.open)modal.showModal();
}
function closeModal(){if(modal.open)modal.close();mode='';modal.replaceChildren();if(recorder)recorder.abort()}
function hardwareButton(){
  return action('hardware',icon('plus',17)+'Connect hardware','primary hwButton');
}
const hardwareOptions={
  homey:['Homey Pro','Local API key','devices'],
  assistant:['Home Assistant','Local access token','overview'],
  matter:['Matter','Wi-Fi or Thread','layers'],
  apple:['Apple Home',hmDirectApple?'Direct via HomeKit':'Matter or HomeKit','overview'],
  google:['Google Home','Matter or Nest','grid'],
  alexa:['Amazon Alexa','Matter or Alexa devices','audio']
};
const hardwareGuides={
  matter:{
    text:'For a new device, choose Add device in your hub’s app and scan its Matter code there. Thread accessories need a compatible Thread border router. If another app already manages the device, use its sharing option to create a fresh code.',
    links:[['Pair with Homey','https://support.homey.app/hc/en-us/articles/12934291420060'],['Pair with Home Assistant','https://www.home-assistant.io/integrations/matter/']]
  },
  apple:{
    text:'For a Matter accessory, open the Home Assistant companion app and choose Settings → Connectivity → Matter → Add device. Choose the option for an existing device, select Apple Home and follow the prompts. You can also use a temporary sharing code from Apple Home with a compatible hub.',
    extra:'Direct HomeKit access requires the native RAVEN iOS build. In this version, check the HomeKit Device guide before changing an existing pairing.',
    links:[['Share a Matter device','https://www.home-assistant.io/integrations/matter/#sharing-a-device-from-another-platform-with-home-assistant'],['HomeKit Device guide','https://www.home-assistant.io/integrations/homekit_controller/']]
  },
  google:{
    text:'In Google Home, open the Matter device. Under its settings, choose Linked Matter apps & services, then link another app or generate a temporary pairing code. Complete pairing in Homey or Home Assistant.',
    extra:'For a Nest device without Matter, check whether the Google Nest integration in Home Assistant supports it.',
    links:[['Google’s Matter guide','https://support.google.com/googlehome/answer/13127223?hl=en'],['Supported Nest devices','https://www.home-assistant.io/integrations/nest/']]
  },
  alexa:{
    text:'In the Alexa app, choose Devices and select a Matter device. Under Other Assistants and Apps, choose Add another. Use the temporary code in your hub’s app within 15 minutes.',
    extra:'For supported Echo devices, configure the Alexa Devices integration in Home Assistant first. Only compatible readings will appear here.',
    links:[['Alexa Devices guide','https://www.home-assistant.io/integrations/alexa_devices/'],['Matter setup','https://www.home-assistant.io/integrations/matter/']]
  }
};
function hardwareSetup(route){
  if(state.started&&!state.household)return RavenSuite.fromDemo();
  document.body.classList.remove('menu');
  if(Object.hasOwn(hmProviders,route)){
    if(!hmHosted){
      showModal('hardware',hardwareOptions[route][0],action('hardware','All connection options','link')+
        hmLocalSteps(route)+(!hmActive()?action('hardware-sample','Try sample meters','primary'):''));
      modal.scrollTop=0;return;
    }
    if(state.household){closeModal();return hmChooseProvider(route)}
    const welcome=$('#hmWelcome');
    const text=welcome?.elements.home.value.trim()||'My home';
    const place=welcome?.elements.place.value.trim()||'';
    return showModal('hardware','Set up your home',`<p>Save a local household profile, then connect ${hardwareOptions[route][0]}. You can edit these labels later in Settings.</p>
      <form class="hmForm" id="hardwareHome" data-provider="${route}">
        <label>Home name<input required maxlength="48" autocomplete="off" name="home" value="${esc(text)}"></label>
        ${RavenWeather.field(place,welcome?RavenWeather.selection(welcome):null)}
        <button class="primary">Continue to ${hardwareOptions[route][0]}${icon('next',16)}</button>
      </form>`);
  }
  const tile=k=>{
    const [label,detail,glyph]=hardwareOptions[k];
    return action('hardware:'+k,icon(glyph,22)+'<span><b>'+label+'</b><small>'+detail+'</small></span>'+icon('next',16),'hwTile hw-'+k);
  };
  const hubs='<div class="hwTiles">'+tile('homey')+tile('assistant')+'</div>';
  const help=hardwareGuides[route];
  if(help){
    const links=help.links.map(([text,url])=>'<a href="'+url+'" rel="noopener noreferrer" target="_blank">'+text+' ↗</a>').join('');
    showModal('hardware',hardwareOptions[route][0],`
      ${action('hardware','‹ All connection options','link')}
      <h3>1. Pair the device in your hub’s app</h3>
      <p>${help.text}</p>${help.extra?'<p>'+help.extra+'</p>':''}
      <div class="hwLinks">${links}</div>
      ${hmPairAssist(route)}
      <h3>2. Sync with RAVEN</h3>
      ${hmAppleActive()?'<p>You are connected to Apple Home. Disconnect in Devices before switching to a hub.</p>'+action('nav:devices','Manage devices','primary'):
        hmActive()&&!hm.sample?'<p>'+hmName()+' is connected. RAVEN checks for new devices and matches meters automatically every 30 seconds.</p>'+action('hardware-refresh','Sync from '+hmName(),'primary hwRefresh'):
        '<p>Choose the hub that lists your accessory. One connection brings in all compatible readings and matches meters to the dashboard.</p>'+hubs}
      <small class="hwNote">Keep pairing codes in the hub app. RAVEN reads compatible device states through one hub at a time.</small>`);
  }else{
    showModal('hardware','Connect hardware',`<p>Choose one connection per session. RAVEN checks for devices and readings every 30 seconds while open.</p>
      ${hmDirectApple?'<h3>Connect directly</h3><div class="hwTiles hmAppleTile">'+tile('apple')+'</div>':''}
      <h3>Connect a hub</h3>${hubs}
      <h3>Pair through a hub</h3><div class="hwTiles">${['matter','apple','google','alexa'].filter(k=>k!=='apple'||!hmDirectApple).map(tile).join('')}</div>
      ${hmMoreHardware()}
      ${!hmActive()?'<div class="buttons">'+action('hardware-sample','Try sample meters','secondary')+hmDownload()+'</div>':''}
      <small class="hwNote">${icon('lock',16)}<span>Read-only access. RAVEN doesn’t ask for your Apple, Google or Amazon password. Screens, scenes and account settings stay in their original apps.</span></small>`);
  }
  modal.scrollTop=0;
  modal.querySelector(route?'.link':'.hwTile').focus({preventScroll:true});
}
function showData(){
  showModal('dataDialog','Readings & files',`<p>Import a PRMGR Observatory v1 JSON file to view its readings until you close the import or reload. No hardware commands are sent.</p>
    ${sourceInfo()}${dataActions()}
    <h3>Example reading</h3><pre>${esc(JSON.stringify({schemaVersion:1,source:'Home meter',samples:[{at:new Date(fresh()).toISOString(),values:{solar:2100,siteLoad:1650,garage:350,gridNet:-450,batterySOC:72,hotWater:47,outdoor:8,compressor:null}}]},null,2))}</pre>
    <p>Use watts, °C, percent and Hz. Include a timezone on every timestamp. Up to 5,000 samples or 2 MB. Omit unknown values or use null. Imported data stays in this tab until refresh.</p>`);
}
function answer(topic){
  const v=nowValues(), b=finite(v.batterySOC)?v.batterySOC+'%':'unavailable', source=imported?'Imported sample, '+dated(model.latest(imported).at)+'. ':'';
  const kw=n=>finite(n)?power(n)+' kW':'unavailable';
  const solar='Solar generation is '+kw(v.solar)+'.', load='Total consumption is '+kw(v.siteLoad)+'.', battery='The home battery is at '+b+'.';
  if(state.household)return hmAnswer(topic,v,source||hmLabel()+'. ',solar,load,battery,kw);
  const security='The front door is '+(state.locked?'locked':'unlocked')+', the garage is '+(state.gate?'open':'closed')+' and the perimeter is '+(state.armed?'armed':'disarmed')+'.';
  const climate='It’s 21.5°C inside. Heating is '+(state.heat?'on with a target of '+state.target+'°C.':'off.');
  return ({
    solar:source+solar,usage:source+load,battery:source+battery,grid:source+gridLabel(v.gridNet)+' is '+kw(v.gridNet)+'.',
    security,climate,oil:'The simulated oil tank is 63% full.',time:'Your local time is '+dated(Date.now())+'.',
    garage:'The garage door is '+(state.gate?'open':'closed')+'. The EV is '+(state.charging?'charging':'plugged in with charging paused')+'.',
    lights:'Exterior lights are '+(state.lights?'on.':'off.'),
    briefing:security+' '+climate+' '+source+solar+' '+load+' '+battery,
    identity:'I’m RAVEN, your home assistant. I run a local set of home commands.',
    help:'Try “Show me energy”, “Is the front door locked?”, “Turn off exterior lights”, “Set heating to 20”, or “Activate night mode”.'
  })[topic];
}
function ask(){
  RavenAdvisor.reset();RavenIntelligence.reset();
  document.body.classList.remove('menu');
  showModal('assistant','Ask RAVEN',`<div class="welcome">${orb()}<p>What would you like to check?</p></div>
    <div id="chat" aria-live="polite"></div>
    <div class="prompts">${RavenIntelligence.prompts(RavenAdvisor.prompts()).map(t=>action('prompt:'+t,esc(t),'secondary')).join('')}</div>
    <form id="command"><input id="query" aria-label="Command" placeholder="Ask about your home…" maxlength="500" autocomplete="off" required>
    ${btn('mic','mic','Speak a command')}<button aria-label="Submit command" class="iconBtn primary">${icon('send')}</button></form>
    <small id="speechStatus">Local commands · ${state.household?'Read only':'Simulated controls'} · Optional microphone uses browser speech services.</small>`);
  $('#query').focus();
}
function respond(text){
  text=text.trim();if(!text)return;
  const r=ravenCommand(text);
  let reply=RavenIntelligence.answer(text)??globalThis.RavenCaretaker?.answer(text)??globalThis.RavenPowerLab?.answer(text)??RavenAdvisor.answer(text);
  if(reply==null){
  if(r.type==='page'){navigate(r.page);return}
  if(state.household&&['set','scene'].includes(r.type))reply='This household is read-only. No commands were sent.';
  else if(r.type==='set')reply=change(r.key,r.value);
  else if(r.type==='query')reply=answer(r.topic);
  else if(r.type==='scene')reply=runScene(r.scene);
  else reply='I didn’t recognize that command. '+answer('help');
  }
  if(!$('#chat'))return;
  $('.welcome').hidden=true;
  const chat=$('#chat');
  chat.insertAdjacentHTML('beforeend','<div class="myMsg">'+esc(text)+'</div><div class="reply">'+esc(reply)+'</div>');
  RavenIntelligence.offer(chat);chat.scrollTop=chat.scrollHeight;$('#query').value='';$('#query').focus();
  if(state.spoken&&'speechSynthesis' in window){
    speechSynthesis.cancel();const audio=new SpeechSynthesisUtterance(reply);audio.lang='en-US';speechSynthesis.speak(audio);
  }
}
function microphone(){
  const status=$('#speechStatus'), Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Speech){status.textContent='Voice input is unavailable in this browser. Type a command instead.';return}
  if(recorder){recorder.stop();return}
  try{
    const r=recorder=new Speech();r.lang='en-US';r.interimResults=false;r.continuous=false;
    r.onresult=e=>{if(mode==='assistant'){$('#query').value=e.results[0][0].transcript;status.textContent='Check your command, then press Enter to run it.';$('#query').focus()}};
    r.onerror=()=>{status.textContent='No voice input. Check microphone permissions or type a command.'};
    r.onend=()=>{recorder=null;if(status.textContent==='Listening…')status.textContent='Listening stopped.'};
    r.start();status.textContent='Listening…';
  }catch{recorder=null;status.textContent='Microphone unavailable. Type a command instead.'}
}
async function handle(id){
  const [cmd,arg]=id.split(':');
  switch(cmd){
    case 'studio':return RavenStudio.open(arg);
    case 'suite':return RavenSuite.handle(arg);
    case 'hm':return hmHandle(arg);
    case 'hardware':return hardwareSetup(arg);
    case 'hardware-sample':{
      if(hm.pending||hmActive())return;
      closeModal();
      if(!state.household){
        const welcome=$('#hmWelcome');
        state={...state,name:welcome?.elements.home.value.trim()||'My home',
          weatherLocation:welcome?RavenWeather.selection(welcome):null,location:welcome?.elements.place.value.trim()||'',household:true,started:true,bindings:{},log:[],routines:[]};
      }
      return hmLoadPreview();
    }
    case 'hardware-refresh':navigate('devices');return hmUpdate(true);
    case 'nav':return navigate(arg);
    case 'menu':document.body.classList.add('menu');return;
    case 'menu-close':document.body.classList.remove('menu');return;
    case 'close':return closeModal();
    case 'ask':return ask();
    case 'mic':return microphone();
    case 'prompt':return respond(arg);
    case 'speech':state.spoken=!state.spoken;persist();render();return;
    case 'tariff':return RavenInsights.edit();
    case 'data':return showData();
    case 'alerts':
      state.read=Date.now();persist();header();
      return showModal('alerts','Notifications',events('all',6)+action('nav:activity','View activity log','secondary'));
    case 'toggle':return toast(change(arg,!state[arg]));
    case 'cooler':return toast(change('target',state.target-.5));
    case 'warmer':return toast(change('target',state.target+.5));
    case 'scenes':return showModal('scenes','Scenes',sceneList());
    case 'scene':closeModal();runScene(arg);return toast(scenes[arg].title+' scene activated');
    case 'run':return runScene(state.routines.find(r=>r.id===Number(arg)).scene);
    case 'enable':{const r=state.routines.find(r=>r.id===Number(arg));r.on=!r.on;persist();render();return}
    case 'remove':state.routines=state.routines.filter(r=>r.id!==Number(arg));persist();render();return toast('Routine removed');
    case 'weather-location':{
      showModal('wxDialog','Choose weather location','<form id="weatherLocation" class="hmForm">'+
        RavenWeather.field(state.location,state.weatherLocation)+'<div class="buttons"><button class="primary">Save location</button>'+
        (state.weatherLocation?action('weather-clear','Remove weather','link'):'')+'</div></form>');
      const input=$('#weatherLocation [name="place"]');
      input.focus();input.select();return;
    }
    case 'weather-clear':state.weatherLocation=null;state.location='';persist();closeModal();return header();
    case 'flow':return RavenFlow.details();
    case 'flow-toggle':state.flow=state.flow===false;closeModal();persist();return renderMap();
    case 'flow-edit':closeModal();state.flow=true;return handle('edit');
    case 'layers':$('.layers').hidden=!$('.layers').hidden;$('.viewBtn').setAttribute('aria-expanded',!$('.layers').hidden);return;
    case 'property':return propertyView?.handle(arg);
    case 'design':propertyView?.photos();state.propertyMode='design';state.design=true;editing=false;persist();return renderMap();
    case 'view':state.propertyMode='photo';state.design=false;propertyView?.photos();state.view=arg;editing=false;persist();resetZoom();return renderMap();
    case 'markers':state.markers=!state.markers;editing=false;persist();return renderMap();
    case 'wide':wide=!wide;resetZoom();return renderMap();
    case 'in':zoom=Math.min(3,zoom+.5);return position();
    case 'out':zoom=Math.max(1,zoom-.5);return position();
    case 'center':return resetZoom();
    case 'position':state.propertyMode='photo';state.design=false;propertyView?.photos();state.view=arg;navigate('overview');wide=true;
    case 'edit':state.propertyMode='photo';state.design=false;propertyView?.photos();wide=true;editing=true;selected=0;state.markers=true;resetZoom();return renderMap();
    case 'select':selected=Number(arg);return renderMap();
    case 'edit-reset':delete state.positions[state.view];persist();return renderMap();
    case 'edit-done':editing=false;wide=false;resetZoom();persist();renderMap();return toast('Marker positions saved');
    case 'upload':activeField=arg;$('#photo').click();return;
    case 'restore':return showModal('restore','Restore the sample?',`<p>This removes the local photo and resets the marker positions for this view.</p><div class="buttons">${action('close','Cancel','secondary')}${action('delete-photo:'+arg,'Restore sample','primary')}</div>`);
    case 'delete-photo':
      await photoDb('delete',arg);URL.revokeObjectURL(images[arg]);delete images[arg];delete state.positions[arg];persist();closeModal();render();return;
    case 'demo':imported=null;closeModal();render();return toast(state.household?'File closed':'Demo readings restored');
    case 'import':$('#json').click();return;
    case 'export':{
      const data=readings();
      const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),link=document.createElement('a');
      link.href=url;link.download='RAVEN-'+(imported||state.household?'readings':'demo')+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);return;
    }
  }
}
function problem(e){
  showModal('problem','Unable to complete that action','<p>'+esc(e.message||'Try again in this browser.')+'</p>'+action('close','Close','secondary'));
}
document.addEventListener('click',e=>{
  const hit=e.target.closest('[data-action]');
  if($('.layers')&&!e.target.closest('.layers,.viewBtn')){$('.layers').hidden=true;$('.viewBtn').setAttribute('aria-expanded','false')}
  if(hit){e.preventDefault();handle(hit.dataset.action).catch(problem);return}
  if(editing&&e.target.closest('.plane')){
    const box=$('.plane').getBoundingClientRect();
    const arr=state.positions[state.view]=mapPoints();
    arr[selected]=[clamp((e.clientX-box.x)/box.width*100,2,98),clamp((e.clientY-box.y)/box.height*100,3,97)];
    persist();renderMap();return;
  }
  if(e.target===modal){
    const b=modal.getBoundingClientRect();
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)closeModal();
  }
});
document.addEventListener('pointerdown',e=>{
  const plane=e.target.closest('.plane');
  if(plane&&zoom>1&&!editing&&!e.target.closest('button')){
    drag={x:e.clientX-pan.x,y:e.clientY-pan.y};plane.setPointerCapture(e.pointerId);
  }
});
document.addEventListener('pointermove',e=>{
  if(drag){pan={x:e.clientX-drag.x,y:e.clientY-drag.y};position()}
  const g=e.target.closest('.graph');
  if(g){const box=g.querySelector('.plot').getBoundingClientRect();inspectGraph(g,clamp((e.clientX-box.left)/box.width,0,1))}
});
for(const evt of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(evt,()=>drag=null);
function hideTip(g){g.querySelector('output').hidden=g.querySelector('.cursor').hidden=true}
for(const type of ['pointerout','focusout'])document.addEventListener(type,e=>{
  const g=e.target.closest('.graph');if(g&&!g.contains(e.relatedTarget))hideTip(g);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(modal.open)return;
    if($('.layers')&&!$('.layers').hidden)return handle('layers');
    if(editing)return handle('edit-done');
    if(wide)return handle('wide');
    return handle('menu-close');
  }
  if(editing&&e.target.closest('.plane .pin')&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();
    selected=Number(e.target.closest('.pin').dataset.action.split(':')[1]);
    const arr=state.positions[state.view]=mapPoints(),p=arr[selected];
    p[0]=clamp(p[0]+(e.key==='ArrowRight')-(e.key==='ArrowLeft'),2,98);
    p[1]=clamp(p[1]+(e.key==='ArrowDown')-(e.key==='ArrowUp'),3,97);
    persist();renderMap();$('.pin'+selected)?.focus();return;
  }
  if(state.started&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();ask()}
  const g=e.target.closest('.graph');
  if(g&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();inspectGraph(g,1,e.key==='ArrowLeft'?-1:1)}
});
modal.addEventListener('cancel',()=>{mode='';modal.replaceChildren();if(recorder)recorder.abort()});
document.addEventListener('submit',e=>{
  e.preventDefault();
  if(e.target.id.startsWith('hm'))return hmSubmit(e.target).catch(problem);
  const f=new FormData(e.target);
  if(e.target.id==='hardwareHome'){
    const name=f.get('home').trim();
    if(!name)return toast('Enter a home name');
    const provider=e.target.dataset.provider;
    state={...defaults,name,location:f.get('place').trim(),weatherLocation:RavenWeather.selection(e.target),started:true,household:true,log:[],routines:[],positions:{},bindings:{}};
    if(!persist())toast('Storage unavailable. Changes apply to this tab only.');
    imported=null;closeModal();return hmChooseProvider(provider);
  }
  if(e.target.id==='command')return respond($('#query').value);
  if(e.target.id==='weatherLocation'){
    const place=RavenWeather.selection(e.target);
    if(!place)return toast('Choose a search result or use your current location.');
    state.weatherLocation=place;state.location=place.name;
    const saved=persist();closeModal();header();return toast(saved?'Weather location saved':'Location applies to this tab only');
  }
  if(e.target.id==='profile'){
    if(!f.get('name').trim())return toast('Enter a name');
    state.name=f.get('name').trim();state.location=f.get('place').trim();state.weatherLocation=RavenWeather.selection(e.target);
    toast(persist()?'Residence saved':'Changes apply to this tab only');render();
  }
  if(e.target.id==='schedule'){
    const time=f.get('time'),scene=f.get('scene');
    if(state.routines.some(r=>r.time===time))return toast('A scene is already scheduled for this time');
    state.routines.push({time,scene,id:++state.index,on:true,last:''});state.routines.sort((a,b)=>a.time.localeCompare(b.time));
    persist();render();toast('Daily routine added');
  }
});
document.addEventListener('change',async e=>{
  const el=e.target;
  if(el.id==='pinChoice'){selected=Number(el.value);renderMap();$('#pinChoice')?.focus();return}
  if(el.id==='range'){range=Number(el.value);render();return}
  if(el.id==='filter'){logFilter=el.value;render();return}
  if(!['json','photo'].includes(el.id)||!el.files.length)return;
  const file=el.files[0];el.value='';
  try{
    if(el.id==='json'){
      if(file.size>2e6)throw Error('Choose a JSON file smaller than 2 MB.');
      let data;try{data=JSON.parse(await file.text())}catch{throw Error('The selected file is not valid JSON.')}
      imported=model.validate(data);closeModal();navigate('energy');toast('Imported '+imported.samples.length+' samples');
    }else{
      const k=activeField;
      if(file.size>12e6||!['image/jpeg','image/webp','image/png'].includes(file.type))throw Error('Choose a JPG, WebP or PNG up to 12 MB.');
      const im=new Image();im.src=URL.createObjectURL(file);
      try{await im.decode();await photoDb('put',k,file)}catch{URL.revokeObjectURL(im.src);throw Error('Could not decode or save this photo. Check browser storage and try a smaller image.')}
      if(images[k])URL.revokeObjectURL(images[k]);
      images[k]=im.src;delete state.positions[k];state.view=k;persist();
      navigate('overview');wide=true;handle('edit');
    }
  }catch(err){problem(err)}
});
window.addEventListener('raven-capture',event=>{
  if(!state.started){
    if(!event.detail?.saved)return;
    const welcome=$('#hmWelcome');
    state={...defaults,name:welcome?.elements.home.value.trim()||'My home',
      weatherLocation:welcome?RavenWeather.selection(welcome):null,location:welcome?.elements.place.value.trim()||'',
      started:true,household:true,bindings:{},positions:{},log:[],routines:[]};
  }
  state.design=!!event.detail?.saved;
  state.propertyMode=state.design?'design':'house';
  if(state.design)propertyView?.photos();
  else if(propertyView)propertyView.handle('reset');
  persist();navigate('overview');
});
window.addEventListener('resize',position);
window.addEventListener('popstate',()=>{const p=location.hash.slice(1);navigate(Object.hasOwn(screens,p)?p:'overview')});
function tick(){
  if(!state.started)return;
  propertyView?.refresh();
  const flow=$('.flowLayer[data-source="Live"],.flowBtn[data-source="Live"]');
  if(flow&&!editing&&RavenFlow.status()!=='Live')renderMap();
  const time=stamp(Date.now());
  if(state.household){if($('.clock b').textContent!==time)header();return}
  if($('.clock b').textContent!==time){
    if(!imported&&Date.parse(model.latest(base).at)!==fresh()&&['overview','climate','energy','garage'].includes(page)&&!editing&&!document.activeElement?.matches('input,select'))render();
    else header();
  }
  const day=fmt({day:'numeric',month:'numeric',year:'numeric'}).format(Date.now());
  for(const r of state.routines)if(r.on&&r.last!==day&&r.time===time){r.last=day;runScene(r.scene);toast(scenes[r.scene].title+' routine ran')}
}
if(Object.hasOwn(screens,location.hash.slice(1)))page=location.hash.slice(1);
if(state.started)startDemoLog();
render();
hmStart();
RavenWeather.start();
if(state.started&&location.hash==='#studio'){history.replaceState(null,'',location.pathname);RavenStudio.open()}
if(state.started&&location.hash==='#guide'){history.replaceState(null,'',location.pathname);RavenGuide.open()}
if(hmHosted&&/^#connect-(homey|assistant)$/.test(location.hash)){
  const provider=location.hash.slice(9);
  history.replaceState(null,'',location.pathname);
  hardwareSetup(provider);
}
if(!globalThis.RavenNative&&!hmHosted&&!residence&&(location.protocol==='https:'||location.hostname==='localhost')&&'serviceWorker' in navigator){
  navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(reg=>globalThis.RavenUpdates?.start(reg)).catch(()=>{});
}
Promise.all(Object.keys(views).map(async k=>{
  try{const img=await photoDb('get',k);if(img&&!images[k])images[k]=URL.createObjectURL(img)}catch{}
})).then(()=>{if(Object.keys(images).length){if(page==='overview')renderMap();else if(page==='settings')render()}});
tick();setInterval(tick,10000);

