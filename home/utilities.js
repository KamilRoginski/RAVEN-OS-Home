'use strict';
globalThis.RavenUtilities=(()=>{
  const types={power:['Electrical','#ffd578'],water:['Water','#6cccff'],heat:['Heating','#ff9171'],data:['Network','#92e6ae']};
  function valid(p){return Array.isArray(p)&&p.length===3&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<=200)}
  function routes(list){
    return Array.isArray(list)?list.filter(r=>r&&Object.hasOwn(types,r.kind)&&typeof r.name==='string'&&r.name.length<=40&&Array.isArray(r.path)&&r.path.length>=2&&r.path.length<=80&&r.path.every(valid)).slice(0,40):[];
  }
  // Invert the scene projection on a chosen horizontal plane. Reject edges,
  // horizons, and behind-camera intersections rather than guessing a point.
  function unproject(project,x,y,z,center){
    let a=center[0],b=center[1];
    for(let i=0;i<16;i++){
      const p=project([a,b,z]),u=project([a+.01,b,z]),v=project([a,b+.01,z]);
      if(!p?.visible||!u||!v)return null;
      const dx=x-p.x,dy=y-p.y;
      if(Math.hypot(dx,dy)<.6)return valid([a,b,z])?[a,b,z]:null;
      const ax=u.x-p.x,bx=v.x-p.x,ay=u.y-p.y,by=v.y-p.y,D=ax*by-bx*ay;
      if(Math.abs(D)<1e-8)return null;
      a+=(dx*by-dy*bx)*.01/D;b+=(dy*ax-dx*ay)*.01/D;
    }
    return null;
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={routes,unproject};
  const key=()=>residence&&state.propertyMode!=='photo'&&state.propertyMode!=='design'?'model':RavenCapture.has()&&state.propertyMode!=='photo'?'design':state.view;
  function clear(){RavenStudio.save('routes',null)}
  async function open(){
    const S=RavenStudio,saved=S.load('routes',{});
    let k=key(),list=[];
    S.view('X-ray view',S.stageHtml+
      '<div class="rsBar" id="uxLayers"><button class="rsChip" aria-pressed="true" id="uxGlass">Cutaway</button><button class="rsChip" aria-pressed="false" id="uxPen">Draw route</button><button class="rsChip" id="uxUndo">Undo point</button><button class="rsChip" id="uxExample">Try example</button></div>'+
      '<div class="rsFields"><label>Utility<select id="uxKind">'+Object.entries(types).map(([v,[s]])=>'<option value="'+v+'">'+s+'</option>').join('')+'</select></label>'+
      '<label>Route name<input id="uxName" maxlength="40" placeholder="Kitchen feed"></label><label id="uxLevel">Height above model base (m)<input id="uxZ" type="number" step=".1" min="-4" max="15" value="1"></label></div>'+
      '<div class="rsFields"><label>Add a model point<select id="uxSpot">'+Object.entries(S.pointNames).map(([v,s])=>'<option value="'+v+'">'+s+'</option>').join('')+'</select></label><button class="secondary" id="uxAdd">Add point</button><button class="primary" id="uxSave">Save route</button></div>'+
      '<div class="rsReadout" id="uxStatus" role="status"></div><div id="uxList"></div>'+
      '<p>Routes are drawings, not detected utilities. Use verified plans and professional locating before drilling or excavation. Recheck routes after changing the home model.</p>');
    let path=[],example=false,draw=false,cutaway=true,scene,frame;
    const cfg={xray:true,camera:'camera'};
    function trace(g,path,color,draft){
      const ps=path.map(g.project);
      const c=g.ctx;c.save();c.lineJoin='round';c.lineCap='round';
      c.beginPath();let prev=false;
      for(const p of ps){
        if(!p?.visible){prev=false;continue}
        if(prev)c.lineTo(p.x,p.y);else c.moveTo(p.x,p.y);prev=true;
      }
      c.lineWidth=7;c.strokeStyle='#071420ba';c.stroke();c.lineWidth=3;c.strokeStyle=color;
      if(draft)c.setLineDash([6,4]);c.stroke();
      for(const p of ps)if(p?.visible){c.fillStyle=color;c.beginPath();c.arc(p.x,p.y,4,0,Math.PI*2);c.fill()}
      c.restore();return ps.at(-1);
    }
    function paint(g){
      frame=g;
      for(const r of list){const p=trace(g,r.path,types[r.kind][1],false);S.label(g,p,r.name,types[r.kind][1])}
      if(example){
        const p=trace(g,[g.points.grid,g.points.cabinet,g.points.house,g.points.solar],'#ffd578',true);
        S.label(g,p,'Example only','#ffd578');
      }
      trace(g,path,types[$('#uxKind').value][1],true);
    }
    scene=await S.stage(paint,cfg);if(!scene||!scene.el.isConnected)return;
    if(scene.photo)k=state.view;
    list=routes(saved?.[k]);
    const ink=scene.el.querySelector('.rsInk');
    $('#uxGlass').hidden=scene.photo;$('#uxLevel').hidden=scene.photo;
    function update(message){
      ink.style.pointerEvents=draw?'auto':'none';ink.style.cursor=draw?'crosshair':'auto';ink.style.touchAction='none';
      for(const [id,value] of [['#uxPen',draw],['#uxExample',example],['#uxGlass',cutaway]])$(id).setAttribute('aria-pressed',String(value));
      $('#uxPen').textContent=draw?'Finish drawing':'Draw route';
      $('#uxExample').textContent=example?'Hide example':'Try example';
      $('#uxSave').disabled=path.length<2;$('#uxUndo').disabled=!path.length;
      $('#uxStatus').textContent=message||path.length+' points · '+(draw?'Tap the view to trace. Finish drawing to orbit again.':'Add two points or more, then save. Heights and landmarks are approximate.');
      $('#uxList').innerHTML=list.map((r,i)=>'<div class="rsBar"><b style="color:'+types[r.kind][1]+'">'+esc(r.name)+'</b><span>'+types[r.kind][0]+' · '+r.path.length+' points</span><button class="link" data-ux="'+i+'">Remove</button></div>').join('');
      scene.repaint();
    }
    function save(){const all=S.load('routes',{});return S.save('routes',{...all,[k]:list})}
    function add(p){
      if(!valid(p)||path.length>=80)return update('Choose a visible point or a more overhead angle. A route supports up to 80 points.');
      path.push([...p]);example=false;update()
    }
    ink.onclick=e=>{
      if(!frame)return;
      const r=ink.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top,z=Number($('#uxZ').value);
      if(!Number.isFinite(z)||z< -4||z>15)return update('Enter a height between −4 and 15 m.');
      add(scene.photo?[x*100/r.width,y*100/r.height,0]:unproject(frame.project,x,y,z,frame.points.house));
    };
    $('#uxGlass').onclick=()=>{cfg.xray=cutaway=!cutaway;scene.api?.xray?.(cutaway);update()};
    $('#uxAdd').onclick=()=>{const p=frame?.points[$('#uxSpot').value];if(p)add(scene.photo?[...p,0]:p)};
    $('#uxKind').onchange=()=>update();
    $('#uxPen').onclick=()=>{draw=!draw;example=false;update()};
    $('#uxUndo').onclick=()=>{path.pop();update()};
    $('#uxExample').onclick=()=>{example=!example;update(example?'Dashed example · No utility locations have been detected.':null)};
    $('#uxSave').onclick=()=>{
      if(path.length<2||list.length>=40)return update('Each design supports up to 40 saved routes.');
      const kind=$('#uxKind').value,name=$('#uxName').value.trim()||types[kind][0]+' '+(list.length+1);
      list.push({kind,name,path});path=[];draw=example=false;$('#uxName').value='';update(save()?'Saved on this device.':'Visible for this session only.');
    };
    $('#uxList').onclick=e=>{if(e.target.dataset.ux!=null){list.splice(Number(e.target.dataset.ux),1);save();update()}};
    update();
  }
  return {open,clear};
})();
