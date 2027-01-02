'use strict';
// Shared surface optics. This file contains no meshes, site coordinates, images
// or profile data. The optional WebGL host supplies positions in scene metres.
globalThis.RavenOptics=(()=>{
  // Approximate a normal from two texture slopes, anchored to facade or floor
  // coordinates. The frame is orthogonal even on sloped roof surfaces.
  const relief=String.raw`
  if(graphics>-.5&&range<38.&&surface>.5&&surface<4.5){
    vec3 axisU=abs(n.z)>.48?vec3(1.,0.,0.):(abs(n.x)>.48?vec3(0.,1.,0.):vec3(1.,0.,0.));
    vec3 uDir=normalize(axisU-dot(n,axisU)*n);
    vec3 vDir=cross(n,uDir);
    vec3 vertical=abs(n.z)>.48?vec3(0.,1.,0.):vec3(0.,0.,1.);
    vDir*=sign(dot(vDir,vertical)+.0001);
    float nearDetail=1.-smoothstep(5.,38.,range);
    vec2 sampleUv=uv*17.;
    float strength=.17;
    if(surface<1.5){sampleUv=uv*vec2(27.,20.);strength=.36;}
    else if(surface<2.5){sampleUv=uv*27.;strength=.14;}
    else if(surface<3.5){sampleUv=uv*36.;strength=.084;}
    vec2 slope=vec2(noiseAt(sampleUv+vec2(.55,0.))-noiseAt(sampleUv-vec2(.55,0.)),
                    noiseAt(sampleUv+vec2(0.,.55))-noiseAt(sampleUv-vec2(0.,.55)))*strength;
    if(surface>3.5&&n.z>.42){
      float across=abs(n.x)>.3?world.y:world.x;
      float curve=sin(across*26.18);
      slope+=abs(n.x)>.3?vec2(0.,curve*.19):vec2(curve*.19,0.);
    }
    vec3 normalDetail=normalize(n-(slope.x*uDir+slope.y*vDir)*nearDetail);
    float macro=max(.0,dot(n,sun));
    float micro=max(.0,dot(normalDetail,sun));
    float direct=beam*lit*(1.-climate.x)*noon;
    incident+=beamColor*(micro-macro)*direct*.87;
    vec3 halfway=normalize(sun+v+vec3(.00001));
    float sheen=pow(max(.0,dot(normalDetail,halfway)),surface>3.5?48.:15.);
    float finish=surface<1.5?.036:(surface<2.5?.079:(surface<3.5?.018:.145));
    albedo+=vec3(.98,.94,.87)*finish*sheen*direct*micro*nearDetail;
    ray=reflect(-v,normalDetail);
  }
  `;
  // A soft shoulder preserves the colour of sunlit masonry. Cooler shadows,
  // warm grazing light and reflected sky use the actual solar direction.
  const grading=String.raw`
  if(graphics>-.5){
    float shade=1.-smoothstep(.0,.56,light);
    float daylightBounce=daytime*(1.-.72*climate.x);
    vec3 tint=mix(vec3(1.015,1.,.976),vec3(.937,.974,1.046),shade);
    rgb*=mix(vec3(1.),tint,daylightBounce);
    float y=dot(rgb,vec3(.2126,.7152,.0722));
    float shadowLift=(1.-daytime)*.039*(1.-smoothstep(.10,.48,y));
    rgb+=vec3(.61,.79,1.)*shadowLift;
    rgb=mix(vec3(y),rgb,1.+.055*daytime);
    rgb=(rgb-.28)*mix(1.037,1.102,daytime)+.28;
    float peak=max(rgb.r,max(rgb.g,rgb.b));
    float over=max(0.,peak-.76);
    rgb*=peak>.76?(.76+over/(1.+over*4.3))/peak:1.;
    rgb=max(vec3(.006),rgb);
  }
  `;
  const glass=String.raw`
    if(graphics>-.5){
      // Secondary, offset reflection from the inner face of the glass.
      vec3 doubled=surroundings(normalize(ray+vec3(.008,-.006,.002)));
      mirror=mix(mirror,doubled,.105*noon*envReady);
      float cloth=sin(99.*fabricX+seed*3.)*(1.-smoothstep(4.,15.,range));
      float ripple=(1.-smoothstep(4.,27.,range))*noiseAt(uv*vec2(73.,2.8));
      room*=1.+curtain*(.065*cloth+.09*ripple);
      room*=1.-.15*exp(-abs(pane.y-.43)*9.);
      room*=mix(vec3(1.,.945,.84),vec3(1.),noon);
      reflectance=clamp(reflectance+.11*glancing-.058*noon,.11,.95);
      mirror*=vec3(.96,1.015,1.035);
    }
    `;
  function refine(source){
    const insertions=[
      ['float ao=skyVisibility(world,n);',relief],
      ['vec3 glass=mix(room,mirror,reflectance)',glass],
      ['gl_FragColor=vec4(mist(rgb,range),1.);',grading]
    ];
    if(!insertions.every(([marker])=>source.includes(marker)))return source;
    let result=source;
    for(const [marker,code] of insertions)result=result.replace(marker,code+'\n'+marker);
    // Preserve more contrast around eaves, masonry seams and lower sills.
    return result.replace('float soft=clamp(ao*(.97+.03*n.z),.14,1.);',
        'float soft=clamp(ao*mix(ao,1.,graphics<-.5?1.:.38)*(.97+.03*n.z),.13,1.);')
      .replace('vec3 rgb=albedo*sqrt(exposure)*contact*','vec3 rgb=albedo*sqrt(exposure)*mix(contact,pow(max(.001,contact),1.24),graphics<-.5?0.:1.)*')
      .replace('float span=graphics>.5?2.45:mix(1.50,2.38,1.-abs(n.z));',
        'float span=graphics>.5?2.88:mix(1.74,2.46,1.-abs(n.z));')
      .replace('rgb=min(rgb,vec3(.825))+roll/(1.+roll*5.72);','if(graphics<-.5)rgb=min(rgb,vec3(.825))+roll/(1.+roll*5.72);');
  }
  // Adapt just this renderer instance at creation. No DOM or GL prototype is
  // patched. If a browser cannot compile the richer shader, keep its original.
  function host(element){
    return {attachShadow(options){
      const root=element.attachShadow(options);
      return {
        set innerHTML(markup){root.innerHTML=markup},
        getElementById(id){
          const canvas=root.getElementById(id);
          if(id!=='canvas'||!canvas)return canvas;
          const original=canvas.getContext;
          canvas.getContext=function(...args){
            delete canvas.getContext;
            const gl=original.apply(canvas,args);
            if(!gl||args[0]!=='webgl')return gl;
            const supply=gl.shaderSource.bind(gl);
            gl.shaderSource=(shader,source)=>{
              const next=refine(source);
              if(next===source)return supply(shader,source);
              delete gl.shaderSource;
              supply(shader,next);
              gl.compileShader(shader);
              const ok=gl.getShaderParameter(shader,gl.COMPILE_STATUS);
              canvas.dataset.optics=ok?'relief':'standard';
              if(!ok)supply(shader,source);
            };
            return gl;
          };
          return canvas;
        }
      };
    }};
  }

  // Local repeatable panorama made of five continuous octaves. Compute once,
  // then change azimuth with the camera. No random noise changes between frames.
  function clouds(){
    const sheet=document.createElement('canvas'),w=sheet.width=1024,h=sheet.height=128;
    const c=sheet.getContext('2d'),im=c.createImageData(w,h);
    let seed=79;
    const noise=Float32Array.from({length:32768},()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296));
    const lerp=(a,b,k)=>a+(b-a)*k;
    function noiseAt(x,y,period){
      const i=Math.floor(x),j=Math.floor(y),p=x-i,q=y-j;
      const t=p*p*(3-2*p),v=q*q*(3-2*q);
      const n=(u,r)=>noise[(u&(period-1))+(r&127)*256];
      return lerp(lerp(n(i,j),n(i+1,j),t),lerp(n(i,j+1),n(i+1,j+1),t),v);
    }
    for(let i=0;i<w*h;i++){
      const x=(i%w)/w,y=Math.floor(i/w)/h;
      let field=0;
      for(let j=0;j<5;j++)field+=noiseAt(x*(16<<j),((y+.25)**2)*(4<<j)+j*9,16<<j)*(.5/(1<<j));
      const alpha=Math.max(0,Math.min(1,(field-.416)*4.1));
      im.data.set([249,248,241,Math.round(alpha*(1-y*y)*184)],i*4);
    }
    c.putImageData(im,0,0);
    return (ctx,width,horizon,yaw)=>{
      const x=(((yaw/(2*Math.PI))%1+1)%1)*w;
      const span=w*.255,n=Math.min(span,w-x);
      ctx.drawImage(sheet,x,0,n,h,0,0,width*n/span,horizon+1);
      if(n<span)ctx.drawImage(sheet,0,0,span-n,h,width*n/span,0,width*(1-n/span),horizon+1);
    };
  }
  // Vary the sun direction across a small disc. Penumbra width increases
  // with height; points in contact with the ground keep a sharp edge.
  function cast(walls,tiles,wing,paint,detail){
    const faces=[...walls,...tiles,...(wing?[...wing.walls,wing.top]:[])];
    const count=detail?9:5;
    for(let j=0;j<count;j++){
      const angle=2.399963*j,r=.034*Math.sqrt(j/count);
      const dx=.8+r*Math.cos(angle),dy=.45+r*Math.sin(angle);
      for(const face of faces){
        const [p,q,t]=face;
        const x=q[0]-p[0],y=q[1]-p[1],z=q[2]-p[2],a=t[0]-p[0],b=t[1]-p[1],c=t[2]-p[2];
        if(-dx*(y*c-z*b)-dy*(z*a-x*c)+(x*b-y*a)<=0)continue;
        paint(face.map(([x,y,z])=>[x+dx*z,y+dy*z,0]),'rgba(8,21,38,'+(1-Math.pow(.615,1/count))+')');
      }
    }
  }
  function slate(roof,mix,paint,light){
    const [a,b,c,d]=roof;
    const rows=Math.min(34,Math.ceil(Math.hypot(...a.map((v,i)=>d[i]-v))/.35));
    const cols=Math.min(36,Math.ceil(Math.hypot(...a.map((v,i)=>b[i]-v))/.38));
    for(let j=0;j<rows;j++){
      const l=mix(a,d,j/rows),r=mix(b,c,j/rows);
      const lt=mix(a,d,(j+1)/rows),rt=mix(b,c,(j+1)/rows);
      for(let i=0;i<cols;i++){
        const q=i/cols,t=(i+1)/cols;
        const v=Math.sin(75.31*i-j*23.972)*.5+Math.sin(7.21*j+i)*.5;
        paint([mix(l,r,q),mix(l,r,t),mix(lt,rt,t),mix(lt,rt,q)],v<0?'rgba(7,18,26,'+(-.34*v)+')':'rgba(224,226,217,'+(v*(light?.14:.067))+')');
      }
    }
  }
  return Object.freeze({host,refine,clouds,cast,slate});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=globalThis.RavenOptics;
