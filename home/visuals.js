'use strict';
// A display option and an isolated viewer for local photogrammetry exports.
// Scans are memory-only. They never enter a profile, file backup or URL.
globalThis.RavenVisuals=(()=>{
  const modes={
    auto: {label:'Balanced',limit:3600000,density:1.65,max:2,points:155000},
    detail:{label:'High detail',limit:6300000,density:2.35,max:2.5,points:310000},
    light:{label:'Performance',limit:1250000,density:1,max:1.16,points:75000}
  };
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
  const storage=()=>globalThis.RavenSuite?.key('graphics');
  let current;
  function mode(){
    if(current)return current;
    try{
      const k=storage(),v=k&&localStorage.getItem(k);
      if(Object.hasOwn(modes,v))return current=v;
    }catch{}
    return current='auto';
  }
  function density(width,height,ratio=globalThis.devicePixelRatio||1){
    const option=modes[mode()];
    return Math.min(option.max,Math.max(option.density,ratio),
      Math.sqrt(option.limit/Math.max(1,width*height)),8192/Math.max(1,width,height));
  }
  function change(name){
    if(!Object.hasOwn(modes,name))return false;
    current=name;
    globalThis.dispatchEvent(new CustomEvent('raven-graphics'));
    try{
      const k=storage();
      if(k){localStorage.setItem(k,current);return true}
    }catch{}
    return false;
  }
  // Standard non-compressed PLY. Only fixed-width vertex records are
  // decoded. Ignore face elements and all metadata after the vertex block.
  const types={
    char:['getInt8',1],uchar:['getUint8',1],short:['getInt16',2],ushort:['getUint16',2],
    int:['getInt32',4],uint:['getUint32',4],float:['getFloat32',4],double:['getFloat64',8]
  };
  for(const [name,type] of Object.entries({int8:'char',uint8:'uchar',int16:'short',uint16:'ushort',int32:'int',uint32:'uint',float32:'float',float64:'double'})){
    types[name]=types[type];
  }
  const maxBytes=80*1024*1024;
  function inspectPLY(data){
    if(!(data instanceof ArrayBuffer)||data.byteLength>maxBytes)throw Error('Use a PLY up to 80 MB.');
    const header=new TextDecoder('latin1').decode(new Uint8Array(data,0,Math.min(32768,data.byteLength)));
    const end=/^end_header[ \t]*\r?\n/m.exec(header);
    if(!/^ply\r?\n/.test(header)||!end)throw Error('Choose a PLY with a standard header.');
    const fields=new Map(),start=end.index+end[0].length;
    let format,count,stride=0,vertices=false;
    for(const line of header.slice(0,end.index).trim().split(/\r?\n/).slice(1)){
      const [tag,a,b]=line.trim().split(/\s+/);
      if(!tag||tag==='comment'||tag==='obj_info')continue;
      if(tag==='format'&&!format&&['binary_little_endian','ascii'].includes(a)&&b==='1.0'){format=a;continue}
      if(tag==='element'){
        if(!format||!/^\d+$/.test(b))throw Error('Missing PLY format or element count.');
        if(vertices)break;
        if(a!=='vertex'||+b<2||+b>2000000)throw Error('Export an uncompressed, vertex-first PLY with 2 to 2 million points.');
        count=+b;vertices=true;continue;
      }
      if(tag==='property'&&vertices&&Object.hasOwn(types,a)&&b&&fields.size<128&&!fields.has(b)){
        fields.set(b,{get:types[a][0],offset:stride,index:fields.size});
        stride+=types[a][1];continue;
      }
      throw Error('Unsupported PLY layout. Export ASCII or little-endian PLY with fixed-size vertices.');
    }
    const coords=['x','y','z'],dc=['f_dc_0','f_dc_1','f_dc_2'],rgb=['red','green','blue'];
    const scales=['scale_0','scale_1','scale_2'],rotations=['rot_0','rot_1','rot_2','rot_3'];
    const has=names=>names.every(name=>fields.has(name));
    const gauss=has([...dc,...scales,...rotations,'opacity']);
    if(!vertices||!has(coords)||(!gauss&&!has(rgb)))throw Error('Include XYZ with RGB vertex colors or standard Gaussian properties.');
    const ascii=format==='ascii';
    if(ascii&&(data.byteLength>16*1024*1024||count>250000))throw Error('For large scenes, use binary little-endian PLY.');
    if(start+count*(ascii?fields.size*2-1:stride)>data.byteLength)throw Error('The PLY is truncated. Export the scan again.');
    return {start,fields,stride,count,ascii,gauss,required:[...coords,...(gauss?[...dc,'opacity',...scales,...rotations]:rgb)]};
  }
  // Store the three independent columns of R * diagonal(sigma). The
  // shader projects them with the camera Jacobian to form a 2D ellipse.
  function axes(v,dst,o){
    let [a,b,c,d]=[v[10],v[11],v[12],v[13]];
    const norm=Math.hypot(a,b,c,d);
    if(norm<1e-10)throw Error('Invalid Gaussian rotation.');
    a/=norm;b/=norm;c/=norm;d/=norm;
    const x=Math.exp(clamp(v[7],-22,15)),y=Math.exp(clamp(v[8],-22,15)),z=Math.exp(clamp(v[9],-22,15));
    dst[o]=(1-2*(c*c+d*d))*x;dst[o+1]=2*(b*c+a*d)*x;dst[o+2]=2*(b*d-a*c)*x;
    dst[o+3]=2*(b*c-a*d)*y;dst[o+4]=(1-2*(b*b+d*d))*y;dst[o+5]=2*(c*d+a*b)*y;
    dst[o+6]=2*(b*d+a*c)*z;dst[o+7]=2*(c*d-a*b)*z;dst[o+8]=(1-2*(b*b+c*c))*z;
  }
  function decodePLY(data,cap=modes[mode()].points){
    const {start,fields,stride,count,ascii,gauss,required}=inspectPLY(data);
    const n=Math.min(count,cap),width=gauss?16:7,points=new Float32Array(n*width);
    const view=new DataView(data),attrs=required.map(name=>fields.get(name));
    const txt=ascii?new TextDecoder().decode(new Uint8Array(data,start)):'';
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    let cursor=0,out=0;
    const v=new Float64Array(attrs.length),anchor=[0,0,0];
    for(let i=0;i<count;i++){
      let row;
      if(ascii){
        let e=txt.indexOf('\n',cursor);if(e<0)e=txt.length;
        if(e<=cursor||e-cursor>4096)throw Error('Invalid PLY row length.');
        row=txt.slice(cursor,e).trim().split(/\s+/);cursor=e+1;
        if(row.length!==fields.size)throw Error('Missing point data.');
      }
      if(out>=n||i!==Math.floor(out*(count-1)/(n-1)))continue;
      const pos=start+stride*i;
      for(let j=0;j<v.length;j++){
        const a=attrs[j];v[j]=ascii?Number(row[a.index]):view[a.get](pos+a.offset,true);
        if(!Number.isFinite(v[j])||Math.abs(v[j])>1e10)throw Error('The scan contains invalid values.');
      }
      const o=out++*width;
      for(let j=0;j<3;j++){
        // Rebase before converting double-precision map coordinates to floats.
        if(o===0)anchor[j]=v[j];
        v[j]-=anchor[j];
        lo[j]=Math.min(lo[j],v[j]);hi[j]=Math.max(hi[j],v[j]);
        points[o+j]=v[j];points[o+3+j]=clamp(gauss ? .5+.282094792*v[j+3] : v[j+3]/255,0,1);
      }
      points[o+6]=gauss?1/(1+Math.exp(-v[6])):1;
      if(gauss)axes(v,points,o+7);
    }
    const center=lo.map((l,i)=>(l+hi[i])/2),extent=Math.max(...hi.map((h,i)=>h-lo[i]));
    if(out!==n||extent<1e-7)throw Error('The scan has no visible extent.');
    for(let o=0;o<points.length;o+=width){
      for(let j=0;j<3;j++)points[o+j]=(points[o+j]-center[j])*2/extent;
      if(gauss)for(let j=7;j<16;j++)points[o+j]=clamp(points[o+j]*2/extent,-3,3);
    }
    return {count,gauss,width,points,n};
  }

  // Bounded counting sort avoids per-splat objects and GC during orbit.
  function sorter(n){
    const index=new Uint32Array(n),bucket=new Uint16Array(n),heads=new Uint32Array(4096);
    return function sort({points,width},forward){
      heads.fill(0);
      for(let i=0,k=0;i<n;i++,k+=width){
        const z=points[k]*forward[0]+points[k+1]*forward[1]+points[k+2]*forward[2];
        bucket[i]=clamp(Math.round(2048-1170*z),0,4095);heads[bucket[i]]++;
      }
      let pos=0;
      for(let i=0;i<4096;i++){const size=heads[i];heads[i]=pos;pos+=size}
      for(let i=0;i<n;i++)index[heads[bucket[i]]++]=i;
      return index;
    };
  }
  const vertex=`#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=1) in vec4 color;
    layout(location=2) in vec3 x;
    layout(location=3) in vec3 y;
    layout(location=4) in vec3 z;
    uniform mat3 view;
    uniform vec2 extent;
    uniform vec2 offset;
    uniform float distanceToTarget, focal, pixelSize, maxSize;
    uniform bool gauss;
    out vec4 rgba;
    out vec3 metric;
    void main(){
      vec3 p=view*position+vec3(0.,0.,distanceToTarget);
      vec2 uv=p.xy/max(.05,p.z);
      float depth=(p.z-.05)/10.;
      gl_Position=vec4((focal*uv+offset)*2./extent,2.*depth-1.,1.);
      gl_PointSize=pixelSize;
      rgba=color;
      metric=vec3(1.);
      if(gauss){
        mat3 basis=view*mat3(x,y,z);
        vec3 dx=vec3(1.,0.,-uv.x)*basis*(focal/max(.05,p.z));
        vec3 dy=vec3(0.,1.,-uv.y)*basis*(focal/max(.05,p.z));
        float a=dot(dx,dx)+.30,b=dot(dx,dy),c=dot(dy,dy)+.30;
        float eigen=.5*(a+c+length(vec2(a-c,2.*b)));
        float size=min(maxSize,ceil(6.*sqrt(eigen)));
        gl_PointSize=size;
        metric=vec3(c,-2.*b,a)*(size*size/max(.0001,a*c-b*b));
      }
    }`;
  const fragment=`#version 300 es
    precision highp float;
    in vec4 rgba;
    in vec3 metric;
    uniform bool gauss;
    out vec4 pixel;
    void main(){
      vec2 q=vec2(gl_PointCoord.x-.5,.5-gl_PointCoord.y);
      if(gauss){
        float power=dot(metric,vec3(q.x*q.x,q.x*q.y,q.y*q.y));
        float weight=rgba.a*exp(-.5*max(0.,power));
        if(power>9.||weight<.0039)discard;
        pixel=vec4(rgba.rgb,weight);
      }else{
        if(dot(q,q)>.25)discard;
        pixel=rgba;
      }
    }`;

  function camera(yaw,pitch,vertical){
    const c=Math.cos(yaw),s=Math.sin(yaw),a=Math.cos(pitch),b=Math.sin(pitch);
    // Column-major matrix. Screen up is positive, Z points into the view.
    const m=[c,-s*b,-s*a,s,c*b,c*a,0,a,-b];
    if(vertical==='y')return [...m.slice(0,3),...m.slice(6),...m.slice(3,6).map(v=>-v)];
    if(vertical==='down')return [...m.slice(0,3),...m.slice(6).map(v=>-v),...m.slice(3,6)];
    return m;
  }
  function display(root,scan){
    const find=s=>root.querySelector(s),canvas=find('canvas');
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false});
    if(!gl)throw Error('The scan viewer needs WebGL 2. Try a device with graphics acceleration.');
    const {points,width,gauss,n}=scan;
    const program=gl.createProgram();
    const at=name=>gl.getUniformLocation(program,name);
    for(const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,src);gl.compileShader(shader);gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
      gl.deleteProgram(program);throw Error('This graphics device cannot project the scan.');
    }
    gl.useProgram(program);
    const vbo=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vbo);gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
    const ebo=gauss?gl.createBuffer():null;
    const sort=gauss?sorter(n):null;
    const layout=gauss?[3,4,3,3,3]:[3,4];let offset=0;
    layout.forEach((size,i)=>{
      gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,size,gl.FLOAT,false,width*4,offset);offset+=size*4;
    });
    gl.uniform1i(at('gauss'),gauss?1:0);
    const maxSize=gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
    if(gauss){
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ebo);
    }else gl.enable(gl.DEPTH_TEST);
    gl.clearColor(.027,.047,.076,1);
    let yaw=.3,pitch=.22,zoom=1,panX=0,panY=0,raf=0,stale=true;
    function frame(){
      raf=0;
      const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
      const d=density(w,h),cw=Math.round(w*d),ch=Math.round(h*d);
      if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch}
      const span=Math.min(cw,ch);
      gl.viewport(0,0,cw,ch);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      const matrix=camera(yaw,pitch,find('select').value);
      gl.uniformMatrix3fv(at('view'),false,matrix);
      gl.uniform2f(at('extent'),cw,ch);
      gl.uniform2f(at('offset'),panX*cw,panY*ch);
      gl.uniform1f(at('distanceToTarget'),4);
      gl.uniform1f(at('focal'),1.46*span*zoom);
      gl.uniform1f(at('pixelSize'),clamp(1.05*span*Math.sqrt(zoom/n),1.2,12));
      gl.uniform1f(at('maxSize'),Math.min(maxSize,mode()==='light'?28:64));
      if(gauss){
        if(stale){
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,sort(scan,[matrix[2],matrix[5],matrix[8]]),gl.DYNAMIC_DRAW);
          stale=false;
        }
        gl.drawElements(gl.POINTS,n,gl.UNSIGNED_INT,0);
      }else gl.drawArrays(gl.POINTS,0,n);
    }
    const draw=()=>{if(!raf)raf=requestAnimationFrame(frame)};
    const active=new Map();
    function move(dx,dy,pan){
      if(pan){panX=clamp(panX+dx/canvas.clientWidth,-6,6);panY=clamp(panY-dy/canvas.clientHeight,-6,6)}
      else{yaw-=dx*.009;pitch=clamp(pitch+dy*.008,-1.56,1.56);stale=true}
      draw();
    }
    function scale(k){zoom=clamp(zoom*k,.45,10);draw()}
    function reset(){zoom=1;yaw=.3;pitch=.22;panX=0;panY=0;stale=true;draw()}
    canvas.onpointerdown=e=>{
      if(e.button!==0&&e.button!==1)return;
      e.preventDefault();canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
      active.set(e.pointerId,{x:e.clientX,y:e.clientY,pan:e.button===1||e.shiftKey});
    };
    canvas.onpointermove=e=>{
      const p=active.get(e.pointerId);if(!p)return;
      const x=e.clientX,y=e.clientY;
      if(active.size===1)move(x-p.x,y-p.y,p.pan||e.shiftKey);
      if(active.size===2){
        const q=[...active.values()].find(a=>a!==p);
        scale(Math.hypot(x-q.x,y-q.y)/Math.max(1,Math.hypot(p.x-q.x,p.y-q.y)));
        move((x-p.x)/2,(y-p.y)/2,true);
      }
      p.x=x;p.y=y;
    };
    canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>active.delete(e.pointerId);
    canvas.onwheel=e=>{e.preventDefault();scale(Math.exp(-e.deltaY*.0012))};
    canvas.onkeydown=e=>{
      const direction={ArrowUp:[0,-14],ArrowDown:[0,14],ArrowLeft:[-14,0],ArrowRight:[14,0]}[e.key];
      if(direction)move(...direction,e.shiftKey);
      else if(['+','=','-'].includes(e.key))scale(e.key==='-' ? .8 : 1.25);
      else if(e.key==='Home')reset();else return;
      e.preventDefault();
    };
    find('select').onchange=reset;
    find('[data-vz=plus]').onclick=()=>scale(1.25);find('[data-vz=minus]').onclick=()=>scale(.8);
    find('[data-vz=reset]').onclick=reset;
    const ro=new ResizeObserver(draw);ro.observe(canvas);draw();
    return {
      draw,
      dispose(){
        ro.disconnect();cancelAnimationFrame(raf);active.clear();
        gl.deleteBuffer(vbo);if(ebo)gl.deleteBuffer(ebo);gl.deleteProgram(program);
        canvas.onpointerdown=canvas.onpointermove=canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=canvas.onwheel=canvas.onkeydown=null;
        find('select').onchange=null;
        for(const button of root.querySelectorAll('button'))button.onclick=null;
        canvas.width=1;canvas.height=1;
      }
    };
  }
  function open(){
    showModal('rvGraphics','3D quality and scans',
      '<section class="rvVisual"><div role="group" aria-label="Rendering quality" class="rvModes">'+
      Object.entries(modes).map(([id,opt])=>'<button type="button" data-quality="'+id+'">'+opt.label+'</button>').join('')+
      '</div><p class="rvInfo" role="status"></p><div class="rvBrowse"><div><h3>View a 3D scan</h3>'+
      '<p>Choose an uncompressed PLY from a photogrammetry app. Use an RGB point cloud or Gaussian splats, up to 80 MB. Mesh exports show colored vertices only.</p></div>'+
      '<button class="primary" type="button" data-vz="file">Open PLY</button><input type="file" accept=".ply" aria-label="Choose PLY scan" hidden></div>'+
      '<p class="rvMeta" role="status"></p><div class="rvDisplay" hidden>'+
      '<canvas tabindex="0" aria-label="Scan. Drag or use arrows to rotate. Shift and drag to pan. Plus and minus zoom."></canvas>'+
      '<div class="rvBar"><label>Up axis <select><option value="z">Z</option><option value="y">Y</option><option value="down">−Y</option></select></label>'+
      '<button type="button" class="secondary" data-vz="minus" aria-label="Zoom out">−</button><button type="button" class="secondary" data-vz="plus" aria-label="Zoom in">+</button>'+
      '<button type="button" class="secondary" data-vz="reset">Reset</button><button type="button" class="link" data-vz="clear">Clear scan</button></div>'+
      '<p>Drag to orbit. Pinch or scroll to zoom. Pan with two fingers or the mouse wheel button.</p></div>'+
      '<small>Scans stay in memory until you clear them or close this dialog. Your saved design stays unchanged.</small></section>');
    const root=modal.querySelector('.rvVisual'),find=s=>root.querySelector(s);
    const input=find('input'),note=find('.rvMeta'),area=find('.rvDisplay');
    let preview,revision=0;
    function clear(){
      revision++;preview?.dispose();preview=null;
      note.textContent='';input.value='';area.hidden=true;
    }
    const clean=new MutationObserver(()=>{
      if(!root.isConnected||!modal.open){clear();clean.disconnect()}
    });
    clean.observe(modal,{childList:true,attributes:true,attributeFilter:['open']});
    function update(saved=true){
      for(const b of root.querySelectorAll('[data-quality]'))b.setAttribute('aria-pressed',String(b.dataset.quality===mode()));
      find('.rvInfo').textContent=({auto:'Adaptive resolution for everyday viewing.',detail:'Sharper roof edges and finer photo detail. Uses more graphics memory.',light:'Lower resolution and fewer samples for smoother navigation.'})[mode()]+
        ' Up to '+modes[mode()].points.toLocaleString()+' points per new scan.'+(saved?'':' Changed for this session only.');
      preview?.draw();
    }
    for(const b of root.querySelectorAll('[data-quality]'))b.onclick=()=>update(change(b.dataset.quality));
    find('[data-vz=file]').onclick=()=>input.click();
    input.onchange=async()=>{
      const file=input.files[0];if(!file)return;
      clear();const job=revision;
      try{
        if(!file.size||file.size>maxBytes)throw Error('Choose a non-empty PLY up to 80 MB.');
        note.textContent='Reading scan on this device…';
        const bytes=await file.arrayBuffer();
        if(job!==revision||!root.isConnected||!modal.open)return;
        const scan=decodePLY(bytes);
        area.hidden=false;find('select').value=scan.gauss?'down':'z';
        preview=display(area,scan);
        find('[data-vz=clear]').onclick=clear;
        note.textContent=(scan.gauss?'Gaussian splats · base colors':'RGB point cloud')+' · '+scan.n.toLocaleString()+
          (scan.count===scan.n?' points':' of '+scan.count.toLocaleString()+' points');
      }catch(e){if(job===revision){clear();note.textContent=e.message||'The scan could not be opened.'}}
    };
    update();modal.scrollTop=0;
  }
  // Inverse mapping from a rectangular facade to four photo corners.
  // Mapping all pixels in one pass avoids cracks at triangle boundaries.
  function projective(corners){
    if(!Array.isArray(corners)||corners.length!==4||!corners.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))
      throw Error('Place all four corners inside the photo.');
    for(let i=0;i<4;i++){
      const a=corners[i],b=corners[(i+1)%4],c=corners[(i+2)%4];
      if((b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0])<.005)
        throw Error('Keep each corner in order and spread them farther apart.');
    }
    const [[a,b],[c,d],[e,f],[g,h]]=corners;
    const den=(c-e)*(h-f)-(g-e)*(d-f);
    const x=a-c+e-g,y=b-d+f-h;
    const p=(x*(h-f)-(g-e)*y)/den,q=((c-e)*y-x*(d-f))/den;
    return [c-a+p*c,g-a+q*g,a,d-b+p*d,h-b+q*h,b,p,q];
  }
  function rectify(src,dst,corners){
    const [a,b,c,d,e,f,p,q]=projective(corners);
    const {width:w,height:h,data}=src;
    for(let j=0,k=0;j<dst.height;j++){
      const v=(j+.5)/dst.height;
      for(let i=0;i<dst.width;i++,k+=4){
        const u=(i+.5)/dst.width,den=1+p*u+q*v;
        const x=clamp(w*(a*u+b*v+c)/den-.5,0,w-1),y=clamp(h*(d*u+e*v+f)/den-.5,0,h-1);
        const l=Math.min(w-2,Math.floor(x)),t=Math.min(h-2,Math.floor(y));
        const iu=x-l,iv=y-t;
        for(let z=0;z<3;z++){
          const n=(l+t*w)*4+z,m=n+4*w;
          dst.data[k+z]=((1-iu)*data[n]+iu*data[n+4])*(1-iv)+((1-iu)*data[m]+iu*data[m+4])*iv;
        }
        dst.data[k+3]=255;
      }
    }
  }
  function correctPhoto(pic,corners,aspect){
    if(!pic.complete||!pic.naturalWidth)throw Error('Wait for the photo to finish loading.');
    const w=pic.naturalWidth,h=pic.naturalHeight,canvas=document.createElement('canvas');
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(pic,0,0);
    const src=ctx.getImageData(0,0,w,h),long=Math.max(w,h);
    canvas.width=Math.max(160,Math.round(long*Math.min(1,aspect)));
    canvas.height=Math.max(160,Math.round(long*Math.min(1,1/aspect)));
    const result=ctx.createImageData(canvas.width,canvas.height);
    rectify(src,result,corners);ctx.putImageData(result,0,0);
    let output=canvas.toDataURL('image/jpeg',.91);
    if(output.length>760000)output=canvas.toDataURL('image/jpeg',.66);
    canvas.width=0;
    if(output.length>760000)throw Error('The corrected image is too large. Try a smaller photo.');
    return output;
  }
  function align(host,face,aspect,gable,apply){
    const names=['Upper left','Upper right','Lower right','Lower left'];
    const [l,t,r,b]=face.crop;
    const corners=[[l,t],[r,t],[r,b],[l,b]];
    host.innerHTML='<details class="rvAlign"><summary>Correct perspective</summary>'+
      '<small>Drag the four markers to the corners of the '+(gable?'rectangle around the entire wall. Extend the top edge to ridge height.':'wall, with the top edge at the eaves.')+
      ' Use the arrow keys for fine adjustments.</small>'+
      '<div class="rvQuad"><img alt="Wall alignment">'+
      '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon/></svg>'+
      names.map((name,i)=>'<button type="button" aria-label="'+name+' corner">'+(i+1)+'</button>').join('')+
      '</div><div class="capActions"><button type="button" data-vz="apply" class="secondary">Straighten photo</button>'+
      '<button class="link" data-vz="reset" type="button">Match crop</button></div><small role="status"></small></details>';
    const pic=host.querySelector('img'),quad=host.querySelector('.rvQuad'),label=host.querySelector('[role=status]');
    const polygon=quad.querySelector('polygon'),handles=[...quad.querySelectorAll('button')];
    pic.src=face.src;
    function paint(){
      handles.forEach((button,j)=>{
        button.style.left=corners[j][0]*100+'%';button.style.top=corners[j][1]*100+'%';
      });
      polygon.setAttribute('points',corners.map(([x,y])=>x*100+','+y*100).join(' '));
      label.textContent='';
    }
    handles.forEach((button,i)=>{
      button.onpointerdown=e=>{
        if(e.button!==0)return;
        button.setPointerCapture(e.pointerId);
        const rect=quad.getBoundingClientRect(),offset=[...corners[i]];
        button.onpointermove=event=>{
          corners[i]=[clamp(offset[0]+(event.clientX-e.clientX)/rect.width,0,1),clamp(offset[1]+(event.clientY-e.clientY)/rect.height,0,1)];
          paint();
        };
      };
      button.onlostpointercapture=()=>{button.onpointermove=null};
      button.onkeydown=e=>{
        const dir={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
        if(dir){
          e.preventDefault();
          corners[i]=corners[i].map((v,j)=>clamp(v+dir[j]*(e.shiftKey ? .02 : .002),0,1));paint();
        }
      };
    });
    host.querySelector('[data-vz=apply]').onclick=()=>{
      try{apply(correctPhoto(pic,corners,aspect()))}
      catch(e){label.textContent=e.message}
    };
    host.querySelector('[data-vz=reset]').onclick=()=>{
      const [x,y,a,z]=face.crop;corners.splice(0,4,[x,y],[a,y],[a,z],[x,z]);paint();
    };
    paint();
  }
  const api=Object.freeze({mode,density,open,align});
  if(typeof module!=='undefined'&&module.exports)module.exports={api,inspectPLY,decodePLY,sorter,camera,change,rectify,projective};
  return api;
})();
