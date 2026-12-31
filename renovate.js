'use strict';
globalThis.RavenRenovate=(()=>{
  // Only proposals belong in this profile. Model geometry and photographs
  // are read on demand and never copied into the cost calculation.
  const kinds={
    solar:{label:'Solar',name:'Solar array',unit:'panel',w:3.4,d:3.6,tone:'#89ceff'},
    pergola:{label:'Canopy',name:'Glass canopy',unit:'m²',w:3.6,d:2.4,tone:'#8cead8'},
    lawn:{label:'Paving',name:'New paving',unit:'paver',w:4.8,d:2.8,tone:'#ffd49b'}
  };
  const currencies=['EUR','GBP','USD','CAD','AUD','CHF'];
  const positive=v=>Number.isFinite(v)&&v>=.1&&v<=100;
  const format=n=>Number(n.toFixed(2)).toLocaleString('en-GB');
  const plus=(p,q)=>p.map((x,i)=>x+q[i]);
  const delta=(p,q)=>q.map((x,i)=>x-p[i]);
  const multiply=(p,k)=>p.map(x=>x*k);
  const size=v=>Math.hypot(...v);
  const blend=(p,q,t)=>plus(p,multiply(delta(p,q),t));
  const mid=(p,q)=>blend(p,q,.5);
  const blendQuad=([a,b,c,d],u,v)=>blend(blend(a,b,u),blend(d,c,u),v);
  function footprint(q){
    if(!Array.isArray(q)||q.length!==4||!q.every(p=>Array.isArray(p)&&p.length===2&&p.every(x=>Number.isFinite(x)&&x>=0&&x<=100)))return false;
    const directions=q.map((p,i)=>{
      const a=delta(p,q[(i+1)%4]),b=delta(q[(i+1)%4],q[(i+2)%4]);
      return a[0]*b[1]-a[1]*b[0];
    });
    return directions.every(x=>x>2)||directions.every(x=>x< -2);
  }
  // Start near the user’s markers, then let them trace the actual outline.
  function initialPoints(type,anchors){
    const ref=type==='solar'?anchors.solar:anchors.house;
    const x=Math.min(78,Math.max(22,ref[0])),y=Math.min(81,Math.max(21,ref[1]+(type==='lawn'?20:0)));
    const slope=type==='solar'?-3:2;
    return [[x-14,y+10-slope],[x+19,y+10+slope],[x+13,y-10+slope],[x-17,y-10-slope]];
  }
  function estimate(plan){
    if(!plan||!Object.hasOwn(kinds,plan.type)||!positive(plan.w)||!positive(plan.d)||!currencies.includes(plan.currency))return null;
    const {w,d,price,type,currency}=plan;
    if(price!==null&&(!Number.isFinite(price)||price<0||price>1000000))return null;
    const area=w*d;
    let count=1,units=area,layout=null;
    if(type==='solar'){
      const pack=(pw,pd)=>{
        const nx=Math.floor((w+.02000001)/(pw+.02)),ny=Math.floor((d+.02000001)/(pd+.02));
        return {nx,ny,pw,pd,n:nx*ny};
      };
      const portrait=pack(1.10,1.76),landscape=pack(1.76,1.10);
      layout=portrait.n>=landscape.n?portrait:landscape;
      units=count=layout.n;
    }else if(type==='lawn'){
      count=Math.ceil(area/.24-1e-8);
      units=Math.ceil(area/.24*1.05-1e-8);
    }
    return {area,units,count,layout,currency,cost:price===null||!count?null:Math.round(units*price*100)/100};
  }
  // Roof faces may taper into a ridge. Fit the full proposal inside the
  // narrower cross-section, measuring along the pitch rather than the map.
  function surface(q){
    if(!Array.isArray(q)||q.length!==4||!q.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))return null;
    const [a,b,c,d]=q,start=mid(a,b),end=mid(d,c),along=delta(a,b),up=delta(start,end);
    const base=size(along),top=size(delta(d,c)),depth=size(up);
    if(base<.1||depth<.1)return null;
    const widthAt=h=>Math.min(base,base+(top-base)*Math.min(1,h/depth));
    const position=(w,h)=>[[-1,0],[1,0],[1,1],[-1,1]].map(([x,y])=>
      plus(plus(start,multiply(along,x*w/(2*base))),multiply(up,y*h/depth)));
    const normal=[along[1]*up[2]-along[2]*up[1],along[2]*up[0]-along[0]*up[2]];
    return {base,depth,widthAt,position,azimuth:size(normal)<.00001?0:Math.atan2(normal[0],-normal[1])};
  }
  function fit(bounds,plan){
    const floor=n=>Math.floor(100*n+.000001)/100;
    let d=Math.min(bounds.depth,plan.d);
    if(bounds.widthAt(d)<Math.min(.5,bounds.base*.25))d=Math.min(bounds.depth*.58,plan.d);
    return {...plan,w:floor(Math.min(plan.w,bounds.widthAt(d))),d:floor(d)};
  }
  const validPlan=p=>!!estimate(p)&&(!p.points||footprint(p.points))&&['draft','model','photo'].includes(p.scene);
  function read(){
    const p=RavenStudio.load('renovate',null);
    return validPlan(p)?p:null;
  }
  const clear=()=>RavenStudio.save('renovate',null);
  function details(type,result){
    if(!result)return 'Enter dimensions from 0.1 to 100 m and a nonnegative price up to one million.';
    const {area,count,units,cost,currency}=result;
    const label=type==='solar'?count+' panel'+(count===1?'':'s'):type==='lawn'?units+' pavers including 5% extra':'Glass canopy';
    const price=cost==null?'No cost estimate':new Intl.NumberFormat('en-GB',{style:'currency',currency}).format(cost);
    return label+' · '+format(area)+' m² · '+price;
  }
  function summary(){
    const p=read();
    return p?'Saved proposal · '+details(p.type,estimate(p)):'No renovation proposal saved.';
  }
  function render(g,q,p,result){
    const c=g.ctx,project=g.project,tone=kinds[p.type].tone,{w,d}=p;
    const point=(u,v)=>project(blendQuad(q,u,v));
    const visible=pt=>pt?.visible!==false&&Number.isFinite(pt?.x)&&Number.isFinite(pt?.y);
    const outline=q.map(project);
    if(!outline.every(visible))return;
    c.save();c.lineJoin='round';c.lineCap='round';
    function path(nodes,fill,stroke,width=1,close=true){
      if(!nodes.every(visible))return;
      c.beginPath();for(const a of nodes)c.lineTo(a.x,a.y);
      if(close)c.closePath();
      if(fill){c.fillStyle=fill;c.fill()}
      if(stroke){c.lineWidth=width;c.strokeStyle=stroke;c.stroke()}
    }
    const line=(a,b,color,width)=>path([a,b],null,color,width,false);
    const rect=(l,t,r,b)=>[point(l,t),point(r,t),point(r,b),point(l,b)];
    if(p.type==='pergola'&&!g.photo){
      const base=q.map(a=>[a[0],a[1],0]);
      path(base.map(project),'#172b3950');
      for(let i=0;i<4;i++){
        line(project(base[i]),outline[i],'#101f2a',4);
        line(project(base[i]),outline[i],'#a0bbc4',1.5);
      }
    }
    const faded=p.type==='solar'?'#10213383':p.type==='lawn'?'#746457de':'#3eaeaa62';
    path(outline,faded,'#102632d9',3);
    if(p.type==='solar'){
      const {nx,ny,pw,pd}=result.layout;
      const x0=(w+.02-nx*(pw+.02))*.5,y0=(d+.02-ny*(pd+.02))*.5;
      const detail=nx*ny<115;
      const stride=Math.max(1,Math.ceil(Math.sqrt(nx*ny/600)));
      for(let y=0;y<ny;y+=stride)for(let x=0;x<nx;x+=stride){
        const l=(x0+x*(pw+.02))/w,t=(y0+y*(pd+.02))/d;
        const r=l+((pw+.02)*Math.min(nx-x,stride)-.02)/w,b=t+((pd+.02)*Math.min(ny-y,stride)-.02)/d;
        path(rect(l,t,r,b),(x+y)%2?'#164578ed':'#113862ed','#cae4ed',.9);
        if(detail){
          for(let k=1;k<5;k++)line(point(l,t+(b-t)*k/5),point(r,t+(b-t)*k/5),'#84c0d673',.65);
          line(point((l+r)/2,t),point((l+r)/2,b),'#d0e7f2a3',.9);
        }
      }
    }else if(p.type==='lawn'){
      const scale=Math.max(1,Math.ceil(Math.sqrt(result.area/170)));
      const step=.60*scale/w,row=.40*scale/d;
      const colors=['#bea990ee','#ad9f8cee','#c6b7a3ee','#b9ac96ee'];
      for(let j=0;j*row<1;j++)for(let i=0;(i-.5*(j%2))*step<1;i++){
        const x=(i-.5*(j%2))*step;
        path(rect(Math.max(0,x),j*row,Math.min(1,x+step),Math.min(1,(j+1)*row)),colors[(i*3+j)%4],'#554d45',.68);
      }
    }else{
      const n=Math.ceil(w/.92),m=Math.ceil(d/1.6);
      for(let i=1;i<n;i++)line(point(i/n,0),point(i/n,1),'#d0eff3d9',1.8);
      for(let j=1;j<m;j++)line(point(0,j/m),point(1,j/m),'#99d6dc',1.35);
      path([point(0,0),point(.28,0),point(.95,1),point(.68,1)],'#e5ffff36');
    }
    path(outline,null,tone,1.6);
    c.restore();
  }
  async function open(){
    const S=RavenStudio;
    let saved=read();
    const currency=saved?.currency||(currencies.includes(state.tariff?.currency)?state.tariff.currency:'EUR');
    S.view('Renovation studio','<div class="rnRoot">'+
      '<div class="rnChoices">'+Object.entries(kinds).map(([k,item])=>'<button type="button" class="rsChip" data-rn-type="'+k+'">'+item.label+'</button>').join('')+'</div>'+
      '<div class="rnLayout"><div class="rnPreview">'+S.stageHtml+
      '<div class="rnSwitch"><button type="button" class="rsChip" id="rnBefore">Before</button><button type="button" class="rsChip" id="rnAfter">Proposal</button><button type="button" class="rsChip" id="rnFocus">Recenter</button></div>'+
      '<p id="rnNote"></p></div><div class="rnControls">'+
      '<div class="rnInputs"><label>Width (m)<input type="number" step=".01" min=".1" max="100" inputmode="decimal" id="rnWidth"></label>'+
      '<label>Depth (m)<input type="number" step=".01" min=".1" max="100" inputmode="decimal" id="rnDepth"></label>'+
      '<label><span id="rnPriceLabel">Unit price</span><input type="number" step=".01" min="0" max="1000000" inputmode="decimal" placeholder="Optional" id="rnPrice"></label>'+
      '<label>Currency<select id="rnCurrency">'+currencies.map(s=>'<option>'+s+'</option>').join('')+'</select></label></div>'+
      '<div class="rsReadout"><b id="rnCost" aria-live="polite"></b><small id="rnInfo"></small><small id="rnCheck"></small>'+
      '<button class="rsChip" id="rnFit" type="button" hidden>Fit to surface</button></div>'+
      '<div class="rnActions"><button type="button" class="primary" id="rnSave">Save proposal</button><button type="button" class="secondary" id="rnClear">Clear saved</button></div>'+
      '<small id="rnMsg" role="status"></small></div></div>'+
      '<p class="rnFine">Concept overlay only. Check actual measurements, clearances and supports before ordering. Costs use your prices and exclude labour, supports and other extras unless included in the unit price. Saving replaces this home’s previous proposal.</p></div>');
    const root=modal.querySelector('.rnRoot'),find=id=>root.querySelector('#rn'+id);
    const fields=['Width','Depth','Price','Currency'].map(find);
    const [width,depth,price,code]=fields;
    const el=root.querySelector('.rsScene');
    let stage,type=saved?.type||'solar',after=true,photo=false,scene='',bounds=null,focus=true;
    let points=[],placing=false,moved=false,ready=false,homeView=state.view;
    const cache={};
    code.value=currency;
    function plan(){
      return {type,w:width.valueAsNumber,d:depth.valueAsNumber,
        price:price.value===''&&!price.validity.badInput?null:price.valueAsNumber,currency:code.value,
        scene,view:photo?homeView:null,points:photo&&footprint(points)?points.map(p=>p.slice()):null};
    }
    function issue(p,r){
      if(!ready)return 'Loading the surface…';
      if(!r)return 'Check the highlighted fields.';
      if(!r.count)return 'The proposed area is too small for one panel.';
      if(photo)return placing||!footprint(points)?'Mark four corners in order around the edge.':'';
      if(!bounds)return 'This surface is unavailable on the current design.';
      if(p.d>bounds.depth+.00001||p.w>bounds.widthAt(p.d)+.00001)return 'Area exceeds the surface. Reduce the dimensions or fit it to the available space.';
      return '';
    }
    function status(){
      const p=plan(),r=estimate(p),warning=issue(p,r);
      find('Cost').textContent=details(type,r);
      find('Info').textContent=type==='solar'?'1.10 × 1.76 m panels with 2 cm gaps. Depth follows the slope.':
        type==='lawn'?'60 × 40 cm pavers, rounded up after adding 5% for cuts.':'Glass area priced per square metre. Posts are shown for scale in 3D.';
      find('Check').textContent=warning;
      find('Fit').hidden=!bounds||!r||!warning||!r.count;
      find('Save').disabled=!!warning;
      find('Focus').textContent=photo?(placing?'Reset points':'Mark corners'):'Recenter';
      find('Before').setAttribute('aria-pressed',String(!after));
      find('After').setAttribute('aria-pressed',String(after));
      find('Note').textContent=photo
        ?placing?'Tap each corner in order around the area. '+points.length+' of 4 placed.':
          'Drag the numbered corners to fit your photo. Enter the real dimensions of that outline. Photo scale is approximate.'
        :'Drag to orbit. The proposal follows the surface and stays visible through the model. Dimensions are estimates.';
      el.classList.toggle('rnPlacing',photo&&placing&&after);
      stage?.repaint();
    }
    function changed(){
      find('Msg').textContent='';after=true;moved=true;status();
    }
    const pins=Array.from({length:4},(_,i)=>{
      const b=document.createElement('button');
      b.className='rnPin';b.hidden=true;b.type='button';b.textContent=String(i+1);
      b.setAttribute('aria-label','Corner '+(i+1)+'. Drag or use arrow keys.');
      el.appendChild(b);
      b.onpointerdown=e=>{e.preventDefault();b.setPointerCapture(e.pointerId)};
      b.onpointermove=e=>{if(b.hasPointerCapture(e.pointerId)&&!placing)move(i,at(e))};
      b.onkeydown=e=>{
        const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
        if(!d||placing||!points[i])return;
        e.preventDefault();move(i,plus(points[i],d));
      };
      return b;
    });
    const clamp=n=>Math.min(99,Math.max(1,n));
    function at(e){
      const rect=el.getBoundingClientRect();
      return [100*(e.clientX-rect.left)/rect.width,100*(e.clientY-rect.top)/rect.height].map(clamp);
    }
    function move(i,pt){
      const q=points.slice();q[i]=pt.map(clamp);
      if(footprint(q)){points=q;changed()}
    }
    el.addEventListener('pointerdown',e=>{
      if(!placing||!after||e.button!==0||e.target.closest('button'))return;
      e.preventDefault();points.push(at(e));
      if(points.length===4){
        if(footprint(points))placing=false;
        else points.pop();
      }
      changed();
    });
    function load(next){
      const p=cache[next]||(saved?.type===next?saved:null),preset=kinds[next];
      type=next;after=true;placing=false;ready=false;focus=true;bounds=null;moved=!!p;
      width.value=p?.w??preset.w;depth.value=p?.d??preset.d;price.value=p?.price??'';
      if(p)code.value=p.currency;
      points=p?.points&&p.view===homeView?p.points.map(x=>x.slice()):[];
      find('PriceLabel').textContent='Price / '+preset.unit;
      find('Msg').textContent=p===saved&&p?'Saved dimensions loaded. Check placement on the current view.':'';
      find('Clear').disabled=!read();
      for(const b of root.querySelectorAll('[data-rn-type]'))b.setAttribute('aria-pressed',String(b.dataset.rnType===next));
      status();
    }
    function draw(g){
      if(!ready||focus){
        photo=g.photo;scene=photo?'photo':g.model.power?'model':'draft';
        if(photo&&!placing&&!points.length)points=initialPoints(type,g.points);
        bounds=photo?null:surface(g.model.areas?.()[type]);
        if(!photo&&bounds){
          if(!moved){const p=fit(bounds,plan());width.value=p.w;depth.value=p.d}
          if(scene==='model'){
            g.model.visit(type==='pergola'?'pergola':type==='solar'?'camera':'rear');
            if(type==='lawn')g.model.zoom(1.75);
          }else g.model.visit(type==='solar'?'solar':'gardenCamera');
          if(type==='solar')g.model.orbit?.(bounds.azimuth-.26);
        }
        ready=true;focus=false;status();
      }
      pins.forEach((b,i)=>{
        b.hidden=!photo||!after||!points[i];
        if(!b.hidden){b.style.left=points[i][0]+'%';b.style.top=points[i][1]+'%'}
      });
      if(!after)return;
      const p=plan(),r=estimate(p);
      if(issue(p,r))return;
      let quad=photo?points:bounds.position(p.w,p.d);
      if(!photo&&type==='pergola'&&quad.every(v=>v[2]<.1))quad=quad.map(p=>plus(p,[0,0,2.4]));
      render(g,quad,p,r);
    }
    for(const b of root.querySelectorAll('[data-rn-type]'))b.onclick=()=>{
      if(b.dataset.rnType===type)return;
      const p=plan();if(estimate(p))cache[type]=p;
      load(b.dataset.rnType);
    };
    for(const el of fields)el.oninput=changed;
    find('Before').onclick=()=>{after=false;status()};
    find('After').onclick=()=>{after=true;status()};
    find('Focus').onclick=()=>{
      after=true;
      if(photo){placing=true;points=[];changed()}
      else {focus=true;status()}
    };
    find('Fit').onclick=()=>{
      if(!bounds)return;
      const p=fit(bounds,plan());width.value=p.w;depth.value=p.d;changed();
    };
    find('Save').onclick=()=>{
      const p=plan();
      if(issue(p,estimate(p)))return;
      if(S.save('renovate',p)){
        saved=p;
        find('Msg').textContent='Proposal saved on this device for this home.';
        find('Clear').disabled=false;
      }
    };
    find('Clear').onclick=()=>{
      if(clear()){
        saved=null;
        find('Clear').disabled=true;
        find('Msg').textContent='Saved proposal cleared. This preview is unsaved.';
      }
    };
    load(type);
    stage=await S.stage(draw,{el,camera:'camera'});
  }
  return {open,clear,summary,estimate,footprint,surface,fit};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenRenovate;
