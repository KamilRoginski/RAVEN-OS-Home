'use strict';
// An original ribbon of light wrapped around a field of particles. The
// animation responds to conversation state and never samples audio.
globalThis.RavenCore=(()=>{
  const {PI,sin,cos}=Math,turn=PI*2;
  const modes={
    idle:     ['#60f8ff','#4485ff','#ae7aff',.38,.26],
    speaking: ['#9affff','#00e6ff','#9281ff',1.65,1],
    listening:['#96ffec','#1aedd9','#26aaff',1.1,.71],
    thinking: ['#6beaff','#9e83ff','#e790ff',1.85,.54]
  };
  function draw(g,w,h,t,phase){
    const [bright,mid,edge,,energy]=modes[phase];
    const mini=h<90,R=h*(mini?.395:.367);
    const pulse=.47*sin(t*4.4)+.34*sin(t*6.2)+.18*cos(t*13);
    const radius=R*(1+.065*energy*pulse);
    g.clearRect(0,0,w,h);
    g.save();
    g.translate(w/2,h/2);
    g.globalCompositeOperation='lighter';
    const halo=g.createRadialGradient(0,0,0,0,0,1.42*R);
    for(const [d,c] of [[0,mid+'13'],[.47,mid+'22'],[.61,bright+'26'],[.69,mid+'40'],[.78,mid+'17'],[1,edge+'00']])halo.addColorStop(d,c);
    g.fillStyle=halo;g.fillRect(-w/2,-h/2,w,h);
    const tint=g.createLinearGradient(-R,-R*.4,R,R*.6);
    tint.addColorStop(0,bright);tint.addColorStop(.33,mid);tint.addColorStop(.75,edge);tint.addColorStop(1,bright);
    g.strokeStyle=g.fillStyle=tint;
    if(!mini){
      // Faint telemetry sweep at the equator and graduated outer dial.
      const span=w*.47-R*1.35,count=Math.min(48,Math.floor(span/3));
      for(const side of [-1,1]){
        for(let i=0;i<count;i++){
          const progress=i/count,x=side*(R*1.35+span*progress);
          const size=(.07+energy*(.44+.36*sin(progress*24-t*4)+.2*cos(progress*37+t*5)))*R*.35;
          g.globalAlpha=(1-progress)*(.25+.26*energy);
          g.fillRect(x,-size,1,2*size);
        }
      }
      const a=t*.22;
      for(let i=0;i<120;i++){
        const q=i*turn/120+a,X=cos(q),Y=sin(q);
        g.globalAlpha=i%10===0?.73:.24+.1*sin(i/6-a);
        g.lineWidth=i%10===0?1.25:.84;
        g.beginPath();g.moveTo(X*R*1.18,Y*R*1.18);
        const r=R*(i%10===0?1.244:1.21);
        g.lineTo(X*r,Y*r);g.stroke();
      }
      for(let i=0;i<4;i++){
        g.globalAlpha=.38;g.lineWidth=.85;g.beginPath();
        g.arc(0,0,R*1.13,a+i*PI/2,a+i*PI/2+1.14);g.stroke();
      }
    }

    // Sample a rotating, rippled sphere. The front and back faces have
    // different exposure so even the still version has depth.
    const step=mini?18:42,around=mini?36:92;
    const tilt=.28+.13*sin(t*.71),ca=cos(tilt),sa=sin(tilt);
    for(let i=1;i<step;i++){
      const v=i*PI/step,lat=cos(v),parallel=sin(v);
      for(let j=0;j<around;j++){
        const u=(j+.26*i)*turn/around+t*.39+.27*sin(v*4+t);
        const x=parallel*cos(u),z=parallel*sin(u);
        const y=lat*ca-z*sa,depth=z*ca+lat*sa;
        const k=radius*(.979+.04*sin(v*9+3*u-t*2)*parallel+.02*cos(u*5+v*6+t));
        const s=(mini?.68:.92)+.62*depth+.18*cos(t+u*5);
        g.globalAlpha=.35+.26*depth+.075*cos(7*v-t*3);
        g.fillRect(k*(x*.96-y*.28)-s*.5,k*(y*.96+x*.28)-s*.5,s,s);
      }
    }
    // Two counter-rotating currents trace the shell, line by line.
    const samples=mini?58:138,bands=mini?10:29;
    for(const side of [1,-1]){
      for(let b=0;b<bands;b++){
        const f=b/(bands-1)-.5;
        const offset=f*.85+.18*sin(2*t+b*.028);
        g.strokeStyle=b%8===0?bright:tint;
        g.lineWidth=mini?.52:.83;
        g.globalAlpha=(side>0?.27:.16)*(.48+.52*cos(PI*f));
        g.beginPath();
        for(let j=0;j<=samples;j++){
          const u=j*turn/samples,phaseShift=t*side+f*.79;
          const v=offset+.47*sin(2*u+phaseShift)+(.19+energy*.14)*sin(3*u-phaseShift+f*2.7);
          const x=cos(v)*cos(u),y=sin(v),z=cos(v)*sin(u);
          const X=.88*x+.475*y,Y=(.88*y-.475*x)*side;
          const depth=1+.09*z;
          g.lineTo(X*radius*depth,Y*radius*depth);
        }
        g.closePath();g.stroke();
      }
    }
    g.restore();
  }
  function mount(canvas){
    const g=canvas.getContext('2d');
    let active='idle',t=1.27,previous=0,frame=0,closed=false;
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    function render(now){
      frame=0;
      if(closed||!g||document.hidden||!canvas.isConnected)return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)return;
      if(!motion.matches)frame=requestAnimationFrame(render);
      const interval=active==='idle'?1000/24:1000/32;
      if(previous&&now-previous<interval)return;
      if(previous&&!motion.matches)t+=modes[active][3]*Math.min(now-previous,80)/1000;
      previous=now;
      const d=Math.min(2,Math.max(1,devicePixelRatio||1));
      if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){
        canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
      }
      g.setTransform(d,0,0,d,0,0);draw(g,w,h,t,active);
    }
    function refresh(){
      cancelAnimationFrame(frame);previous=0;
      if(!closed)frame=requestAnimationFrame(render);
    }
    const resize=new ResizeObserver(refresh);
    resize.observe(canvas);
    motion.addEventListener('change',refresh);
    document.addEventListener('visibilitychange',refresh);
    refresh();
    return {
      phase(name){active=Object.hasOwn(modes,name)?name:'idle';refresh()},
      destroy(){
        closed=true;cancelAnimationFrame(frame);resize.disconnect();
        motion.removeEventListener('change',refresh);
        document.removeEventListener('visibilitychange',refresh);
      }
    };
  }
  return {mount};
})();
