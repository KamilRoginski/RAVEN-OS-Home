'use strict';
globalThis.RavenLens=(()=>{
  // Match a small patch of luminance differences. No camera images leave this tab.
  function patch(data,w,h,x,y){
    x=Math.round(x);y=Math.round(y);if(x<5||y<5||x>=w-5||y>=h-5)return null;
    const a=[];let total=0;
    for(let i=-5;i<=5;i+=2)for(let j=-5;j<=5;j+=2){
      const k=((y+i)*w+x+j)*4;
      const l=(data[k]+2*data[k+1]+data[k+2])/4;total+=l;a.push(l);
    }
    const m=total/a.length;
    return a.map(l=>l-m);
  }
  function track(data,w,h,x,y,t){
    if(!t||t.reduce((s,n)=>s+Math.abs(n),0)<360)return null;
    let best=Infinity,point=null;
    for(let j=-7;j<=7;j++)for(let i=-7;i<=7;i++){
      const a=patch(data,w,h,x+i,y+j);if(!a)continue;
      let error=(i*i+j*j)*.07;
      for(let k=0;k<a.length;k++)error+=Math.abs(t[k]-a[k])/a.length;
      if(error<best){point=[x+i,y+j];best=error}
    }
    return best<18?point:null;
  }
  function price(watts,rate){
    return Number.isFinite(watts)&&watts>=0&&Number.isFinite(rate)&&rate>=0?watts*rate/1000:null;
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={patch,track,price};
  function open(){
    const S=RavenStudio;
    S.view('Camera view',
      '<div class="rsBar"><button class="primary" id="lnStart">Start camera</button><button class="secondary" id="lnPhoto">Use photo</button><input type="file" id="lnFile" hidden accept="image/png,image/webp,image/jpeg"><button class="secondary" id="lnStop" disabled>Stop camera</button></div>'+
      '<div id="lnStage"><video playsinline muted autoplay hidden></video><img alt="Local camera reference" hidden><div class="lnBlank">Choose a view, then tap a distinct edge to pin a reading.</div>'+
      '<div id="lnModel" hidden>'+S.stageHtml+'</div><div id="lnPointer"><i></i><div id="lnCard"></div></div></div>'+
      '<div class="rsBar"><button id="lnDevice" class="rsChip" aria-pressed="true">Device label</button><button id="lnDesk" class="rsChip" aria-pressed="false">Tabletop house</button><button id="lnCenter" class="rsChip">Center</button></div>'+
      '<div class="rsFields"><label id="lnSelect">Choose a reading<select id="lnOptions"></select></label><label id="lnScale" hidden>Model size<input type="range" min="25" max="86" value="54"></label></div>'+
      '<div id="lnStatus" role="status" class="rsReadout">Camera off. A still photo works without camera access.</div>'+
      '<p>Video stays on this device. Choose the correct reading manually. The marker follows nearby visual edges during small movements and may drift. The tabletop view is a screen overlay. It cannot measure distance.</p>'+
      '<div class="rsBar"><button class="secondary" data-action="studio:maintenance" id="lnCare">Check equipment</button><button class="secondary" data-action="studio:replay">Open history</button></div>');
    const box=$('#lnStage'),card=$('#lnCard'),pointer=$('#lnPointer'),vid=box.querySelector('video'),img=box.querySelector('img'),blank=box.querySelector('.lnBlank');
    const sel=$('#lnOptions'),note=$('#lnStatus'),desk=$('#lnModel'),owner=hm;
    $('#lnCare').hidden=!globalThis.RavenMaintenance;
    const pool=hmOptions().filter(o=>o.c&&o.d).slice(0,512);
    const entries=pool.length?pool.map(o=>[o.d.name+' · '+o.c.title,o.id]):[['Home consumption','siteLoad'],['Solar production','solar'],['Grid exchange','gridNet']];
    entries.forEach(([name],i)=>sel.add(new Option(name,String(i))));
    let stream,url,alive=true,attempt=0,target=null,mini=false,model=false,x=.5,y=.52;
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
    canvas.width=160;canvas.height=120;
    function draw(){
      const [name,id]=entries[+sel.value]||entries[0];
      let value,units='W',source='No current reading',watts;
      const sample=hm.sample||!state.household,age=Date.now()-Date.parse(hm.at);
      const ok=!imported&&owner===hm&&!hm.error&&(sample||hm.session&&age>=-5000&&age<90000);
      if(ok&&pool.length){
        const o=hmOptions().find(q=>q.id===id);
        if(o?.d.available&&Number.isFinite(o.c.value)&&!hmStale(o.c,sample?Date.parse(hm.at):Date.now())){
          value=o.c.value;units=o.c.units;watts=value*hmWatts[units];
        }
      }else if(ok&&!pool.length){value=nowValues()[id];watts=value}
      if(Number.isFinite(value))source=sample?'Sample':'Live';
      const cost=price(watts,state.tariff?.buy);
      card.replaceChildren();
      for(const [tag,text] of [['small',name],['b',Number.isFinite(value)?Number(value.toFixed(2))+' '+(units||''):'—'],['small',source+(cost!=null?' · '+cost.toFixed(2)+' '+state.tariff.currency+'/h at buy rate':'')]]){
        const el=document.createElement(tag);el.textContent=text;card.append(el);
      }
    }
    function place(){
      const w=box.clientWidth,h=box.clientHeight;
      pointer.style.left=x*100+'%';pointer.style.top=y*100+'%';
      const left=Math.max(6,Math.min(w-card.offsetWidth-6,x*w-card.offsetWidth/2));
      card.style.left=left-x*w+'px';card.style.top=(y*h>card.offsetHeight+22?-card.offsetHeight-17:16)+'px';
      desk.style.width=$('#lnScale input').value+'%';
      desk.style.left=Math.max(0,Math.min(w-desk.offsetWidth,x*w-desk.offsetWidth/2))+'px';
      desk.style.top=Math.max(0,Math.min(h-desk.offsetHeight,y*h-desk.offsetHeight*.8))+'px';
    }
    function stop(){
      attempt++;target=null;stream?.getTracks().forEach(t=>t.stop());stream=null;
      vid.srcObject=null;vid.hidden=true;$('#lnStop')?.setAttribute('disabled','');
      if(url){URL.revokeObjectURL(url);url=null}
      img.removeAttribute('src');img.hidden=true;blank.hidden=false;
      ctx.clearRect(0,0,160,120);
    }
    const observer=new ResizeObserver(place);observer.observe(box);
    const update=setInterval(()=>{if(alive){draw();place()}},2000);
    function frame(){
      if(!stream||!vid.videoWidth||vid.readyState<2)return null;
      const ar=box.clientWidth/box.clientHeight,v=vid.videoWidth/vid.videoHeight;
      const w=vid.videoWidth*Math.min(1,ar/v),h=vid.videoHeight*Math.min(1,v/ar);
      ctx.drawImage(vid,(vid.videoWidth-w)/2,(vid.videoHeight-h)/2,w,h,0,0,160,120);
      return ctx.getImageData(0,0,160,120).data;
    }
    const tracking=setInterval(()=>{
      if(!target||document.hidden)return;
      const img=frame(),pos=img&&track(img,160,120,Math.round(x*160),Math.round(y*120),target);
      if(pos){x=pos[0]/160;y=pos[1]/120;place()}
      else{target=null;note.textContent='Tracking lost. Tap a high-contrast detail to reattach.'}
    },95);
    const pause=()=>{if(document.hidden&&stream){stop();note.textContent='Camera paused. Start it again to resume.'}};
    document.addEventListener('visibilitychange',pause);
    S.lifetime(box,()=>{alive=false;stop();observer.disconnect();clearInterval(update);clearInterval(tracking);document.removeEventListener('visibilitychange',pause)});
    $('#lnStart').onclick=async()=>{
      stop();const n=attempt;note.textContent='Waiting for camera permission…';
      try{
        const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
        if(!alive||n!==attempt||document.hidden){s.getTracks().forEach(t=>t.stop());return}
        stream=s;vid.srcObject=s;vid.hidden=false;blank.hidden=true;await vid.play();
        if(!alive||attempt!==n)return;
        $('#lnStop').disabled=false;note.textContent='Camera on · Tap an appliance or a tabletop edge to anchor the overlay.';
        s.getVideoTracks()[0]?.addEventListener('ended',()=>{if(stream===s){stop();note.textContent='Camera disconnected.'}});
      }catch{if(alive&&n===attempt){stop();note.textContent='Camera unavailable. Check site permissions or choose a photo.'}}
    };
    $('#lnStop').onclick=()=>{stop();note.textContent='Camera off.'};
    $('#lnPhoto').onclick=()=>$('#lnFile').click();
    $('#lnFile').onchange=e=>{
      const file=e.target.files[0];e.target.value='';if(!file)return;
      if(!['image/jpeg','image/webp','image/png'].includes(file.type)||file.size>25000000){note.textContent='Choose a JPEG, PNG or WebP under 25 MB.';return}
      stop();url=URL.createObjectURL(file);img.src=url;img.hidden=false;blank.hidden=true;
      note.textContent='Local photo · Tap anywhere to place the overlay. The image is discarded on close.';
      img.onerror=()=>{if(url){stop();note.textContent='Unable to display this photo.'}};
    };
    function showMini(on){
      mini=on;pointer.hidden=on;desk.hidden=!on;$('#lnSelect').hidden=on;$('#lnScale').hidden=!on;
      $('#lnDevice').setAttribute('aria-pressed',String(!on));$('#lnDesk').setAttribute('aria-pressed',String(on));
      place();
      if(on&&!model){
        model=true;S.stage(()=>{},{el:desk.querySelector('.rsScene'),camera:'camera'}).catch(()=>{note.textContent='Choose a house design first.'});
      }
    }
    $('#lnDesk').onclick=()=>showMini(true);$('#lnDevice').onclick=()=>showMini(false);
    $('#lnScale').oninput=place;sel.onchange=()=>{draw();place()};
    $('#lnCenter').onclick=()=>{target=null;x=.5;y=.52;place()};
    box.onclick=e=>{
      if(mini&&desk.contains(e.target))return;
      const r=box.getBoundingClientRect();x=(e.clientX-r.left)/r.width;y=(e.clientY-r.top)/r.height;
      const data=frame();target=data&&patch(data,160,120,x*160,y*120);place();
      note.textContent=target?'Following this detail · Tap again to correct drift.':'Marker placed on screen. Drag the model to orbit in tabletop view.';
    };
    draw();place();
  }
  return {open};
})();
