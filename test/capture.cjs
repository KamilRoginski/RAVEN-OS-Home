'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {analyse,blank,fit,pickTimes,groupFrames,shape,valid,decode,photoHeader,
  decodePhoto,reassign,coverage,installPhotos,api}=require('../home/capture.js');

function sample(kind){
  const width=192,height=120,data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let rgb=[174,218,250];
    const edge=kind==='flat'?34:20+Math.abs(x-96)*.48;
    if(kind!=='blank'){
      if(y>=102)rgb=[55,103,54];
      else if(x>=23&&x<=169&&y>edge)rgb=[180,92,58];
    }
    data.set([...rgb,255],4*(x+y*width));
  }
  return {data,width,height};
}
// A monochrome baseline JPEG with a single DC and AC code.
function jpeg(size=160){
  const table=[1,...Array(16).fill(0)];
  const bytes=[255,216,255,219,0,67,0,...Array(64).fill(1),
    255,192,0,11,8,size>>8,size&255,size>>8,size&255,1,1,17,0,
    255,196,0,38,0,...table,16,...table,
    255,218,0,8,1,1,0,0,63,0,...Array(100).fill(0),255,217];
  return 'data:image/jpeg;base64,'+Buffer.from(bytes).toString('base64');
}
test('Photo headers admit bounded JPEG, PNG and WebP while rejecting oversize, animated and disguised inputs',()=>{
  assert.equal(photoHeader(Uint8Array.from(Buffer.from(jpeg().slice(23),'base64')).buffer),'image/jpeg');
  const png=new DataView(new ArrayBuffer(48));
  png.setUint32(0,0x89504e47);png.setUint32(4,0x0d0a1a0a);
  png.setUint32(8,13);png.setUint32(12,0x49484452);png.setUint32(16,1920);png.setUint32(20,1080);
  assert.equal(photoHeader(png.buffer),'image/png');
  png.setUint32(37,0x6163544c);
  assert.throws(()=>photoHeader(png.buffer),/animation/);
  png.setUint32(37,0);png.setUint32(16,12000);png.setUint32(20,12000);
  assert.throws(()=>photoHeader(png.buffer),/megapixels/);
  const webp=new DataView(new ArrayBuffer(48));
  webp.setUint32(0,0x52494646);webp.setUint32(8,0x57454250);
  webp.setUint32(12,0x56503858);webp.setUint16(24,640-1,true);webp.setUint16(27,400-1,true);
  assert.equal(photoHeader(webp.buffer),'image/webp');
  webp.setUint8(20,2);assert.throws(()=>photoHeader(webp.buffer),/animation/);
  assert.throws(()=>photoHeader(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>').buffer),/JPEG/);
  assert.throws(()=>photoHeader(new ArrayBuffer(5)),/JPEG/);
});
test('Photo import re-encodes pixels, strips EXIF and cleans up on success, bad input and cancellation',async t=>{
  const base=Buffer.from(jpeg().slice(23),'base64'),metadata=Buffer.from('Exif\0\0GPS PLACEHOLDER');
  const tagged=Buffer.concat([base.subarray(0,2),Buffer.from([255,225,0,metadata.length+2]),metadata,base.subarray(2)]);
  const file=new Blob([tagged],{type:'image/jpeg'});
  const stale=blank();stale.faces[0]={src:'data:image/jpeg;base64,'+tagged.toString('base64'),crop:[0,0,1,1]};
  assert.equal(api.valid(stale),false);
  const {createObjectURL,revokeObjectURL}=URL;
  const create=[],release=[],rendered=[];
  URL.createObjectURL=blob=>{create.push(blob.type);return 'blob:test-'+create.length};
  URL.revokeObjectURL=url=>release.push(url);
  t.after(()=>{URL.createObjectURL=createObjectURL;URL.revokeObjectURL=revokeObjectURL;delete global.Image;delete global.document});
  let mode='ok',ctrl=new AbortController();
  global.Image=class{
    naturalWidth=3000;naturalHeight=4000;
    set src(value){
      assert.match(value,/^blob:test-/);
      if(mode==='abort')ctrl.abort();
      else if(mode==='bad')this.onerror();
      else this.onload();
    }
    removeAttribute(){}
  };
  global.document={createElement(tag){
    assert.equal(tag,'canvas');
    return {getContext:()=>({fillRect(){},drawImage(img,x,y,w,h){rendered.push([w,h])},getImageData(){return sample('gable')}}),
      toDataURL(type){assert.equal(type,'image/jpeg');return jpeg()}};
  }};
  const image=await decodePhoto(file,ctrl.signal);
  assert.ok(image.info.pitched);
  assert.deepEqual(rendered,[[720,960],[144,192]]);
  assert.equal(image.src,jpeg());
  assert.doesNotMatch(Buffer.from(image.src.slice(23),'base64').toString('latin1'),/GPS|Exif/);
  await assert.rejects(decodePhoto({size:21*1024*1024},ctrl.signal),/20 MB/);
  await assert.rejects(decodePhoto(new Blob(['<svg></svg>'],{type:'image/jpeg'}),ctrl.signal),/JPEG/);
  await assert.rejects(decodePhoto(new Blob(['x'],{type:'image/heic'}),ctrl.signal),/HEIC/);
  mode='bad';await assert.rejects(decodePhoto(file,ctrl.signal),/read/);
  mode='abort';await assert.rejects(decodePhoto(file,ctrl.signal),/read/);
  assert.deepEqual(create,['image/jpeg','image/jpeg','image/jpeg']);
  assert.deepEqual(release,['blob:test-1','blob:test-2','blob:test-3']);
});
test('Wall assignment swaps occupied labels, preserves other walls and flags repeated or missing images',()=>{
  const m=blank(),groups=[[],[],[],[]],info=analyse(sample('gable'));
  const order=[0,1,2],shots=[160,240,320].map(size=>({photo:true,src:jpeg(size),info}));
  reassign(order,0,2);assert.deepEqual(order,[2,1,0]);
  reassign(order,1,3);assert.deepEqual(order,[2,3,0]);
  const selected=installPhotos(m,groups,shots,order,true);
  assert.equal(selected,0);
  assert.equal(m.faces[0].src,shots[2].src);
  assert.equal(m.faces[2].src,shots[0].src);
  assert.equal(valid(m),true);
  assert.deepEqual(coverage(m.faces),{missing:['Right'],duplicates:[]});
  const other=m.faces[0];
  installPhotos(m,groups,[shots[0]],[1],false);
  assert.equal(m.faces[0],other);
  assert.deepEqual(coverage(m.faces),{missing:[],duplicates:['Right and Back']});
  assert.throws(()=>installPhotos(m,groups,shots,[0,0,3],true),/different wall/);
  assert.throws(()=>installPhotos(m,groups,shots,[0,2,4],true),/different wall/);
  assert.throws(()=>installPhotos(m,groups,shots.concat(shots),[0,1,2,3,4,5],true),/different wall/);
});
test('Estimates gable, footprint ratio and wall boundaries from a synthetic facade',()=>{
  const front=analyse(sample('gable')),flat=analyse(sample('flat')),blankFrame=analyse(sample('blank'));
  assert.ok(front.detected&&front.usable&&front.pitched);
  assert.ok(front.crop[0]>.1&&front.crop[0]<.16);
  assert.ok(front.crop[1]>.11&&front.crop[1]<.2);
  assert.ok(front.crop[3]>.8&&front.crop[3]<.9);
  assert.ok(front.score>blankFrame.score);
  assert.ok(flat.detected&&flat.usable&&!flat.pitched);
  assert.ok(!blankFrame.usable&&!blankFrame.detected);
  const a=blank(),b=blank(),c=blank();
  fit(a,front,0);fit(b,flat,0);fit(c,front,1);
  assert.equal(a.roof,0);assert.equal(b.roof,3);assert.equal(c.roof,1);
  assert.ok(a.rise>1.5&&a.rise<3);
  assert.notEqual(a.height,b.height);
  assert.ok(valid(a)&&valid(b)&&valid(c));
});
test('Outer corners outvote high-contrast mullions, and the lawn and street do not set wall height',()=>{
  // The wall and sky have similar brightness. Window edges are much
  // stronger than the exterior corners and a road crosses the full view.
  for(const [w,h,unit] of [[192,128,11.6],[128,192,10],[192,144,14]]){
    const ground=Math.round(h*.83),eave=ground-Math.round(5*unit),apex=eave-2.9*unit;
    function view(side){
      const width=(side?8:10)*unit,left=(w-width)/2,data=new Uint8ClampedArray(w*h*4);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const frac=(x-left)/width,ridge=apex+(side?0:Math.abs(2*frac-1)*(eave-apex));
        let c=y>h*.92?[74,77,76]:y>=ground-3?[95,145,67]:[143,206,244];
        if(frac>=0&&frac<=1&&y>=ridge&&y<ground){
          c=y<eave?[159,82,60]:[232,195,153];
          for(const center of [.22,.78]){
            const dx=Math.abs(frac-center);
            if(dx<.10&&y>=eave+unit&&y<ground-1.6*unit)
              c=dx>.075||dx<.01||Math.abs(y-eave-unit*2)<1?[255,255,255]:[16,34,44];
          }
          if(Math.abs(frac-.5)<.08&&y>=eave+1.6*unit)c=[37,86,66];
        }
        data.set([...c,255],4*(x+y*w));
      }
      return analyse({data,width:w,height:h});
    }
    const m=blank(),shots=[false,true,false,true].map((side,i)=>({src:'fixture'+i,info:view(side)}));
    installPhotos(m,[[],[],[],[]],shots,[0,1,2,3],true);
    assert.equal(m.roof,0);
    assert.ok(Math.abs(m.height-5)<.23&&Math.abs(m.depth-8)<.3&&Math.abs(m.rise-2.9)<.25);
    m.faces.forEach((face,i)=>{
      const half=(i%2?4:5)*unit,[l,t,r,b]=face.crop;
      assert.ok(Math.abs(l*w-w/2+half)<2&&Math.abs(r*w-w/2-half)<2);
      assert.ok(Math.abs(t*h-(i%2?eave:apex))<3&&Math.abs(b*h-ground)<2);
    });
  }
});
test('Loop groups retain the filmed order and timestamps avoid endpoints',()=>{
  const t=pickTimes(35,true);
  assert.equal(t.length,32);
  for(let i=0;i<32;i++){
    assert.ok(t[i].time>0&&t[i].time<35);
    assert.equal(t[i].group,Math.floor(i/8));
    if(i>0)assert.ok(t[i].time>t[i-1].time);
  }
  assert.equal(pickTimes(2,false).length,6);
  assert.equal(pickTimes(240,false).length,20);
});
test('Uneven walks use scene transitions and skip unusable frames instead of inventing sides',()=>{
  const views=[5,8,7,12];
  const frames=views.flatMap((count,index)=>Array.from({length:count},()=>({
    src:'sample',info:{fingerprint:new Float32Array(60).fill(index*58),score:20}
  })));
  assert.deepEqual(groupFrames(frames,true).map(g=>g.length),views);
  for(const f of frames.slice(5,13))delete f.src;
  assert.deepEqual(groupFrames(frames,true).map(g=>g.length),[5,0,7,12]);
});
test('Garage wing attaches to the chosen side and cannot extend past the back wall',()=>{
  const m=blank();
  assert.equal(shape(m).wing,null);
  for(const sign of [-1,1]){
    m.garage.side=sign;
    const wing=shape(m).wing;
    assert.ok(wing.base.some(p=>p[0]===sign*m.width/2));
    assert.ok(wing.base.some(p=>p[0]===sign*(m.width/2+m.garage.width)));
    assert.equal(valid(m),true);
  }
  m.garage.depth=m.depth+1;assert.equal(valid(m),false);
});
test('Geometry updates width, depth, wall height and ridge orientation on every edit',()=>{
  const m=blank();
  for(let roof=0;roof<4;roof++){
    Object.assign(m,{roof,width:11,depth:9,height:6,rise:3});
    const {walls,tiles,top}=shape(m);
    assert.equal(walls.length,4);
    assert.equal(walls[0].length,roof===0?5:4);
    assert.equal(walls[1].length,roof===1?5:4);
    assert.equal(tiles.length,[2,2,4,1][roof]);
    assert.deepEqual(walls[0][0],[-5.5,-4.5,0]);
    assert.equal(top,roof===3?6:9);
    for(const plane of [...walls,...tiles])for(const point of plane)assert.ok(point.every(Number.isFinite));
  }
});
test('Restore validation accepts only bounded local images and dimensions',()=>{
  const face={src:jpeg(),crop:[0,0,1,1]};
  const model=blank();model.faces[0]=face;
  assert.equal(api.valid(model),true);
  for(const value of [null,{},[],{...model,depth:Infinity},{...model,width:-3},{...model,roof:7},
    {...model,faces:new Array(4)},{...model,other:'unexpected'}])assert.equal(api.valid(value),false);
  for(const src of [jpeg(65535),'https://example.invalid/photo','javascript:void(0)','data:image/jpeg;base64,AAAA','data:image/svg+xml;base64,AAAA']){
    assert.equal(valid({...model,faces:[{...face,src},null,null,null]}),false);
  }
  for(const crop of [[0,0,0,1],[-1,0,1,1],[0,0,1,NaN],[0,1,1,.95]]){
    assert.equal(valid({...model,faces:[{...face,crop},null,null,null]}),false);
  }
});
test('Current home scopes storage and malformed records do not render',t=>{
  let home='A';
  const values=new Map([['A/capture',JSON.stringify(blank())],['B/capture','bogus']]);
  global.RavenSuite={key:n=>home+'/'+n};
  global.localStorage={getItem:n=>values.get(n)};
  t.after(()=>{delete global.RavenSuite;delete global.localStorage});
  assert.equal(api.has(),true);home='B';assert.equal(api.has(),false);
  assert.equal(api.mount({}),false);
  home='A';assert.equal(api.key(),'A/capture');
});
test('Projected photo triangles stay finite through eye-level movement, high pitch and resizing',t=>{
  const m=blank();
  m.faces=[0,1,2,3].map(()=>({src:jpeg(),crop:[.04,.08,.91,.86]}));
  m.garage.side=-1;
  const frames=[],listeners={},walk={setAttribute(){}},tools={};
  let transformed=0;
  const ctx=new Proxy({},{
    get(target,k){
      if(k==='createLinearGradient'||k==='createRadialGradient')return (...args)=>{
        assert.ok(args.every(Number.isFinite));
        return {addColorStop(){}};
      };
      return (...args)=>{
        if(k==='transform')transformed++;
        if(['transform','moveTo','lineTo','fillRect'].includes(k))assert.ok(args.every(Number.isFinite));
      };
    }
  });
  const canvas={getContext:()=>ctx,addEventListener:(ev,fn)=>listeners[ev]=fn,setPointerCapture(){}};
  const root={clientWidth:320,clientHeight:250,isConnected:true,
    querySelector:s=>s==='canvas'?canvas:s==='.capTools'?tools:walk};
  const stubs={localStorage:{getItem:()=>JSON.stringify(m)},document:{createElement:()=>root},
    devicePixelRatio:1,requestAnimationFrame:fn=>frames.push(fn),
    Image:class{naturalWidth=160;naturalHeight=160;complete=true},
    ResizeObserver:class{observe(){}disconnect(){}}};
  const original=Object.fromEntries(Object.keys(stubs).map(k=>[k,global[k]]));
  Object.assign(global,stubs);
  t.after(()=>{for(const [k,v] of Object.entries(original))if(v===undefined)delete global[k];else global[k]=v});
  const draw=()=>frames.shift()();
  assert.ok(api.mount({replaceChildren(){}}));draw();
  assert.ok(transformed>0);
  canvas.onpointerdown({button:0,pointerId:1,clientX:0,clientY:0});
  canvas.onpointermove({pointerId:1,clientX:210,clientY:300});draw();
  canvas.onpointerup({pointerId:1});
  tools.onclick({target:{closest:()=>({dataset:{cap:'walk'}})}});draw();
  root.clientWidth=750;
  for(const key of ['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','Home']){
    canvas.onkeydown({key,preventDefault(){}});draw();
  }
  listeners.wheel({deltaY:-5,preventDefault(){}});draw();
});
test('Muted local video processing scores clear frames, cancels cleanly and releases every URL',async t=>{
  let made=0,freed=0,index=0,bad=false,portrait=false;
  const {createObjectURL,revokeObjectURL}=URL;
  URL.createObjectURL=()=>{made++;return 'blob:local'};
  URL.revokeObjectURL=url=>{assert.equal(url,'blob:local');freed++};
  t.after(()=>{URL.createObjectURL=createObjectURL;URL.revokeObjectURL=revokeObjectURL;delete global.document});
  class Video extends EventTarget{
    duration=3;videoWidth=portrait?400:640;videoHeight=portrait?640:400;
    set currentTime(t){index++;queueMicrotask(()=>this.dispatchEvent(new Event('seeked')))}
    load(){
      if(this.src){
        assert.ok(this.muted&&this.playsInline);
        queueMicrotask(()=>this.dispatchEvent(new Event(bad?'error':'loadedmetadata')));
      }
    }
    removeAttribute(){this.src=''}
  }
  const sizes=[];
  global.document={createElement(tag){
    if(tag==='video')return new Video();
    return {getContext:()=>({drawImage(v,x,y,w,h){sizes.push([w,h])},getImageData(){return sample(index%2?'blank':'gable')}}),toDataURL:()=>jpeg()};
  }};
  const file={size:123456,type:'video/mp4'};
  const ctrl=new AbortController(),progress=[];
  const selected=await decode(file,false,ctrl.signal,(i,n)=>progress.push([i,n]));
  assert.equal(selected[0].length,3);assert.equal(selected[0][0].info.pitched,true);
  assert.deepEqual(progress.at(-1),[6,6]);
  assert.ok(sizes.some(([w,h])=>w===640&&h===400));
  portrait=true;
  const vertical=await decode(file,true,ctrl.signal,()=>{});
  assert.equal(vertical.length,4);
  assert.ok(sizes.some(([w,h])=>w===400&&h===640));
  assert.ok(sizes.some(([w,h])=>w===120&&h===192));
  await assert.rejects(decode(file,true,ctrl.signal,()=>ctrl.abort()),/Cancelled/);
  bad=true;
  await assert.rejects(decode(file,true,new AbortController().signal,()=>{}),/decode/);
  await assert.rejects(decode({...file,size:500*1024*1024},true,ctrl.signal,()=>{}),/400 MB/);
  assert.equal(made,4);assert.equal(freed,made);
});

