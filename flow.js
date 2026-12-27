// All geometry is in photo coordinates. Pan, zoom and image aspect ratio are
// applied by the same plane as the markers. No inference from battery charge.
'use strict';
globalThis.RavenFlow=(()=>{
  const defaults={
    residence:[[49,25],[24,75],[54,55],[77,50],[39,61]],
    satellite:[[50,45],[24,76],[52,64],[70,55],[37,65]]
  };
  const labels=['Solar','Grid','Home','Battery','Junction'];
  function points(view,saved){
    return defaults[view].map((p,i)=>{
      const xy=saved?.[i];
      return Array.isArray(xy)&&xy.length===2&&xy.every(n=>Number.isFinite(n)&&n>=0&&n<=100)?[...xy]:[...p];
    });
  }
  function routes(v){
    const paths=[];
    if(Number.isFinite(v.solar)&&v.solar>0)paths.push(['solar',0,4,v.solar]);
    if(Number.isFinite(v.gridNet)&&v.gridNet!==0)
      paths.push(v.gridNet>0?['import',1,4,v.gridNet]:['export',4,1,-v.gridNet]);
    if(Number.isFinite(v.siteLoad)&&v.siteLoad>0)paths.push(['load',4,2,v.siteLoad]);
    return paths;
  }
  function source(household,imported,hub,now){
    if(imported)return 'File';
    if(!household||hub.sample)return 'Sample';
    if(!hub.session||hub.error)return 'Offline';
    const age=now-Date.parse(hub.at);
    return age>=-5000&&age<=90000?'Live':'Paused';
  }
  const anchors=()=>points(state.view,state.household?state.positions[state.view]:[state.positions[state.view]?.[0]]);
  const status=()=>source(state.household,imported,hm,Date.now());
  const title={solar:'Solar generation',load:'Home consumption',import:'Grid import',export:'Grid export'};
  const xy=p=>[+(p[0]*10).toFixed(2),+(p[1]*5.625).toFixed(2)];
  function path(a,b,vertical){
    const [x,y]=xy(a),[u,v]=xy(b),dx=u-x,dy=v-y;
    if(Math.hypot(dx,dy)<1)return null;
    // A symmetrical S-curve lets a static chevron lie on the exact tangent
    // at the midpoint, even when the stream is paused for reduced motion.
    const fx=vertical ? .16 : .58, fy=vertical ? .58 : .16;
    const c1=[x+dx*fx,y+dy*fy],c2=[u-dx*fx,v-dy*fy];
    return {d:'M'+x+' '+y+' C'+c1+' '+c2+' '+u+' '+v,
      mid:'translate('+((x+u)/2)+' '+((y+v)/2)+') rotate('+(Math.atan2((1-fy)*dy,(1-fx)*dx)*180/Math.PI)+')'};
  }
  function layer(){
    if(state.flow===false&&!editing)return '';
    const p=anchors(),origin=status(),draft=editing&&state.household;
    const active=origin==='Offline'||origin==='Paused'?[]:routes(nowValues());
    const list=draft?[['solar',0,4,0],['import',1,4,0],['load',4,2,0]]:active;
    if(!list.length)return '';
    const animate=!editing&&(origin==='Live'||origin==='Sample');
    const paths=list.map(([kind,from,to,w])=>{
      const curve=path(p[from],p[to],kind==='solar');
      if(!curve)return '';
      const duration=(2.25/(1+Math.sqrt(Math.min(12000,w)/1300))).toFixed(2);
      const stroke=cls=>'<path class="'+cls+'" d="'+curve.d+'"/>';
      return '<g data-flow="'+kind+'" class="wire '+kind+'" style="--cycle:'+duration+'s">'+
        '<title>'+title[kind]+(draft?'':' · '+w+' W')+'</title>'+
        stroke('contrast')+stroke('glow')+stroke('core')+
        (animate?stroke('spark')+stroke('head'):'')+
        (draft?'':'<path class="arrow" transform="'+curve.mid+'" d="M-8 -7 L2 0 L-8 7"/>')+'</g>';
    }).join('');
    const joint='<span class="flowJoint" style="left:'+p[4][0]+'%;top:'+p[4][1]+'%"></span>';
    return '<div class="flowLayer'+(draft?' draft':'')+'" data-source="'+origin+'" aria-hidden="true">'+
      '<svg viewBox="0 0 1000 562.5" preserveAspectRatio="none">'+paths+'</svg>'+joint+'</div>';
  }
  function watts(w){
    if(!Number.isFinite(w))return '';
    const n=Math.abs(w);
    return n<1000?Math.round(n)+' W':(n/1000).toFixed(2)+' kW';
  }
  function exchange(w){
    if(!Number.isFinite(w))return '';
    return w===0?'Grid idle':(w<0?'Export ':'Import ')+watts(w);
  }
  function diagram(v,origin){
    const paths=routes(v);
    if(!paths.length||!['Live','Sample','File'].includes(origin))return '';
    const incoming=paths.filter(([,a])=>a!==4),outgoing=paths.filter(([,a])=>a===4);
    function branch(row){
      return row.map(([kind,from,to,w])=>{
        const text=labels[from===4?to:from];
        return '<span class="meterNode '+kind+'"><strong>'+text+'</strong>'+watts(w)+'</span>';
      }).join('');
    }
    const arrow='<span aria-hidden="true" class="exchangeArrow">&#8594;</span>';
    return '<div class="exchangeDiagram" aria-hidden="true">'+
      (incoming.length?'<div>'+branch(incoming)+'</div>'+arrow:'')+
      '<span class="exchangeHub">Junction</span>'+
      (outgoing.length?arrow+'<div>'+branch(outgoing)+'</div>':'')+'</div>';
  }
  function button(){
    const s=status();
    const label=state.flow===false?'Flow off':s==='File'?'File flow':s==='Sample'?'Sample flow':
      s==='Paused'?'Flow paused':s==='Live'&&routes(nowValues()).length?'Live flow':'Power flow';
    const grid=state.flow!==false&&['Live','File','Sample'].includes(s)?nowValues().gridNet:null;
    const metric=exchange(grid);
    const readout=metric?'<span class="exchangeMetric '+(grid<0?'export':'import')+'">'+metric+'</span>':'';
    return action('flow',icon('energy',16)+'<span>'+label+'</span>'+readout,'glass flowBtn','data-source="'+s+'" aria-label="Power flow · '+label+(metric?', '+metric:'')+'"');
  }
  function details(){
    const s=status(),v=nowValues();
    const desc=s==='Offline'?'Connect a power meter or try sample meters to see the lines move.':
      s==='Paused'?'The last update is overdue. Movement resumes with a fresh reading.':
      s==='File'?'Arrows show the latest saved readings. Motion is off for imported files.':
      s==='Sample'?'Simulated readings illustrate the direction of electricity.':
      'Meter readings update while the dashboard is open. Zero or missing readings leave the corresponding line off.';
    const row=(kind,txt,watts)=>detailRow('<span class="flowLabel '+kind+'">'+icon('energy',16)+txt+'</span>',
      finite(watts)?(Math.abs(watts)<100?Math.round(Math.abs(watts))+' W':power(watts)+' kW'):'—');
    const grid=v.gridNet;
    showModal('flowDialog','Power flow', '<p>'+desc+'</p>'+diagram(v,s)+
      (s==='Paused'||s==='Offline'?'':row('solar','Solar → junction',v.solar)+
      row(grid<0?'export':'import',grid<0?'Junction → grid':grid>0?'Grid → junction':'Grid',grid)+
      row('load','Junction → home',v.siteLoad))+
      '<p>Pulses travel faster at higher power. The battery marker shows charge only.</p>'+
      '<div class="buttons">'+action('flow-toggle',state.flow===false?'Show power lines':'Hide power lines','primary')+
      (state.household&&!globalThis.RavenProperty?.active?action('flow-edit','Position lines','secondary'):'')+'</div>');
  }
  return {points,labels,routes,source,status,path,layer,button,details,exchange,diagram};
})();
