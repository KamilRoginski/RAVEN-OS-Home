'use strict';
// A single editable envelope estimated on this device. No frame or clip is
// sent anywhere. Missing views remain explicitly untextured.
globalThis.RavenCapture=(()=>{
  const sides=['Front','Right','Back','Left'], roofs=['Gable at front','Gable at side','Hip','Flat'];
  const bound=(a,l,h)=>Math.max(l,Math.min(h,a)),rnd=x=>Math.round(x*10)/10;
  const key=()=>globalThis.RavenSuite?.key('capture')||((globalThis.RavenHome?'raven:private':'raven:home')+':capture');
  const limits={width:[3,42],depth:[3,42],height:[2,16],rise:[.3,9]};
  const blank=()=>({version:1,width:10,depth:8,height:5.6,rise:2.6,roof:0,faces:[null,null,null,null],garage:{side:0,width:3.5,depth:6}});
  const exact=(obj,fields)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===fields.length&&fields.every(f=>Object.hasOwn(obj,f));
  // Only accept the bounded JPEG payload our own canvas creates. Check
  // image dimensions before a backup can hand data to the browser decoder.
  function imageSafe(src){
    if(typeof src!=='string'||src.length>800000||!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$/.test(src))return false;
    let b;
    try{b=atob(src.slice(23))}catch{return false}
    const word=i=>b.charCodeAt(i)*256+b.charCodeAt(i+1);
    if(word(0)!==0xffd8||word(b.length-2)!==0xffd9)return false;
    let validSize=false;
    for(let i=2;i<b.length-4;){
      if(b.charCodeAt(i)!==255)return false;
      const marker=b.charCodeAt(i+1),len=word(i+2);
      if(marker===0xe1||marker===0xfe)return false;
      if(len<2||i+2+len>b.length-2)return false;
      if(marker===0xda)return validSize;
      if([0xc0,0xc1,0xc2].includes(marker)){
        if(validSize||len<8)return false;
        const w=word(i+7),h=word(i+5);
        if(w<160||h<160||w>960||h>960)return false;
        validSize=true;
      }
      i+=len+2;
    }
    return false;
  }
  const valid=(m)=>exact(m,['version','roof','garage','faces',...Object.keys(limits)])&&m.version===1&&Number.isInteger(m.roof)&&!!roofs[m.roof]&&
    exact(m.garage,['side','width','depth'])&&[0,-1,1].includes(m.garage.side)&&
    Number.isFinite(m.garage.width)&&m.garage.width>=2.4&&m.garage.width<=10&&
    Number.isFinite(m.garage.depth)&&m.garage.depth>=2.5&&m.garage.depth<=24&&
    (!m.garage.side||m.garage.depth<=m.depth)&&
    Object.entries(limits).every(([k,[lo,hi]])=>Number.isFinite(m[k])&&m[k]>=lo&&m[k]<=hi)&&
    Array.isArray(m.faces)&&m.faces.length===4&&[...m.faces].every(f=>f===null||(
      exact(f,['src','crop'])&&imageSafe(f.src)&&
      Array.isArray(f.crop)&&f.crop.length===4&&[...f.crop].every(Number.isFinite)&&f.crop[0]>=0&&f.crop[1]>=0&&
      f.crop[2]<=1&&f.crop[3]<=1&&f.crop[2]-f.crop[0]>=.08&&f.crop[3]-f.crop[1]>=.08))&&JSON.stringify(m).length<=3200000;
  let cached;
  function read(){
    try{
      const data=localStorage.getItem(key());
      if(data&&data.length<=3200000){
        const m=JSON.parse(data);
        if(data===cached||valid(m)){cached=data;return m}
      }
    }catch{}
    return null;
  }

  // Fit a centered silhouette from the upper sky edge, then look for
  // continuous vertical wall edges and a strong horizontal ground line.
  function analyse({data,width:w,height:h}){
    const l=new Float32Array(w*h),pixel=(x,y)=>4*(x+y*w),sky=[0,0,0];
    let contrast=0,total=0,total2=0,n=0;
    for(let i=0;i<l.length;i++){
      l[i]=.299*data[i*4]+.587*data[i*4+1]+.114*data[i*4+2];
      if(i<w*3)for(let k=0;k<3;k++)sky[k]+=data[i*4+k]/(3*w);
      if(i%w>w*.16&&i%w<w*.84&&i>w*h*.17&&i<w*h*.82){
        total+=l[i];total2+=l[i]*l[i];n++;
        contrast+=Math.abs(4*l[i]-l[i-1]-l[i+1]-l[i-w]-l[i+w]);
      }
    }
    const sd=Math.sqrt(Math.max(0,total2/n-(total/n)**2));
    const line=new Float32Array(w);
    for(let x=0;x<w;x++){
      let run=0;
      for(let y=1;y<h-1;y++){
        const i=pixel(x,y);
        const d=Math.hypot(data[i]-sky[0],data[i+1]-sky[1],data[i+2]-sky[2]);
        run=d>64?run+1:0;
        if(run===3){line[x]=y-1.5;break}
      }
    }
    const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
    // Luminance alone can miss a tan wall against a blue sky. Cap the
    // colour contrast so a short, bright window frame cannot outvote a
    // long, continuous boundary between the building and background.
    function edge(i,j){
      const diff=Math.max(Math.abs(data[i]-data[j]),Math.abs(data[i+1]-data[j+1]),Math.abs(data[i+2]-data[j+2]));
      return bound((diff-9)/42,0,1);
    }
    function vertical(dir){
      let best=Math.round((dir===1?.07:.93)*w),score=.26;
      const gap=Math.max(2,Math.round(w*.018));
      for(let k=1;k<w*.4;k++){
        const x=dir===1?k:w-k-1;
        let support=0,streak=0,longest=0;
        for(let y=Math.floor(h*.12);y<h*.92;y++){
          const i=pixel(x,y),c=edge(i-4,i+4);
          support+=c;streak=c>.34?streak+1:Math.max(0,streak-5);
          longest=Math.max(longest,streak);
        }
        // A real corner also produces a step in the skyline. A window
        // normally has roof on both sides and receives no such bonus.
        const inward=line[x+dir*gap],outward=line[x-dir*gap];
        const step=inward&&outward?bound((outward-inward)/h,0,.4):0;
        const vote=(support+longest)/h+step*Math.min(1,support/(h*.18))-.14*k/w;
        if(vote>score){best=x;score=vote}
      }
      // Recenter the winning two-pixel edge on the actual colour change.
      // This avoids biasing the left and right corners differently when
      // high-contrast borders have been softened by phone downsampling.
      let weighted=0,mass=0;
      for(let x=Math.max(1,best-1);x<=Math.min(w-1,best+2);x++){
        let support=0;
        for(let y=Math.floor(h*.25);y<h*.83;y++){
          const i=pixel(x,y);support+=edge(i-4,i);
        }
        weighted+=x*support**2;mass+=support**2;
      }
      return mass>1?weighted/mass:best;
    }
    const left=vertical(1),right=vertical(-1),span=right-left;
    // Favor horizontal lines that stop at the two wall corners. A road
    // or lawn horizon running across the full image scores much lower.
    function horizontal(start,end,threshold){
      let best=null,score=threshold;
      for(let y=Math.max(1,Math.floor(start));y<Math.min(h-1,end);y++){
        let inside=0,outside=0,count=0;
        for(let x=0;x<w;x++){
          const i=pixel(x,y),c=edge(i-w*4,i+w*4);
          if(x>left&&x<right)inside+=c;
          else if(x<left-1||x>right+1){outside+=c;count++}
        }
        const vote=inside/(span-1)-.87*outside/Math.max(1,count);
        if(vote>score){score=vote;best=y}
      }
      if(best===null)return null;
      let weighted=0,mass=0;
      for(let y=Math.max(1,best-1);y<=Math.min(h-1,best+2);y++){
        let support=0;
        for(let x=Math.ceil(left);x<right;x++){
          const i=pixel(x,y);support+=edge(i-w*4,i);
        }
        weighted+=y*support**2;mass+=support**2;
      }
      return mass>1?weighted/mass:best;
    }
    const bottom=horizontal(.62*h,.975*h,.24)??Math.round(.88*h);
    const points=Array.from({length:17},(_,j)=>{
      const x=Math.round(left+span*(.06+.88*j/16));
      return median(Array.from(line.slice(Math.max(0,x-2),Math.min(w,x+3))));
    });
    // Fit y = apex + rise * distance from ridge. Robust pairwise slopes
    // extrapolate to the corners rather than measuring from cropped peaks.
    const slopes=[],dist=points.map((_,j)=>Math.abs(j-8)*.11);
    for(let i=0;i<17;i++)for(let j=0;j<17;j++){
      if(dist[j]-dist[i]>.25)slopes.push((points[j]-points[i])/(dist[j]-dist[i]));
    }
    const rise=median(slopes);
    const apex=median(points.map((p,j)=>p-dist[j]*rise));
    const edge1=median(points.slice(0,3)),edge2=median(points.slice(-3));
    const deviation=points.reduce((s,p,j)=>s+Math.abs(p-(apex+rise*dist[j])),0)/17;
    const detected=apex>h*.04&&apex<h*.53&&apex+rise<h*.66&&bottom>apex+rise+h*.14&&
      Math.abs(edge1-edge2)<h*.095&&deviation<h*.067&&rise>-h*.05;
    const pitched=detected&&rise>Math.max(.055*h,.055*span);
    const top=detected?bound(apex,0,h*.57):.15*h;
    const eave=pitched?(horizontal(apex+rise-.045*h,apex+rise+.045*h,.78)??apex+rise):
      detected?horizontal(top+.07*h,top+.55*(bottom-top),.71):null;
    // A flat skyline may also be a pitched roof seen from its long side.
    // Ask for confirmation instead of claiming a measured pitch or scale.
    const level=Math.abs(edge1-edge2)/h;
    const score=Math.min(sd,62)*.4+Math.min(contrast/n,35)+(detected?18:0)-Math.abs(total/n-130)*.12-
      24*level-20*Math.abs(.5-(left+right)/(2*w));
    // A compact luma fingerprint distinguishes a pause facing a wall from
    // a pan through a corner, without assuming consistent walking speed.
    const fingerprint=new Float32Array(60);
    for(let i=0;i<60;i++){
      const x=Math.floor((i%10+.5)*w/10),y=Math.floor((Math.floor(i/10)+.5)*h/6);
      fingerprint[i]=(l[x+y*w]+l[x-1+y*w]+l[x+1+y*w]+l[x+(y+1)*w])/4;
    }
    return {score,fingerprint,usable:sd>8&&contrast/n>1.1,detected,pitched,aspect:span/(bottom-top),
      pitch:rise/span,crop:[left/w,top/h,right/w,bottom/h],
      eave:eave==null?null:eave/h,wallAspect:eave==null?null:span/(bottom-eave)};
  }
  // Inspect bytes before decoding. A misleading extension or MIME label
  // cannot make an SVG, animated image or oversized bitmap a wall texture.
  const formats='JPEG, PNG or WebP';
  function photoHeader(buf){
    const d=new DataView(buf),n=d.byteLength;
    const byte=i=>d.getUint8(i),short=i=>d.getUint16(i),long=i=>d.getUint32(i);
    const le24=i=>byte(i)+256*byte(i+1)+65536*byte(i+2);
    function size(type,w,h){
      if(Math.min(w,h)<160||Math.max(w,h)>12000||w*h>52000000||Math.max(w,h)/Math.min(w,h)>6)
        throw Error('Use a photo at least 160 pixels on both sides, up to 52 megapixels and 12,000 pixels per side. Crop wide panoramas first.');
      return type;
    }
    if(n>=24&&long(0)===0x89504e47&&long(4)===0x0d0a1a0a&&long(12)===0x49484452){
      for(let i=8;i+8<=n;i+=12+long(i)){
        if(long(i+4)===0x6163544c)throw Error('Use a still PNG instead of an animation.');
        if(long(i+4)===0x49444154)break;
      }
      return size('image/png',long(16),long(20));
    }
    if(n>=30&&long(0)===0x52494646&&long(8)===0x57454250){
      if(long(12)===0x56503858){
        if(byte(20)&2)throw Error('Use a still WebP instead of an animation.');
        return size('image/webp',1+le24(24),1+le24(27));
      }
      if(long(12)===0x56503820&&le24(23)===0x2a019d)
        return size('image/webp',d.getUint16(26,true)&16383,d.getUint16(28,true)&16383);
      if(long(12)===0x5650384c&&byte(20)===0x2f){
        const bits=d.getUint32(21,true);
        return size('image/webp',1+(bits&16383),1+((bits>>>14)&16383));
      }
    }
    if(n>=12&&short(0)===0xffd8){
      for(let i=2;i+9<n&&byte(i)===255;){
        if(byte(i+1)===255){i++;continue}
        const len=short(i+2),tag=byte(i+1);
        if(len<2||tag===0xda)break;
        if([0xc0,0xc1,0xc2].includes(tag)&&len>=8)return size('image/jpeg',short(i+7),short(i+5));
        i+=2+len;
      }
    }
    throw Error('Choose a still '+formats+' photo. On iPhone, export HEIC as JPEG first.');
  }
  async function decodePhoto(file,signal){
    if(!file?.size||file.size>20*1024*1024)throw Error('Choose a photo up to 20 MB.');
    if(file.type&& !/^image\/(?:jpeg|jpg|png|webp)$/i.test(file.type))throw Error('Choose a '+formats+' photo. Convert HEIC to JPEG first.');
    const mime=photoHeader(await file.slice(0,512*1024).arrayBuffer());
    if(signal.aborted)throw Error('Cancelled');
    const image=new Image(),canvas=document.createElement('canvas'),probe=document.createElement('canvas');
    const url=URL.createObjectURL(file.slice(0,file.size,mime));
    try{
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(failed,15000);
        function finish(ok){
          clearTimeout(timeout);
          image.onload=image.onerror=null;
          signal.removeEventListener('abort',failed);
          ok?resolve():reject(Error('Could not read the photo. Try a different JPEG.'));
        }
        function failed(){finish(false)}
        image.onload=()=>finish(true);image.onerror=failed;
        signal.addEventListener('abort',failed,{once:true});
        image.src=url;
      });
      if(signal.aborted)throw Error('Cancelled');
      // Browser decoding honors EXIF orientation. Only canvas pixels are
      // re-encoded. The original bytes, name and GPS tags are never saved.
      const w=image.naturalWidth,h=image.naturalHeight,dim=Math.max(w,h);
      if(!w||!h||dim>12000||w*h>52000000)throw Error('The image is too large to process.');
      const scale=Math.min(1,960/dim);
      canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
      if(Math.min(canvas.width,canvas.height)<160)throw Error('Choose a larger photo.');
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#c6d9e3';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.imageSmoothingQuality='high';ctx.drawImage(image,0,0,canvas.width,canvas.height);
      probe.width=Math.round(192*w/dim);probe.height=Math.round(192*h/dim);
      const px=probe.getContext('2d',{willReadFrequently:true});
      px.drawImage(canvas,0,0,probe.width,probe.height);
      const info=analyse(px.getImageData(0,0,probe.width,probe.height));
      if(!info.usable){info.detected=false;info.pitched=false}
      if(!info.detected)info.crop=[0,0,1,1];
      let src=canvas.toDataURL('image/jpeg',.88);
      if(src.length>760000)src=canvas.toDataURL('image/jpeg',.62);
      if(src.length>760000||!imageSafe(src))throw Error('Could not prepare this photo. Try a smaller JPEG.');
      return {src,info,photo:true};
    }finally{
      image.removeAttribute('src');URL.revokeObjectURL(url);
      canvas.width=0;probe.width=0;
    }
  }
  // Changing an occupied assignment swaps labels instead of silently
  // discarding another image. No user's original photo is altered.
  function reassign(order,index,next){
    const previous=order[index],other=order.indexOf(next);
    if(other>=0)order[other]=previous;
    order[index]=next;
  }
  function coverage(faces){
    const seen=new Map(),missing=[],duplicates=[];
    faces.forEach((face,i)=>{
      if(!face)missing.push(sides[i]);
      else if(seen.has(face.src))duplicates.push(seen.get(face.src)+' and '+sides[i]);
      else seen.set(face.src,sides[i]);
    });
    return {missing,duplicates};
  }
  function installPhotos(m,groups,photos,order,autoFit){
    if(!photos.length||photos.length>4||order.length!==photos.length||new Set(order).size!==order.length||
      !order.every(i=>Number.isInteger(i)&&i>=0&&i<4))throw Error('Assign each photo to a different wall.');
    for(let i=0;i<4;i++){
      const index=order.indexOf(i);if(index<0)continue;
      const shot=photos[index];
      if(autoFit&&!m.faces[i])fit(m,shot.info,i);
      groups[i]=[shot];
      m.faces[i]={src:shot.src,crop:faceCrop(m,shot.info,i)};
    }
    m.garage.depth=Math.min(m.garage.depth,m.depth);
    return Math.min(...order);
  }

  // A level skyline on a side view may include the whole sloped roof.
  // Project only the wall below the eaves onto a rectangular side face.
  function sideRoof(m,a,side){
    return a.detected&&!a.pitched&&m.roof!==3&&m.roof!==side%2;
  }
  function faceCrop(m,a,side){
    const crop=a.crop.slice();
    if(sideRoof(m,a,side)&&a.eave!=null)crop[1]=a.eave;
    return crop;
  }
  function estimateHeight(m,a,side){
    const base=side%2?m.depth:m.width;
    if(a.wallAspect&&(a.pitched||sideRoof(m,a,side)))return base/a.wallAspect;
    return base/a.aspect-(m.roof===side%2?m.rise:0);
  }
  function fit(m,a,side){
    const base=side%2?'depth':'width';
    if(a.detected){
      if(a.pitched&&(!m.faces.some(Boolean)||m.roof===3)){m.roof=side%2;m.rise=rnd(bound(a.pitch*m[base],.4,8))}
      else if(!m.faces.some(Boolean))m.roof=3;
      if(!m.faces.some(Boolean))m.height=rnd(bound(estimateHeight(m,a,side),2.4,14));
      else if(!m.faces[(side+2)%4]){
        // The previous view supplies a scale for the shared vertical axis.
        // Compare equal wall heights, or compare the full ridge height when
        // a reliable eave is unavailable on the sloped side.
        const wall=a.wallAspect&&(a.pitched||sideRoof(m,a,side));
        m[base]=rnd(bound(wall?m.height*a.wallAspect:(m.height+(m.roof===3?0:m.rise))*a.aspect,3,42));
      }
    }
  }
  // A known exterior wall length resolves the scale ambiguity, while
  // keeping the photo-derived aspect ratios of all adjoining walls.
  function rescale(m,side,metres){
    if(!Number.isFinite(metres)||metres<=0)throw Error('Use a measured width in meters.');
    const ratio=metres/(side%2?m.depth:m.width);
    const next={};
    for(const [name,[min,max]] of Object.entries(limits)){
      const length=rnd(m[name]*ratio);
      if(name==='rise'&&m.roof===3)continue;
      if(length<min||length>max)throw Error('The estimated '+name+' would be outside '+min+' to '+max+' m. Adjust dimensions individually.');
      next[name]=length;
    }
    if(m.garage.side&&next.depth<m.garage.depth)throw Error('Shorten the garage depth first. Its measurements stay fixed.');
    Object.assign(m,next);
    m.garage.depth=Math.min(m.depth,m.garage.depth);
  }
  const pickTimes=(seconds,all)=>{
    const count=all?32:bound(Math.round(seconds*2),6,20);
    return Array.from({length:count},(_,i)=>({time:seconds*(i+.5)/count,group:all?Math.floor(i/8):0}));
  };
  function groupFrames(frames,all){
    const diff=(a,b)=>a.info.fingerprint.reduce((sum,v,j)=>sum+Math.abs(v-b.info.fingerprint[j]),0)/60;
    const delta=frames.map((f,i)=>i?diff(f,frames[i-1]):0),cuts=[0];
    if(all){
      for(let q=1;q<=3;q++){
        const nominal=q*frames.length/4;
        let best=nominal,score=-Infinity;
        for(let i=Math.max(cuts.at(-1)+3,nominal-4);i<=nominal+4;i++){
          if(i>=frames.length-2)continue;
          const change=delta[i]-.32*(delta[i-1]+delta[i+1])-4*Math.abs(i-nominal);
          if(change>score){best=i;score=change}
        }
        cuts.push(best);
      }
    }
    cuts.push(frames.length);
    for(const [i,f] of frames.entries())f.rank=f.info.score-.22*Math.min(90,(delta[i]||0)+(delta[i+1]||0));
    return cuts.slice(1).map((end,j)=>frames.slice(cuts[j],end).filter(f=>f.src).sort((a,b)=>b.rank-a.rank));
  }
  function wait(video,name,signal){
    return new Promise((ok,fail)=>{
      const timer=setTimeout(()=>end(false),12500);
      function end(good){
        clearTimeout(timer);
        video.removeEventListener(name,ready);video.removeEventListener('error',bad);
        signal.removeEventListener('abort',bad);
        good?ok():fail(Error('Unable to decode this video. Try a short H.264 MP4 in your browser.'));
      }
      function ready(){end(true)}
      function bad(){end(false)}
      video.addEventListener(name,ready);video.addEventListener('error',bad);
      signal.addEventListener('abort',bad,{once:true});
    });
  }
  async function decode(file,all,signal,progress){
    if(!file?.size||file.size>400*1024*1024||!(file.type.startsWith('video/')||(!file.type&&/\.(mp4|mov|webm|m4v)$/i.test(file.name))))throw Error('Choose a video up to 400 MB.');
    const v=document.createElement('video'),url=URL.createObjectURL(file);
    v.muted=true;v.playsInline=true;v.preload='auto';
    const canvas=document.createElement('canvas'),probe=document.createElement('canvas');
    const ctx=canvas.getContext('2d'),px=probe.getContext('2d',{willReadFrequently:true});
    try{
      const ready=wait(v,'loadedmetadata',signal);
      v.src=url;v.load();await ready;
      if(v.duration<.5||!Number.isFinite(v.duration)||v.duration>240||Math.min(v.videoWidth,v.videoHeight)<80)
        throw Error('Use a video between ½ second and 4 minutes, at least 80 pixels on each side.');
      const scale=Math.min(1,960/Math.max(v.videoWidth,v.videoHeight));
      canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale);
      if(Math.min(canvas.width,canvas.height)<160)throw Error('Use a larger clip with the house centered.');
      const k=192/Math.max(canvas.width,canvas.height);
      probe.width=Math.round(canvas.width*k);probe.height=Math.round(canvas.height*k);
      const frames=[],steps=pickTimes(v.duration,all);
      for(const [i,{time}] of steps.entries()){
        if(signal.aborted)throw Error('Cancelled');
        const ready=wait(v,'seeked',signal);v.currentTime=time;await ready;
        px.drawImage(v,0,0,probe.width,probe.height);
        const info=analyse(px.getImageData(0,0,probe.width,probe.height));
        const sample={time,info};frames.push(sample);
        if(info.usable){
          ctx.drawImage(v,0,0,canvas.width,canvas.height);
          let src=canvas.toDataURL('image/jpeg',.84);
          if(src.length>760000)src=canvas.toDataURL('image/jpeg',.58);
          if(src.startsWith('data:image/jpeg;')&&src.length<=760000){
            sample.src=src;sample.thumb=probe.toDataURL('image/jpeg',.68);
          }
        }
        progress(i+1,steps.length);
      }
      if(!frames.some(g=>g.src))throw Error('No clear frames found. Try a brighter, slower pass with the roof and ground visible.');
      return groupFrames(frames,all);
    }finally{
      v.removeAttribute('src');v.load();URL.revokeObjectURL(url);
      canvas.width=0;probe.width=0;
    }
  }

  // Convex walls and roof planes in metres, with outward winding. The
  // viewer maps each chosen photo onto its own wall, never onto the scene.
  const plus=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const mul=(a,k)=>a.map(x=>x*k),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const mix=(a,b,k)=>plus(a,mul(sub(b,a),k));
  const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
  function shape(m){
    const u=m.width/2,v=m.depth/2,h=m.height,t=h+(m.roof===3?0:m.rise);
    const rim=[[-u,-v,h],[u,-v,h],[u,v,h],[-u,v,h]];
    const rx=m.roof===1?u:m.roof===2?Math.max(0,u-v):0;
    const ry=m.roof===0?v:m.roof===2?Math.max(0,v-u):0;
    const ridge=rim.map(([x,y])=>[Math.sign(x)*rx,Math.sign(y)*ry,t]);
    const walls=[],tiles=[];
    for(let i=0;i<4;i++){
      const j=(i+1)%4,a=rim[i],b=rim[j],apex=ridge[i];
      const face=[[a[0],a[1],0],[b[0],b[1],0],b,a];
      if(m.roof===i%2)face.splice(3,0,apex);
      else if(m.roof!==3)tiles.push([a,b,ridge[j],apex]);
      walls.push(face);
    }
    if(m.roof===3)tiles.push(rim);
    let wing=null;
    if(m.garage.side){
      const {side,width,depth}=m.garage;
      const x=side*u,xx=x+side*width,y=-v,yy=y+Math.min(depth,m.depth),z=Math.min(2.85,h);
      const left=Math.min(x,xx),right=Math.max(x,xx);
      const base=[[left,y,0],[right,y,0],[right,yy,0],[left,yy,0]];
      const top=base.map(p=>plus(p,[0,0,z]));
      wing={base,top,walls:base.map((p,i)=>[p,base[(i+1)%4],top[(i+1)%4],top[i]])};
    }
    return {walls,tiles,top:t,wing};
  }

  // Subdivide the photograph in world space before projecting it. Each
  // triangle uses a local affine map, including a half-pixel seam overlap.
  function texture(ctx,img,crop,quad,project){
    const [u,v,r,b]=crop,iw=img.naturalWidth,ih=img.naturalHeight;
    const mode=globalThis.RavenVisuals?.mode();
    const [nx,ny]=mode==='detail'?[16,12]:mode==='light'?[5,4]:[9,7];
    const sx=(r-u)*iw/nx,sy=(b-v)*ih/ny;
    function tri(a,p,q,x,y,sgn){
      const center=[(a[0]+p[0]+q[0])/3,(a[1]+p[1]+q[1])/3];
      ctx.save();ctx.beginPath();
      for(const pt of [a,p,q]){
        const dx=pt[0]-center[0],dy=pt[1]-center[1],k=1/Math.max(.5,Math.hypot(dx,dy));
        ctx.lineTo(pt[0]+k*dx,pt[1]+k*dy);
      }
      ctx.closePath();ctx.clip();
      ctx.transform((p[0]-a[0])/sx*sgn,(p[1]-a[1])/sx*sgn,(q[0]-a[0])/sy*sgn,(q[1]-a[1])/sy*sgn,a[0],a[1]);
      ctx.drawImage(img,-x,-y);
      ctx.restore();
    }
    // Top left, top right, bottom right, bottom left.
    function row(j){
      const a=mix(quad[0],quad[3],j/ny),b=mix(quad[1],quad[2],j/ny);
      return Array.from({length:nx+1},(_,i)=>project(mix(a,b,i/nx)));
    }
    let top=row(0);
    for(let j=0;j<ny;j++){
      const bot=row(j+1);
      for(let i=0;i<nx;i++){
        const x=u*iw+sx*i,y=v*ih+sy*j;
        tri(top[i],top[i+1],bot[i],x,y,1);
        tri(bot[i+1],bot[i],top[i+1],x+sx,y+sy,-1);
      }
      top=bot;
    }
  }

  // Sample an irregular grass texture along each viewing ray at ground
  // level. The three scales stay attached to the site during orbit/zoom.
  function grassLayer(){
    const sheet=document.createElement('canvas'),pen=sheet.getContext('2d');
    let pixels,seed=24193;
    const noise=Float32Array.from({length:65536},()=>{
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296-.5;
    });
    const grain=(x,y)=>noise[(x&255)+((y&255)<<8)];
    function patch(x,y){
      const a=Math.floor(x),b=Math.floor(y),u=x-a,v=y-b;
      return (grain(a,b)*(1-u)+grain(a+1,b)*u)*(1-v)+(grain(a,b+1)*(1-u)+grain(a+1,b+1)*u)*v;
    }
    return (ctx,w,h,start,target,f,eye,ca,sa,sp,cp,quality)=>{
      const size=Math.min(quality==='detail'?740:416,w);
      const rows=Math.floor(size*(h-start)/w);
      if(rows<2)return;
      if(!pixels||sheet.width!==size||sheet.height!==rows){
        sheet.width=size;sheet.height=rows;pixels=pen.createImageData(size,rows);
      }
      const data=pixels.data;
      for(let j=0,k=0;j<rows;j++){
        const dy=(target-start-(j+.5)*(h-start)/rows)/f;
        const d=eye[2]/Math.max(.0001,sp-dy*cp);
        const stride=w*d/(f*size),forward=d*(cp+dy*sp);
        let x=eye[0]+sa*forward-ca*stride*(size-1)/2;
        let y=eye[1]-ca*forward-sa*stride*(size-1)/2;
        const near=1/(1+stride*19),fade=1/(1+d*d*.00014),haze=1-fade;
        for(let i=0;i<size;i++,x+=ca*stride,y+=sa*stride,k+=4){
          const soil=patch(x*.42,y*.42),tufts=patch(3*x,3*y);
          const blades=grain(Math.floor(38*x),Math.floor(43*y));
          const tint=12*soil+15*tufts+82*blades*near+3*Math.sin(y*4+x*.32);
          data[k]=fade*(77+19*soil+tint)+haze*170;
          data[k+1]=fade*(99+tint)+haze*186;
          data[k+2]=fade*(59-16*soil+tint*.78)+haze*169;
          data[k+3]=255;
        }
      }
      pen.putImageData(pixels,0,0);ctx.drawImage(sheet,0,start,w,h-start);
    };
  }
  const btn=(id,label,cls='secondary',extra='')=>'<button type="button" class="'+cls+'" data-cap="'+id+'" '+extra+'>'+label+'</button>';
  function viewer(host,m,initial=0){
    const root=document.createElement('div');root.className='capViewer';
    root.innerHTML='<canvas tabindex="0" aria-label="Interactive house. Drag to orbit. Use arrow keys to move and plus or minus to zoom."></canvas>'+
      '<div class="capTools glass">'+btn('left','‹','','aria-label="Turn left"')+
      btn('walk','Walk','','aria-pressed="false"')+btn('right','›','','aria-label="Turn right"')+
      btn('out','−','','aria-label="Move away"')+btn('in','+','','aria-label="Move closer"')+btn('reset','Reset','')+'</div>';
    host.replaceChildren(root);
    const canvas=root.querySelector('canvas'),ctx=canvas.getContext('2d');
    const images=[],pointers=new Map();
    const start=initial*Math.PI/2+.42;
    let theta=start,tilt=.34,zoom=1,walk=false,raf=0,dead=false,lawn,panorama;
    const schedule=()=>{if(!raf&&!dead)raf=requestAnimationFrame(draw)};
    function refresh(){
      m.faces.forEach((face,i)=>{
        if(!face){images[i]=null;return}
        if(images[i]?.src===face.src)return;
        const el=new Image();el.onload=schedule;el.src=face.src;images[i]=el;
      });
      schedule();
    }
    function draw(){
      raf=0;if(!root.isConnected)return;
      const w=root.clientWidth,h=root.clientHeight;
      if(!w||!h)return;
      const mode=globalThis.RavenVisuals?.mode();
      const dpr=globalThis.RavenVisuals?.density(w,h)??Math.min(devicePixelRatio||1,2);
      if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
        canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.imageSmoothingQuality=mode==='light'?'low':'high';
      const {walls,tiles,top,wing}=shape(m),u=m.width/2,v=m.depth/2;
      const center=m.garage.side*m.garage.width/2;
      const ca=Math.cos(theta),sa=Math.sin(theta),radius=Math.hypot(u+Math.abs(center),v);
      const limit=Math.hypot(radius,top*.52),focus=top*.47;
      const dist=walk?radius+Math.max(1.2,radius*.7/zoom):Math.max(limit*1.12,limit*2.35/zoom);
      const phi=walk?Math.atan2(1.65-focus,dist)+tilt:tilt,cp=Math.cos(phi),sp=Math.sin(phi);
      const span=walk?dist:dist*cp;
      const eye=[center+sa*span,-ca*span,walk?1.65:focus+dist*sp];
      const forward=[-sa*cp,ca*cp,-sp],east=[ca,sa,0],up=cross(east,forward);
      // Leave space for orbit controls below the building, even on a phone.
      const studio=host.classList?.contains('capPreview');
      const targetY=h*.476-(walk?0:studio?24:9);
      const f=walk?Math.min(w*.8,h*1.24):Math.min(w*.97,(h-(studio?52:30))*1.28);
      function project(p){
        const off=sub(p,eye),k=f/Math.max(.03,dot(off,forward));
        return [w/2+k*dot(off,east),targetY-k*dot(off,up)];
      }
      // Recompute the public anchors on each orbit, following this user's draft.
      host.ravenProjection={
        project(p){const [x,y]=project(p);return {x,y,visible:dot(sub(p,eye),forward)>0}},
        landmarks(){return {house:[0,-v,1.3],solar:[0,0,top],roof:[0,0,top],cabinet:[-u*.7,-v,1.3],
          garage:[center*2,-v,1],grid:[0,-v-3,0],battery:[u*.7,-v,1],garden:[0,v+2,0],
          gate:[0,-v-4,0],stairs:[0,-v-1,0],pergola:[-u,v,1.8]}},
        areas(){return {solar:tiles[0].slice(0,4),pergola:[[-u,v,0],[0,v,0],[0,v+2.7,0],[-u,v+2.7,0]],
          lawn:[[-u,v+.5,0],[u,v+.5,0],[u,v+4,0],[-u,v+4,0]]}},
        xray(on){if(Boolean(host.cutaway)!==on){host.cutaway=on;schedule()}},
        orbit(radians){theta=radians;tilt=.34;zoom=1;schedule()},
        visit(side){theta=({gardenCamera:Math.PI,courtLens:1.55,pergola:-2.3,cabinet:-.5,solar:-.9})[side]??0;tilt=side==='solar'?.76:.32;zoom=1;schedule()}
      };
      function path(pts){
        ctx.beginPath();for(const p of pts)ctx.lineTo(...project(p));ctx.closePath();
      }
      function poly(pts,color){path(pts);ctx.fillStyle=color;ctx.fill()}
      function line(a,b,color,size){
        ctx.beginPath();ctx.moveTo(...project(a));ctx.lineTo(...project(b));ctx.strokeStyle=color;ctx.lineWidth=size;ctx.stroke();
      }
      function facing(pts){
        return dot(cross(sub(pts[1],pts[0]),sub(pts[2],pts[0])),sub(eye,pts[0]))>.001;
      }
      const horizon=bound(targetY-f*sp/cp,0,h);
      const sky=ctx.createLinearGradient(0,0,0,horizon+1);
      sky.addColorStop(0,'#41779e');sky.addColorStop(.7,'#adcbda');sky.addColorStop(1,'#eee8d7');
      ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
      if(horizon>0&&mode!=='light'){
        if(globalThis.RavenOptics){
          panorama??=RavenOptics.clouds();
          panorama(ctx,w,horizon,theta);
        }
        const x=w*(.5-.55*Math.cos(theta+.55)),y=horizon*.72;
        const haze=ctx.createRadialGradient(x,y,0,x,y,Math.max(w,h)*.63);
        haze.addColorStop(0,'#fff6dfbd');haze.addColorStop(.33,'#fcebd54c');haze.addColorStop(1,'#ffffff00');
        ctx.fillStyle=haze;ctx.fillRect(0,0,w,horizon);
      }
      const ground=ctx.createLinearGradient(0,horizon,0,h+1);
      ground.addColorStop(0,'#778b7a');ground.addColorStop(.52,'#486050');ground.addColorStop(1,'#213d36');
      ctx.fillStyle=ground;ctx.fillRect(0,horizon,w,h-horizon);
      if(mode&&mode!=='light'){
        lawn??=grassLayer();
        lawn(ctx,w,h,horizon,targetY,f,eye,ca,sa,sp,cp,mode);
      }
      // Clip ground polygons to the camera's near plane.
      const pavement=(p,color)=>{
        const output=[];
        for(let i=0;i<p.length;i++){
          const a=p[i],b=p[(i+1)%p.length],da=dot(sub(a,eye),forward)-.1,db=dot(sub(b,eye),forward)-.1;
          if(da>=0)output.push(a);
          if((da<0)!==(db<0))output.push(mix(a,b,da/(da-db)));
        }
        if(output.length>=3)poly(output,color);
      };
      const box=(x,y)=>[[-x,-y,0],[x,-y,0],[x,y,0],[-x,y,0]];
      pavement(box(u+Math.abs(center)+1.15,v+1.15).map(p=>plus(p,[center,0,0])),'#9d9a8f');
      pavement([[-.85,-v,0],[.85,-v,0],[.85,-v-7,0],[-.85,-v-7,0]],'#aba89b');
      // Short, ground-aligned joints retain perspective and near-plane clipping.
      for(let j=1;j<12;j++){
        const y=-v-j*.6;
        pavement([[-.85,y,0],[.85,y,0],[.85,y-.018,0],[-.85,y-.018,0]],'#504f484e');
      }
      for(const x of [-.29,.29])pavement([[x,-v,0],[x+.014,-v,0],[x+.014,-v-7,0],[x,-v-7,0]],'#504f4855');
      if(mode&&mode!=='light'){
        for(let j=0;j<12;j++)for(let i=0;i<3;i++){
          const x=-.85+i*(1.7/3),y=-v-j*.6;
          const color=Math.sin(i*53+j*11.37)>0?'#eadfc725':'#2e313216';
          pavement([[x+.02,y-.02,0],[x+.55,y-.02,0],[x+.55,y-.59,0],[x+.02,y-.59,0]],color);
          pavement([[x+.02,y-.02,0],[x+.55,y-.02,0],[x+.55,y-.034,0],[x+.02,y-.034,0]],'#fffbe13b');
        }
      }
      const shadow=([x,y,z])=>[x+z*.8,y+z*.45,0];
      if(wing){
        const [a,b]=wing.base;
        pavement([a,b,plus(b,[0,-7,0]),plus(a,[0,-7,0])],'#888b8a');
      }
      if(mode!=='light'&&globalThis.RavenOptics)RavenOptics.cast(walls,tiles,wing,pavement,mode==='detail');
      else{
        ctx.save();ctx.globalAlpha=.25;
        for(const face of walls)if(facingFromLight(face))pavement(face.map(shadow),'#061322');
        for(const roof of tiles)if(facingFromLight(roof))pavement(roof.map(shadow),'#061322');
        if(wing)for(const p of [...wing.walls,wing.top])if(facingFromLight(p))pavement(p.map(shadow),'#061322');
        ctx.restore();
      }
      function facingFromLight(face){
        return dot(cross(sub(face[1],face[0]),sub(face[2],face[0])),[-.8,-.45,1])>0;
      }
      for(let i=6;i>=1;i--)pavement(box(u+i*.06,v+i*.06),'#101d2421');
      function garage(){
        wing.walls.forEach((face,i)=>{
          if(!facing(face))return;
          poly(face,['#d2d3cd','#adb3b2','#a0a9ab','#dfe1dc'][i]);
          if(i!==0)return;
          const [a,b,c,d]=face;
          const bottomLeft=mix(a,b,.075),bottomRight=mix(a,b,.925);
          const left=mix(bottomLeft,mix(d,c,.075),.85),right=mix(bottomRight,mix(d,c,.925),.85);
          poly([bottomLeft,bottomRight,right,left],'#4c565f');
          for(let j=1;j<=9;j++)line(mix(bottomLeft,left,j/9),mix(bottomRight,right,j/9),'#152431',1.25);
        });
        if(facing(wing.top))poly(wing.top,'#4c5661');
        for(let i=0;i<4;i++)line(wing.top[i],wing.top[(i+1)%4],'#293640',2.4);
      }
      ctx.globalAlpha=host.cutaway?.32:1;
      const nearWing=wing&&eye[0]*m.garage.side>u;
      if(wing&&!nearWing)garage();
      // Blank faces indicate unseen sides, without invented openings.
      walls.forEach((wall,i)=>{
        if(!facing(wall))return;
        const [a,b]=wall,img=images[i],face=m.faces[i],height=wall.length===5?top:m.height;
        const A=plus(a,[0,0,height]),B=plus(b,[0,0,height]);
        poly(wall,['#d2d3cd','#adb3b2','#a0a9ab','#dfe1dc'][i]);
        if(face&&img?.complete&&img.naturalWidth){
          ctx.save();path(wall);ctx.clip();
          texture(ctx,img,face.crop,[A,B,b,a],project);
          ctx.restore();
          poly(wall,['#11233809','#152b4146','#152b4140','#fcdd9509'][i]);
        }else{
          for(let j=1;j<12;j++){
            const start=mix(a,b,j/12);line(start,plus(start,[0,0,m.height]),'#101e2918',1);
          }
        }
        if(mode!=='light'){
          const gradient=ctx.createLinearGradient(...project(mix(a,b,.5)),...project(mix(A,B,.5)));
          gradient.addColorStop(0,'#131f27a0');gradient.addColorStop(.12,'#29363113');
          gradient.addColorStop(.64,'#ffecbb05');gradient.addColorStop(.91,'#1522300b');gradient.addColorStop(1,'#1722305c');
          poly(wall,gradient);
        }
        line(a,b,'#222c35a1',1.25);
        for(let k=2;k<wall.length-1;k++)line(wall[k],wall[k+1],'#2d343b',2.8);
      });
      for(const roof of tiles){
        if(!facing(roof))continue;
        const [a,b,c,d]=roof;
        poly(roof,facingFromLight(roof)?'#4c5661':'#303a47');
        if(m.roof!==3){
          if(mode!=='light'&&pointers.size===0)globalThis.RavenOptics?.slate(roof,mix,poly,facingFromLight(roof));
          const rows=Math.ceil(Math.hypot(...sub(d,a))/.35);
          for(let j=1;j<rows;j++){
            const l=mix(a,d,j/rows),r=mix(b,c,j/rows);
            line(l,r,'#212a3659',1.25);line(plus(l,[0,0,.026]),plus(r,[0,0,.026]),'#d5e4ed30',.65);
          }
          for(let j=1;j<24;j++)line(mix(a,b,j/24),mix(d,c,j/24),'#cadbe41c',.55);
        }
        for(let j=0;j<4;j++)line(roof[j],roof[(j+1)%4],j===2?'#86919b':'#303641',j===0?2.8:1.55);
      }
      if(nearWing)garage();
      ctx.globalAlpha=1;
    }
    function turn(id){
      if(id==='reset'||id==='walk'){
        walk=id==='walk'&&!walk;theta=id==='reset'?start:theta;zoom=1;tilt=walk?0:.34;
        root.querySelector('[data-cap=walk]').setAttribute('aria-pressed',String(walk));
      }else if(id==='left'||id==='right')theta+=(id==='left'?-1:1)*.32;
      else if(id==='up'||id==='down')tilt=bound(tilt+(id==='up'?.09:-.09),walk?-.04:0,walk?.055:1.45);
      else zoom=bound(zoom*(id==='in'?1.2:1/1.2),.55,walk?4:2.05);
      schedule();
    }
    root.querySelector('.capTools').onclick=e=>{
      const b=e.target.closest('button');
      if(b)turn(b.dataset.cap);
    };
    canvas.onkeydown=e=>{
      const cmd=({ArrowLeft:'left',ArrowRight:'right',ArrowUp:walk?'in':'up',ArrowDown:walk?'out':'down',
        '+':'in','=':'in','-':'out',Home:'reset'})[e.key];
      if(cmd){e.preventDefault();turn(cmd)}
    };
    canvas.onpointerdown=e=>{
      if(e.button!==0)return;
      canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);
    };
    canvas.onpointermove=e=>{
      const a=pointers.get(e.pointerId);if(!a)return;
      const b=[e.clientX,e.clientY];
      if(pointers.size===1){
        theta-=(b[0]-a[0])*.009;
        tilt=bound(tilt+(b[1]-a[1])*.006,walk?-.04:0,walk?.055:1.45);
      }else{
        const p=[...pointers.values()].find(x=>x!==a);
        zoom=bound(zoom*Math.hypot(...sub(b,p))/Math.max(1,Math.hypot(...sub(a,p))),.55,walk?4:2.05);
      }
      pointers.set(e.pointerId,b);schedule();
    };
    canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{pointers.delete(e.pointerId);schedule()};
    canvas.addEventListener('wheel',e=>{e.preventDefault();turn(e.deltaY<0?'in':'out')},{passive:false});
    const ro=new ResizeObserver(()=>{if(!root.isConnected){dead=true;ro.disconnect();globalThis.removeEventListener?.('raven-graphics',schedule)}else schedule()});
    globalThis.addEventListener?.('raven-graphics',schedule);
    ro.observe(root);refresh();return refresh;
  }

  function open(){
    const scope=key(),saved=read(),m=saved||blank(),groups=[[],[],[],[]],originals=new WeakMap();
    let autoFit=!saved;
    let side=0,all=false,job,changed=!!saved,latest=[],browse=false;
    showModal('capture','Design your house','<div class="capStudio"></div>');
    const shell=modal.querySelector('.capStudio'),find=s=>shell.querySelector(s);
    // The existing dialog can close via Escape, backdrop or navigation.
    const watch=new MutationObserver(()=>{
      if(!shell.isConnected||!modal.open){job?.abort();watch.disconnect()}
    });
    watch.observe(modal,{childList:true,attributes:true,attributeFilter:['open']});
    const note=(msg='')=>{find('.capStatus').textContent=msg};
    const set=(id,fn)=>{const b=find('[data-cap="'+id+'"]');if(b)b.onclick=fn};
    const controls=(labels,value)=>labels.map((v,i)=>'<option value="'+i+'"'+(i===value?' selected':'')+'>'+v+'</option>').join('');
    const accept='image/jpeg,image/png,image/webp';
    const files='<input type="file" accept="'+accept+'" hidden class="capSingle" aria-label="Choose a photo for this wall">'+
      '<input type="file" accept="'+accept+'" multiple hidden class="capBatch" aria-label="Select up to four photos">'+
      '<input type="file" accept="'+accept+'" capture="environment" hidden class="capCamera" aria-label="Take an exterior photo">'+
      '<input type="file" accept="video/*,.mov,.mp4,.webm,.m4v" hidden class="capFile" aria-label="Select a video of the house">'+
      '<input type="file" accept="video/*" capture="environment" hidden class="capRecord" aria-label="Record the house">';
    function wireFiles(check=()=>true){
      for(const [id,cls] of [['single','.capSingle'],['batch','.capBatch'],['camera','.capCamera']]){
        const input=find(cls);
        set(id,()=>{if(check())input.click()});
        input.onchange=()=>addPhotos([...input.files],id==='batch');
      }
      for(const [id,cls] of [['choose','.capFile'],['record','.capRecord']]){
        const input=find(cls);
        set(id,()=>{if(check())input.click()});
        input.onchange=()=>{if(input.files[0])start(input.files[0])};
      }
    }
    const status='<div class="capStatus" role="status"></div>';
    function checkScope(){
      if(scope!==key()||!shell.isConnected||!modal.open)throw Error('The active home changed. Reopen this designer to continue.');
    }
    function applyPhotos(shots,order){
      checkScope();
      side=installPhotos(m,groups,shots,order,autoFit);
      changed=true;browse=false;editor();
    }
    function assignPhotos(shots){
      const order=shots.map((_,i)=>i);
      shell.innerHTML='<div class="capAssign"><h3>Match each photo to a wall</h3>'+
        '<p>Left and right are based on facing the front door. Pick another label to swap two photos.</p>'+
        '<div class="capGrid">'+shots.map((_,i)=>'<label><img alt="Photo '+(i+1)+'"><span>Photo '+(i+1)+'</span><select aria-label="Wall for photo '+(i+1)+'">'+controls(sides,i)+'</select></label>').join('')+'</div>'+
        status+'<div class="capActions">'+btn('apply','Build 3D draft','primary')+btn('back','Cancel','link')+'</div></div>';
      const selects=[...shell.querySelectorAll('.capGrid select')];
      const render=()=>{
        const draft=m.faces.slice(),replaced=[];
        order.forEach((s,i)=>{
          selects[i].value=String(s);
          if(draft[s])replaced.push(sides[s]);
          draft[s]=shots[i];
        });
        const {duplicates,missing}=coverage(draft);
        note([duplicates.length?'Same photo on '+duplicates.join(', ')+'.':'',
          missing.length?'Add later — '+missing.join(', ')+'.':'',
          replaced.length?'This changes '+replaced.join(', ')+' in the draft.':''].filter(Boolean).join(' '));
      };
      shell.querySelectorAll('.capGrid img').forEach((img,i)=>{img.src=shots[i].src});
      selects.forEach((input,i)=>input.onchange=()=>{reassign(order,i,Number(input.value));render()});
      set('apply',()=>{try{applyPhotos(shots,order)}catch(e){note(e.message)}});
      set('back',()=>changed?editor():intro());
      render();modal.scrollTop=0;
    }
    async function addPhotos(files,batch){
      const back=msg=>changed?editor(msg):intro(msg);
      if(!files.length)return;
      if(files.length>(batch?4:1))return back(batch?'Choose up to four photos at once.':'Choose one photo for this side.');
      const abort=new AbortController();job=abort;
      shell.innerHTML='<div class="capProgress"><h3>Reading your photos</h3><progress aria-label="Checking photos"></progress>'+status+btn('cancel','Cancel')+'</div>';
      const p=find('progress');p.max=files.length;p.value=0;
      set('cancel',()=>{abort.abort();back('Photo import cancelled.')});
      const shots=[];
      try{
        for(let i=0;i<files.length;i++){
          checkScope();note('Checking photo '+(i+1)+' of '+files.length+' on this device…');
          const shot=await decodePhoto(files[i],abort.signal);
          if(abort.signal.aborted)return;
          shots.push(shot);p.value=i+1;
        }
        checkScope();
        if(batch)assignPhotos(shots);
        else applyPhotos(shots,[side]);
      }catch(e){
        if(!abort.signal.aborted)back('Photo '+Math.min(shots.length+1,files.length)+'. '+(e.message||'Try another photo.'));
      }
    }
    function intro(msg=''){
      shell.innerHTML='<div class="capIntro">'+
        '<svg width="100%" viewBox="0 0 392 122" aria-hidden="true"><defs><linearGradient id="capSky" x2="0" y2="1"><stop stop-color="#21455c"/><stop offset="1" stop-color="#10212e"/></linearGradient></defs>'+
        '<rect width="392" height="122" fill="url(#capSky)"/><g stroke="#3b6373" stroke-width=".8"><path d="M0 94H392M0 110H392M178 78L121 122M245 78L305 122"/></g>'+
        '<path d="M130 94V56L163 26L196 56V94Z" fill="#b9dbe5"/><path d="M196 56L270 45V82L196 94Z" fill="#769ba9"/>'+
        '<path d="M162 26L235 18L270 45L196 56Z" fill="#416578" stroke="#abd3e4"/><path d="M155 94V69H171V94M137 64H149V76H137M177 64H189V76H177M210 63L228 60V74L210 77M242 58L258 56V69L242 72" fill="#173346"/>'+
        '<path d="M56 38V21H74M56 85V102H74M336 38V21H318M336 85V102H318" fill="none" stroke="#55edff" stroke-width="2"/>'+
        '<circle cx="72" cy="37" r="4" fill="#ffb982"/></svg>'+
        '<h3>Start with a front photo</h3>'+
        '<p>Face the front door straight on. Include both corners, the roof and the base in daylight. Add other sides now or later.</p>'+
        '<div class="capActions">'+btn('single','Choose front photo','primary')+btn('camera','Take photo','secondary capMobile')+
        btn('batch','Add up to 4 photos','secondary')+'</div>'+
        '<small>JPEG, PNG or WebP up to 20 MB each. For a set, choose front, right, back and left. You can change the order before building.</small>'+
        '<details class="capVideo" '+(all?'open':'')+'><summary>Use a video instead</summary>'+
        '<label>What did you film?<select class="capMode"><option value="one">One side at a time</option><option value="all"'+(all?' selected':'')+'>One continuous loop</option></select></label>'+
        '<p class="capGuide"></p><div class="capActions">'+btn('choose','Choose video','primary')+btn('record','Record video','secondary capMobile')+
        '</div><small>Film slowly without zooming. Up to 4 minutes and 400 MB.</small></details>'+
        '<div class="capActions">'+btn('manual',changed?'Back to editor':'Start with dimensions','link')+'</div>'+files+
        '<small>Processing stays on your device. Avoid faces, plates and private interiors. RAVEN estimates a simple 3D shape. Verify dimensions before saving.</small>'+status+'</div>';
      function guide(){
        find('.capGuide').textContent=all?'Start at the front. Film the front, right, back and left in order, spending equal time on each side. Check all four before saving.':
          'Start with the '+sides[side].toLowerCase()+' wall. You can add the other sides in the editor.';
      }
      find('.capMode').onchange=e=>{all=e.target.value==='all';guide()};
      if(all)side=0;
      guide();wireFiles();note(msg);set('manual',()=>{changed=true;editor()});modal.scrollTop=0;
    }
    async function start(file){
      const abort=new AbortController();job=abort;
      const back=msg=>changed?editor(msg):intro(msg);
      shell.innerHTML='<div class="capProgress"><h3>Finding clear views</h3><progress aria-label="Analyzing local frames"></progress>'+status+btn('cancel','Cancel')+'</div>';
      note('Opening video on this device…');
      set('cancel',()=>{abort.abort();back('Video processing cancelled.')});
      try{
        const results=await decode(file,all,abort.signal,(i,n)=>{
          if(abort.signal.aborted)return;
          const p=find('progress');p.max=n;p.value=i;
          note('Checking frame '+i+' of '+n+' for sharp edges and a visible roofline.');
        });
        if(abort.signal.aborted)return;
        if(scope!==key())throw Error('The active home changed. Close this window and start again.');
        const missing=[];
        latest=results.flat().sort((a,b)=>a.time-b.time);
        browse=false;
        results.forEach((g,index)=>{
          const s=all?index:side;
          if(!g.length){missing.push(sides[s]);return}
          groups[s]=g;
          if(autoFit&&!m.faces[s])fit(m,g[0].info,s);
          m.faces[s]={src:g[0].src,crop:faceCrop(m,g[0].info,s)};
        });
        if(all)side=results.findIndex(g=>g.length);
        m.garage.depth=Math.min(m.garage.depth,m.depth);
        all=false;changed=true;
        editor(missing.length?'No clear new frame for '+missing.join(', ')+'. Check those sides separately.':'');
      }catch(err){
        if(!abort.signal.aborted)back(err.message||'Unable to open the video. Try a different file.');
      }
    }
    function commit(remove=false){
      if(scope!==key())return note('The active home changed. Reopen this designer to continue.');
      try{
        if(remove)localStorage.removeItem(scope);
        else{
          if(!valid(m))return note('Review the dimensions and crops before saving.');
          const data=JSON.stringify(m);
          if(data.length>3200000)return note('Images are too large. Try a lower resolution photo or clip.');
          localStorage.setItem(scope,data);
        }
      }catch{return note('Browser storage is full or unavailable. Your previous model is unchanged.')}
      cached=null;
      closeModal();
      window.dispatchEvent(new CustomEvent('raven-capture',{detail:{saved:!remove}}));
      toast(remove?'Local design removed':'3D design saved in this browser');
    }
    function editor(msg=''){
      all=false;
      const params=Object.keys(limits).map((id,i)=>'<label>'+['Width','Depth','Wall height','Roof rise'][i]+
        '<input type="number" id="cap-'+id+'" required min="'+limits[id][0]+'" max="'+limits[id][1]+'" step="0.1" value="'+m[id]+'"></label>').join('');
      shell.innerHTML='<div class="capEditor"><div class="capPreview"></div><small>Drag to orbit. Scroll or pinch to zoom. Walk follows the exterior at eye level.</small>'+
        '<div class="capSides">'+sides.map((label,i)=>btn('side'+i,'<span></span>'+label,'','aria-pressed="'+(i===side)+'"')).join('')+'</div>'+
        '<small class="capCoverage" role="status"></small>'+
        '<div class="capActions">'+btn('single',(m.faces[side]?'Replace ':'Add ')+sides[side].toLowerCase()+' photo','primary')+
        btn('camera','Take photo','secondary capMobile')+btn('batch','Add up to 4 photos','link')+'</div>'+
        '<div class="capPhoto"></div>'+
        '<div class="capActions">'+btn('choose','Add '+sides[side].toLowerCase()+' video','link')+
        btn('record','Record video','link capMobile')+btn('loop','Add a loop','link')+
        (latest.length?btn('browse',browse?'Selected side only':'All video frames','link'):'')+
        (m.faces[side]?btn('drop','Clear side','link'):'')+'</div>'+files+
        '<div class="capDims"><label>Roof<select class="capRoof">'+controls(roofs,m.roof)+'</select></label>'+params+'</div>'+
        '<details class="capWing"><summary>Calibrate with one measurement</summary>'+
        '<label>'+sides[side]+' wall length in meters<input type="number" step=".1" class="rvScale" min="3" max="42" placeholder="Measured length"></label>'+
        '<small>Scales the main building proportionally. Measure from corner to corner, excluding any garage. Garage dimensions stay fixed.</small>'+
        '<div class="capActions">'+btn('scale','Apply scale','secondary')+'</div><small role="status" class="rvScaleNote"></small></details>'+
        '<details class="capWing" '+(m.garage.side?'open':'')+'><summary>Attached garage</summary>'+
        '<div class="capDims"><label>Position, facing the house<select class="capGarageSide">'+
        controls(['No garage','Left','Right'],[0,-1,1].indexOf(m.garage.side))+'</select></label>'+
        '<label>Width<input class="capGarageWidth" type="number" step=".1" min="2.4" max="10" required value="'+m.garage.width+'"></label>'+
        '<label>Depth<input class="capGarageDepth" type="number" step=".1" min="2.5" required value="'+m.garage.depth+'"></label></div></details>'+
        '<small>Approximate dimensions in meters. Verify the scale and roof. The model and selected full images, including areas outside each crop, are saved in this browser without the original GPS tags.</small>'+
        status+'<div class="capActions capCommit">'+btn('save',saved?'Replace saved design':'Save local design','primary')+
        (saved?btn('remove','Remove design','link'):'')+btn('dismiss','Cancel','link')+'</div></div>';
      const refresh=viewer(find('.capPreview'),m,side);
      wireFiles(checked);note(msg);set('dismiss',closeModal);
      const roof=find('.capRoof');
      const gx=find('.capGarageWidth'),gy=find('.capGarageDepth');
      function updateGarage(){
        gx.disabled=gy.disabled=!m.garage.side;
        gy.max=Math.min(24,m.depth);
        if(m.garage.depth>Number(gy.max))gy.value=m.garage.depth=Number(gy.max);
        refresh();
      }
      find('.capGarageSide').onchange=e=>{m.garage.side=[0,-1,1][Number(e.target.value)];updateGarage()};
      gx.oninput=()=>{if(gx.validity.valid){m.garage.width=gx.valueAsNumber;refresh()}};
      gy.oninput=()=>{if(gy.validity.valid){m.garage.depth=gy.valueAsNumber;refresh()}};
      updateGarage();
      function paint(){
        roof.value=m.roof;
        for(const id of Object.keys(limits))find('#cap-'+id).value=m[id];
        find('#cap-rise').disabled=m.roof===3;refresh();
      }
      roof.onchange=()=>{autoFit=false;m.roof=Number(roof.value);find('#cap-rise').disabled=m.roof===3;refresh()};
      for(const [id,[lo,hi]] of Object.entries(limits)){
        const input=find('#cap-'+id);
        input.oninput=()=>{
          if(input.validity.valid&&input.valueAsNumber>=lo&&input.valueAsNumber<=hi){autoFit=false;m[id]=input.valueAsNumber;updateGarage()}
        };
      }
      function checked(){
        return Object.keys(limits).every(id=>find('#cap-'+id).reportValidity())&&gx.reportValidity()&&gy.reportValidity();
      }
      set('scale',()=>{
        if(!checked())return;
        const input=find('.rvScale'),label=find('.rvScaleNote');
        if(!input.reportValidity())return;
        try{
          rescale(m,side,input.valueAsNumber);autoFit=false;paint();updateGarage();
          label.textContent='Scaled the main building. Check the dimensions before saving.';
        }catch(e){label.textContent=e.message}
      });
      set('loop',()=>{if(checked()){all=true;intro()}});
      sides.forEach((_,i)=>set('side'+i,()=>{if(checked()){side=i;browse=false;editor()}}));
      set('drop',()=>{m.faces[side]=null;groups[side]=[];browse=false;editor()});
      set('browse',()=>{if(checked()){browse=!browse;editor()}});
      function confirm(remove){
        if(!remove&&!checked())return;
        if(!saved)return commit();
        find('.capCommit').innerHTML=btn('confirm',remove?'Yes, remove saved design':'Yes, replace saved design','primary')+btn('keep','Keep editing','link');
        set('confirm',()=>{if(remove||checked())commit(remove)});
        set('keep',()=>editor());
      }
      set('save',()=>confirm(false));set('remove',()=>confirm(true));paint();
      function photo(){
        const area=find('.capPhoto'),face=m.faces[side],list=browse?latest:groups[side];
        const {duplicates,missing}=coverage(m.faces);
        find('.capCoverage').textContent=[duplicates.length?'Same photo on '+duplicates.join(', ')+'. Check the labels.':'',
          missing.length?'Plain walls — '+missing.join(', ')+'. Add each photo when ready.':'All four walls have photos.'].filter(Boolean).join(' ');
        find('.capCoverage').classList.toggle('capWarn',!!duplicates.length);
        shell.querySelectorAll('.capSides button span').forEach((el,i)=>{
          const current=m.faces[i];
          if(!current){el.textContent='+';return}
          const img=new Image();img.alt='';img.src=current.src;el.replaceChildren(img);
        });
        function thumbnails(frames){
          list.filter(c=>!c.photo).forEach(c=>{
            const b=document.createElement('button'),img=new Image();
            b.type='button';b.title='Frame at '+c.time.toFixed(1)+' s';b.setAttribute('aria-pressed',String(c.src===face?.src));
            img.alt=b.title;img.src=c.thumb;b.append(img);frames.append(b);
            b.onclick=()=>{
              m.faces[side]={src:c.src,crop:faceCrop(m,c.info,side)};
              if(!groups[side].includes(c))groups[side].unshift(c);
              if(!face)return editor();
              const scroll=frames.scrollLeft;
              photo();find('.capFrames').scrollLeft=scroll;refresh();
            };
          });
        }
        if(!face){
          area.innerHTML='<small>'+(browse?'Select a frame for the ':'No texture on the ')+sides[side].toLowerCase()+' wall.</small><div class="capFrames"></div>';
          thumbnails(find('.capFrames'));return;
        }
        const best=list.find(c=>c.src===face.src)||groups[side].find(c=>c.src===face.src);
        const info=best?.info;
        area.innerHTML='<details '+(list.length?'open':'')+'><summary>Review '+sides[side].toLowerCase()+' photo and crop</summary>'+
          (info?'<small>'+(!info.usable?'Low detail. Try a brighter photo.':info.detected?(info.pitched?'Possible gable detected.':'Level roofline detected. Check the roof orientation.'):'Roofline uncertain. Set the crop and shape manually.')+'</small>':'')+
          '<div class="capFrames"></div><div class="capCrop"><div class="capImage"><img alt="Chosen wall and crop boundary"><span></span></div>'+
          '<div class="capRanges">'+['Left edge','Top edge','Right edge','Bottom edge'].map((name,i)=>'<label>'+name+'<input type="range" min="0" max="1000" step="1" value="'+Math.round(face.crop[i]*1000)+'"></label>').join('')+'</div></div>'+
          '<div class="capActions">'+btn('uncrop','Full frame','link')+(info?btn('auto','Auto crop','link'):'')+(info?.detected?btn('refit','Estimate dimensions','link'):'')+'</div>'+
          '<div class="rvAdjust"></div>'+(originals.has(face)?btn('undoFix','Undo straightening','link'):'')+
          '<label class="capSwap">Move or swap with<select aria-label="Move or swap this photo"><option value="">Choose a wall</option>'+
          sides.map((name,i)=>i===side?'':'<option value="'+i+'">'+name+(m.faces[i]?' · swap':'')+'</option>').join('')+'</select></label></details>';
        find('.capSwap select').onchange=e=>{
          if(!e.target.value||!checked())return;
          const next=Number(e.target.value);
          for(const values of [m.faces,groups])[values[side],values[next]]=[values[next],values[side]];
          side=next;browse=false;editor('Photo moved. Check your roof direction and dimensions.');
        };
        const frames=find('.capFrames');
        thumbnails(frames);
        const pic=find('.capImage img'),mark=find('.capImage span'),inputs=[...area.querySelectorAll('.capRanges input')];
        pic.src=face.src;
        function outline(){
          const [l,t,r,b]=face.crop;
          mark.style.inset=[t,1-r,1-b,l].map(x=>(100*x)+'%').join(' ');
          inputs.forEach((input,i)=>input.value=Math.round(face.crop[i]*1000));
          refresh();
        }
        inputs.forEach((input,i)=>input.oninput=()=>{
          const c=face.crop,x=input.valueAsNumber/1000;
          c[i]=i<2?bound(x,0,c[i+2]-.1):bound(x,c[i-2]+.1,1);
          outline();
        });
        set('uncrop',()=>{face.crop=[0,0,1,1];outline()});
        globalThis.RavenVisuals?.align(find('.rvAdjust'),face,
          ()=>(side%2?m.depth:m.width)/(m.height+(m.roof===side%2?m.rise:0)),m.roof===side%2,src=>{
            if(!checked())return;
            if(!imageSafe(src))throw Error('The result could not be saved. Try another photo.');
            const result={src,crop:[0,0,1,1]};
            originals.set(result,originals.get(face)||face);m.faces[side]=result;
            photo();refresh();note('Photo straightened in this draft. Saving replaces the original photo for this side.');
          });
        set('undoFix',()=>{m.faces[side]=originals.get(face);photo();refresh();note('Straightening undone.')});
        set('auto',()=>{face.crop=faceCrop(m,info,side);outline()});
        set('refit',()=>{
          autoFit=false;
          const base=side%2?m.depth:m.width;
          if(info.pitched){m.roof=side%2;m.rise=rnd(bound(base*info.pitch,.4,8))}
          m.height=rnd(bound(estimateHeight(m,info,side),2.4,14));paint();
          note('Re-estimated wall height from the original frame and current width. Verify before saving.');
        });
        outline();
      }
      photo();
      modal.scrollTop=0;
    }
    if(saved)editor();else intro();
  }
  function mount(el){
    const m=read();if(!m||!el)return false;
    viewer(el,m,Math.max(0,m.faces.findIndex(Boolean)));return true;
  }
  const api={open,has:()=>!!read(),mount,key,valid,
    toolkit:Object.freeze({blank,fit,rescale,analyse,groupFrames,installPhotos,decodePhoto,decode,viewer,coverage,shape,read})};
  if(typeof module!=='undefined'&&module.exports)module.exports={analyse,blank,fit,rescale,pickTimes,groupFrames,shape,valid,decode,photoHeader,decodePhoto,reassign,coverage,installPhotos,api};
  return Object.freeze(api);
})();

