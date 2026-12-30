'use strict';
// A single tab operates one household at a time. Never use a display label
// as an identifier, and never enumerate the owner's separate private key.
globalThis.RavenSuite=(()=>{
  const base='raven:home:v2',active='raven.activeHome',validId=id=>typeof id==='string'&&/^[a-f0-9]{16}$/.test(id);
  const key=suffix=>profileStore+':'+suffix;
  const store=id=>validId(id)?base+':'+id:base;
  const makeId=()=>Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>n.toString(16).padStart(2,'0')).join('');
  function homes(){
    const list=[];
    try{
      for(let i=0;i<localStorage.length;i++){
        const k=localStorage.key(i);
        if(k!==base&&!/^raven:home:v2:[a-f0-9]{16}$/.test(k))continue;
        let h;try{h=JSON.parse(localStorage.getItem(k))}catch{continue}
        if(h?.started&&typeof h.name==='string')list.push({id:k===base?'':k.slice(base.length+1),name:h.name.slice(0,48)});
      }
    }catch{}
    return list;
  }
  async function switchHome(id){
    if(id!==''&&!validId(id))throw Error('Choose a local home.');
    if(hm.pending)throw Error('Wait for the current hardware check to finish.');
    if(id)sessionStorage.setItem(active,id);else sessionStorage.removeItem(active);
    await hmClose();
    location.replace(new URL('index.html',location.href).href);
  }
  function button(id,text,cls='secondary',attr=''){return action('suite:'+id,text,cls,attr)}
  function fromDemo(){
    showModal('suiteDialog','Connect your own home','<p>Set up a separate home for your hardware. Your demo, photos and any designs stay in the current profile.</p><div class="buttons">'+
      button('new','Set up my home','primary')+button('close','Stay in demo','link')+'</div>');
  }
  function picker(){
    const list=homes();
    showModal('suiteDialog','Your homes','<p>Each home has separate settings, photos and meter choices. Switching ends this tab’s hardware session. Anyone using this browser profile can open these homes.</p>'+
      '<div class="rsHomes">'+(residence?'<div>'+esc(state.name)+badge('Private')+'</div>':'')+
      list.map(h=>h.id===homeId&&!residence?'<div>'+esc(h.name)+badge('Current')+'</div>':
        button('open-'+h.id,esc(h.name)+icon('next',16),'rsOpen')).join('')+'</div>'+
      '<div class="buttons">'+button('new','Add another home','primary')+button('close','Cancel','link')+'</div>');
  }
  function cleanLayout(layout){
    if(!Array.isArray(layout))return [];
    const result=[];
    for(const entry of layout){
      if(!Number.isInteger(entry?.slot)||entry.slot<0||entry.slot>18||result.some(x=>x.slot===entry.slot))continue;
      result.push({slot:entry.slot,full:entry.full===true,hidden:entry.hidden===true&&entry.slot!==0});
    }
    return result;
  }
  function layoutName(){return !state.household?'demo':residence&&!imported&&!hmHasData()?'profile':'meters'}
  function entries(){
    const grid=$('.dashboard');
    if(!grid)return [];
    const items=[...grid.children].filter(el=>el.matches('.panel,.map'));
    const layout=cleanLayout(state.layouts?.[layoutName()]);
    const result=layout.filter(x=>x.slot<items.length);
    items.forEach((element,slot)=>{
      if(!result.some(item=>item.slot===slot))result.push({slot,hidden:false,full:false});
    });
    return result.map(item=>({...item,element:items[item.slot],title:item.slot===0?'Property':items[item.slot].querySelector('h2')?.textContent||'Card '+item.slot}));
  }
  function apply(){
    const grid=$('.dashboard');
    if(!grid)return;
    const list=entries();
    list.forEach(({element,hidden,full},order)=>{
      element.hidden=hidden;
      element.style.order=order;
      element.style.gridColumn=full?'1 / -1':'';
    });
    grid.classList.toggle('rsStack',list.filter(e=>!e.hidden).length===1);
    grid.classList.toggle('rsCustom',list.some((item,index)=>item.full||item.hidden||item.slot!==index));
  }
  function layout(){
    if(page!=='overview')navigate('overview');
    let list=entries(),from=null;
    const group=layoutName();
    showModal('suiteDialog','Arrange overview','<p>Drag rows or use the arrows. Choose a full row for a larger view. The property always stays available.</p><div id="rsSort"></div><div class="buttons">'+
      '<button class="primary" type="button" id="rsSave">Save layout</button><button type="button" class="secondary" id="rsDefault">Reset</button></div>');
    const target=$('#rsSort');
    function move(a,b){if(!Number.isInteger(a)||b<0||b>=list.length)return;list.splice(b,0,list.splice(a,1)[0]);draw()}
    function draw(){
      target.innerHTML=list.map(({title,hidden,full,slot},i)=>'<div draggable="true" class="rsDrag" data-num="'+i+'"><strong>'+esc(title)+'</strong><div>'+
        [['up','↑',i===0,'Move up'],['down','↓',i===list.length-1,'Move down'],['full',full?'Full row':'Normal',false,'Toggle full width'],['show',hidden?'Show':'Hide',slot===0,'Toggle visibility']].map(([id,label,disabled,help])=>
        '<button type="button" title="'+help+'" aria-label="'+help+' '+esc(title)+'" data-opt="'+id+'" '+(disabled?'disabled':'')+'>'+label+'</button>').join('')+'</div></div>').join('');
      for(const row of target.children){
        const i=+row.dataset.num;
        row.ondragstart=e=>{from=i;e.dataTransfer.setData('text/plain',String(i))};
        row.ondragend=()=>{from=null};
        row.ondragover=e=>{if(from!=null)e.preventDefault()};
        row.ondrop=e=>{e.preventDefault();move(from,i);from=null};
        row.onclick=e=>{
          const opt=e.target.dataset.opt;if(!opt)return;
          if(opt==='up'||opt==='down'){move(i,i+(opt==='up'?-1:1));return}
          if(opt==='show')list[i].hidden=!list[i].hidden;
          if(opt==='full')list[i].full=!list[i].full;
          draw();
        };
      }
    }
    draw();
    $('#rsDefault').onclick=()=>{list.sort((a,b)=>a.slot-b.slot);list.forEach(x=>{x.hidden=x.full=false});draw()};
    $('#rsSave').onclick=()=>{
      state.layouts={...state.layouts,[group]:cleanLayout(list)};
      const saved=persist();closeModal();apply();position();window.dispatchEvent(new Event('resize'));
      toast(saved?'Overview updated':'Layout changed for this tab');
    };
  }
  function settings(){
    const details=(title,desc,id,glyph)=>button(id,icon(glyph,20)+'<span><b>'+title+'</b><small>'+desc+'</small></span>'+icon('next',17),'rsItem');
    return panel(heading('Make it yours',badge('Local'))+'<div class="rsTools">'+
      details('Your homes','Switch profiles or set up another address','homes','overview')+
      details('Arrange overview','Move, expand or hide dashboard cards','layout','layers')+
      (globalThis.RavenCapture?details('Design your house','Use your own photos or video','design','garage'):'')+
  (globalThis.RavenVisuals?details('3D quality and scans','Graphics settings and local PLY viewer','visuals','layers'):'')+
      (globalThis.RavenAccess?details('Live sharing','Pair one read-only viewer for 15 minutes','access','devices'):'')+
      details('Family and guest views','Choose readings for a private copy','family','devices')+
      (globalThis.RavenVault?details('Backup and restore','Move a home with a passphrase','backup','lock'):'')+
      (globalThis.RavenPlanner?details('Energy planner','Solar outlook, fuel and maintenance','plan','sun'):'')+
      '</div>');
  }
  function clean(){
    localStorage.removeItem(key('capture'));
  localStorage.removeItem(key('graphics'));
    if(residence)localStorage.removeItem('raven.private.solar.v1');
  }
  function handleSuite(arg){
    if(arg==='homes')return picker();
    if(arg==='new')return switchHome(makeId());
    if(arg.startsWith('open-'))return switchHome(arg.slice(5));
    if(arg==='layout')return layout();
    if(arg==='close')return closeModal();
    if(arg==='plan')return RavenPlanner.open();
    if(arg==='access')return RavenAccess.open();
    if(arg==='family')return RavenFamily.open();
    if(arg==='guest')return RavenFamily.read();
    if(arg==='backup')return RavenVault.open();
    if(arg==='design')return RavenCapture.open();
  if(arg==='visuals')return RavenVisuals.open();
  }
  return {key,store,homes,makeId,validId,switchHome,fromDemo,apply,clean,cleanLayout,settings,handle:handleSuite};
})();

