'use strict';
globalThis.RavenStudio=(()=>{
  // Each release exposes only the tools that are actually present.
  const entries=[
    ['Replay','Time Machine','history','Scrub through power, weather and sensor events.'],
    ['Guide','Living Agents','office','Follow a guided inspection on your house.'],
    ['Utilities','X-ray view','layers','Trace power, water and heating routes.'],
    ['Lens','Camera view','eye','Pin a live device reading in the room.'],
    ['Blackout','Blackout simulator','battery','Test how long essential loads could last.'],
    ['Climate','Weather & patrol','weather','See the sky change or inspect the perimeter.'],
    ['Renovate','Renovation studio','garage','Try solar, a canopy or new paving in 3D.'],
    ['Vehicles','Vehicle intelligence','car','Plan charging, solar range and departure.'],
    ['Maintenance','Predictive care','devices','Look for changes in your equipment.'],
    ['Intelligence','RAVEN Intelligence','audio','Ask a question and explore the evidence.'],
    ['Companion','Pet care','activity','Keep track of routines, meals and check-ins.']
  ];
  const pointNames={house:'Home',solar:'Solar',roof:'Roof',cabinet:'Distribution',garage:'Garage',pergola:'Canopy',stairs:'Entry',garden:'Garden',grid:'Grid',battery:'Battery',gate:'Gate'};
  const key=name=>RavenSuite.key('studio-'+name);
  function load(name,defaultValue){
    try{return JSON.parse(localStorage.getItem(key(name)))??defaultValue}catch{return defaultValue}
  }
  function save(name,value){
    try{if(value==null)localStorage.removeItem(key(name));else localStorage.setItem(key(name),JSON.stringify(value));return true}
    catch{toast('Storage unavailable. Changes apply to this view only.');return false}
  }
  function all(){return entries.filter(([id])=>typeof globalThis['Raven'+id]?.open==='function')}
  function clear(){for(const [id] of all())globalThis['Raven'+id].clear?.()}
  function open(id){
    document.body.classList.remove('menu');
    const chosen=all().find(([name])=>name.toLowerCase()===id);
    if(chosen){
      const result=globalThis['Raven'+chosen[0]].open();
      if(modal.open&&!modal.querySelector('.rsBack')){
        modal.querySelector('.heading')?.insertAdjacentHTML('afterend',action('studio','‹ Home studio','link rsBack'));
      }
      return result;
    }
    const tools=all();
    showModal('rsStudio','Home studio',
      '<div class="rsIntro"><div><small>'+esc(state.name)+'</small><h3>Explore your home</h3><p>Choose a view or try a change before you make it.</p></div>'+
      '<svg viewBox="0 0 170 110" fill="none" stroke="currentColor" stroke-linejoin="round" aria-hidden="true"><path opacity=".3" d="M3 73 72 39l93 27-85 39Z M9 80l71 29 82-37M32 89l83-38M60 99l83-39"/><path fill="#12394b" d="M34 75V47l19-32 31 16 54-7v47l-49 22Z"/><path fill="#1e4656" d="M53 15 105 3l34 21-55 14Z M53 15 34 47l-13 3L47 9l58-6"/><path d="M84 38v55m0-14 54-21M34 63l50 16M51 81V63l11 4v18M98 73V52l26-8v22m-13-18v22"/><path stroke="#fbd698" stroke-width="2" d="m97 38 29-8m-29 12 29-8M41 54l28 9"/></svg></div>'+
      '<div class="rsDeck">'+tools.map(([name,title,ic,desc])=>action('studio:'+name.toLowerCase(),'<i>'+icon(ic,21)+'</i><span><b>'+title+'</b><small>'+desc+'</small></span>'+icon('next',16),'rsTool')).join('')+'</div>');
  }
  function view(title,html){
    showModal('rsStudio',title,'<button class="link rsBack" type="button" data-action="studio">‹ Home studio</button>'+html);
    modal.scrollTop=0;
  }
  const stageHtml='<div class="rsScene"><div class="rsSurface"></div><canvas class="rsInk" aria-hidden="true"></canvas><span class="rsSource"></span></div>';
  let savedHost,renderer,pending;
  async function personalApi(target){
    if(!savedHost){savedHost=document.createElement('div');savedHost.style.cssText='position:absolute;inset:0;overflow:hidden'}
    target.append(savedHost);
    if(!pending)pending=(async()=>{
      if(!globalThis.startPropertyRenderer)await new Promise((ok,fail)=>{
        const js=document.createElement('script');js.src='property-renderer.js';js.onload=ok;js.onerror=fail;document.head.append(js);
      });
      return globalThis.startPropertyRenderer(globalThis.RavenOptics?.host(savedHost)??savedHost);
    })();
    try{renderer=await pending;renderer.resize();return renderer}catch(e){pending=null;savedHost.remove();savedHost=null;throw e}
  }
  function anchors(){
    const [solar,grid,house,battery,cabinet]=RavenFlow.points(state.view,state.positions?.[state.view]);
    return {solar,grid,house,battery,cabinet,roof:solar,garden:[36,18],garage:[76,60],gate:[66,86],stairs:[50,68],pergola:[20,55]};
  }
  // Release streams and animations when another tool replaces the modal, too.
  function lifetime(el,fn){
    let ended=false;
    const obs=new MutationObserver(()=>{if(!el.isConnected||!modal.open)stop()});
    const stop=()=>{if(ended)return;ended=true;obs.disconnect();window.removeEventListener('pagehide',stop);fn()};
    obs.observe(modal,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
    window.addEventListener('pagehide',stop,{once:true});return stop;
  }
  async function stage(draw,options={}){
    const el=options.el||modal.querySelector('.rsScene'),target=el.querySelector('.rsSurface'),canvas=el.querySelector('.rsInk'),ctx=canvas.getContext('2d');
    let api,photo=false,raf,ended=false,prev=-100,lastKey='';
    const stop=lifetime(el,()=>{ended=true;cancelAnimationFrame(raf);if(api&&target.contains(savedHost)){api.xray?.(false);api.power?.(null);api.setWindowLights?.(false,false)}options.cleanup?.()});
    const useDesign=RavenCapture.has()&&state.propertyMode!=='photo'&&(!residence||state.propertyMode==='design');
    if(useDesign)RavenCapture.mount(target);
    else if(residence&&state.propertyMode!=='photo'){
      try{api=await personalApi(target);if(ended)return;api.visit(options.camera||'camera');api.xray?.(!!options.xray)}catch{photo=true}
    }else photo=true;
    if(ended)return;
    const label=el.querySelector('.rsSource');
    if(photo){
      const im=document.createElement('img');im.alt='Property';
      im.onload=()=>{
        if(!im.naturalHeight||!el.isConnected||el.closest('#lnModel'))return;
        const ratio=im.naturalWidth/im.naturalHeight;
        // Keep the entire photograph and its percentage anchors aligned at every width.
        el.style.aspectRatio=String(ratio);el.style.height='auto';
        el.style.maxWidth=Math.round(53*ratio)+'dvh';el.style.marginInline='auto';
      };
      im.src=images[state.view]||'assets/'+state.view+'.png';target.append(im);
      label.textContent=images[state.view]?'My photo · schematic':'Sample view · schematic';
    }else label.textContent=useDesign?'Photo draft · drag to orbit':'3D model · drag to orbit';
    const control={stop,el,get api(){return api||target.ravenProjection},photo,repaint(){lastKey=''}};
    function paint(time){
      if(ended)return;
      raf=requestAnimationFrame(paint);
      if(time-prev<32)return;prev=time;
      const model=control.api;
      if(!photo&&!model)return;
      const w=el.clientWidth,h=el.clientHeight,d=Math.min(devicePixelRatio||1,2);
      if(!w||!h)return;
      if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);lastKey=''}
      const project=photo?p=>({x:p[0]*w/100,y:p[1]*h/100,visible:true}):p=>model.project(p);
      const points=photo?anchors():model.landmarks();
      if(!options.animated){
        const hash=Object.values(points).map(p=>{const a=project(p);return [Math.round(a.x*4),Math.round(a.y*4)]}).join();
        if(hash===lastKey)return;lastKey=hash;
      }
      model?.xray?.(!!options.xray);
      ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
      draw({ctx,time,w,h,model,points,project,photo,control});
    }
    raf=requestAnimationFrame(paint);return control;
  }
  function label(g,p,text,color){
    const {ctx:c,w,h}=g;if(!p||p.visible===false)return;
    c.font='600 12px Segoe UI, sans-serif';const width=c.measureText(text).width+16;
    const x=Math.min(w-width-4,Math.max(4,p.x-width/2)),y=Math.min(h-28,Math.max(5,p.y-33));
    c.fillStyle='#071320ed';c.beginPath();c.roundRect(x,y,width,24,7);c.fill();
    c.fillStyle=color;c.fillText(text,x+8,y+16);
  }
  return {all,open,clear,view,save,load,stageHtml,stage,lifetime,pointNames,label};
})();
