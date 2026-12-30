'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {api,inspectPLY,decodePLY,sorter,camera,change,rectify,projective}=require('../home/visuals.js');
const {rescale,blank,valid}=require('../home/capture.js');
const encode=s=>new TextEncoder().encode(s).buffer;
const header=['ply','format ascii 1.0','comment test only','element vertex 3','property double x','property float y','property float z','property uchar red','property uchar green','property uchar blue','end_header',''].join('\n');
const rgb=header+'5200032.001 -1 0 255 0 0\n5200032.005 0 1 0 255 0\n5200032.009 1 0 0 0 255\n';
function splats(){
  const keys=['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
  const header=['ply','format binary_little_endian 1.0','element vertex 2',...keys.map(k=>'property float '+k),'end_header',''].join('\r\n');
  const bytes=new Uint8Array(header.length+keys.length*8);bytes.set(new TextEncoder().encode(header));
  const view=new DataView(bytes.buffer);
  [-1,1].forEach((x,i)=>{
    const row=[x,0,0,0,.4,-.4,0,Math.log(.25),Math.log(.5),0,1,0,0,0];
    row.forEach((v,j)=>view.setFloat32(header.length+4*(keys.length*i+j),v,true));
  });
  return bytes.buffer;
}
test('RGB PLY supports large geographic origins, bounded sampling and CRLF headers',()=>{
  const full=decodePLY(encode(rgb.replaceAll('\n','\r\n')));
  assert.equal(full.gauss,false);assert.equal(full.n,3);
  assert.ok(Math.abs(full.points[0]+.004)<.00001);
  assert.deepEqual([...full.points.slice(3,7)],[1,0,0,1]);
  const sparse=decodePLY(encode(rgb),2);
  assert.equal(sparse.n,2);assert.equal(sparse.count,3);
  assert.deepEqual([...sparse.points.slice(-4)],[0,0,1,1]);
  assert.deepEqual([...sorter(3)(full,[0,1,0])],[2,1,0]);
  assert.deepEqual([...sorter(3)(full,[0,-1,0])],[0,1,2]);
});
test('binary Gaussian export decodes DC colors, sigmoid opacity, rotations and log scales',()=>{
  const data=splats(),scan=decodePLY(data);
  assert.equal(scan.gauss,true);assert.equal(scan.width,16);assert.equal(scan.n,2);
  assert.equal(scan.points[3],.5);assert.ok(scan.points[4]>.5&&scan.points[5]<.5);assert.equal(scan.points[6],.5);
  assert.deepEqual([...scan.points.slice(7,16)],[.25,0,0,0,.5,0,0,0,1]);
  const view=new DataView(data);view.setFloat32(inspectPLY(data).start+40,0,true);
  assert.throws(()=>decodePLY(data),/rotation/);
});
test('malformed, incomplete or uncolored scan data is rejected before upload to GPU',()=>{
  assert.throws(()=>decodePLY(encode('<html>')),/standard header/);
  assert.throws(()=>decodePLY(splats().slice(0,-1)),/truncated/);
  assert.throws(()=>decodePLY(encode(rgb.replace('5200032.001','NaN'))),/invalid values/);
  assert.throws(()=>inspectPLY(encode(rgb.replace('vertex 3','vertex 999999999'))),/million/);
  assert.throws(()=>inspectPLY(encode(rgb.replace('blue','red'))),/layout/);
  assert.throws(()=>inspectPLY(encode(rgb.replace('blue','other'))),/colors/);
  assert.throws(()=>inspectPLY(encode(rgb.replace('float z','list z'))),/layout/);
  assert.throws(()=>inspectPLY(encode(rgb.replace('ascii','binary_big_endian'))),/layout/);
  const empty=header+'0 0 0 0 0 0\n'.repeat(3);
  assert.throws(()=>decodePLY(encode(empty)),/extent/);
});
test('orbit bases stay orthonormal regardless of scan axis convention',()=>{
  for(const axis of ['z','y','down']){
    const m=camera(1.1,-.23,axis);
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      const dot=m[i]*m[j]+m[i+3]*m[j+3]+m[i+6]*m[j+6];
      assert.ok(Math.abs(dot-(i===j?1:0))<1e-8);
    }
  }
});
test('perspective correction maps the four facade corners and preserves identity pixel samples',()=>{
  const quad=[[.12,.18],[.77,.25],[.9,.8],[.065,.84]],unit=[[0,0],[1,0],[1,1],[0,1]];
  const [a,b,c,d,e,f,p,q]=projective(quad);
  unit.forEach(([u,v],i)=>{
    const den=1+p*u+q*v;
    assert.ok(Math.abs((a*u+b*v+c)/den-quad[i][0])<1e-8);
    assert.ok(Math.abs((d*u+e*v+f)/den-quad[i][1])<1e-8);
  });
  assert.throws(()=>projective([[0,0],[1,0],[0,1],[1,1]]),/corner/);
  const src={width:2,height:2,data:new Uint8ClampedArray([1,2,3,255,4,5,6,255,7,8,9,255,10,11,12,255])};
  const dst={...src,data:new Uint8ClampedArray(16)};
  rectify(src,dst,unit);assert.deepEqual(src.data,dst.data);
});
test('one known dimension recalibrates the building and invalid scale never partially modifies it',()=>{
  const house=blank();
  rescale(house,0,15);
  assert.deepEqual([house.width,house.depth,house.height,house.rise],[15,12,8.4,3.9]);
  rescale(house,1,8);
  assert.deepEqual(house,blank());assert.ok(valid(house));
  assert.throws(()=>rescale(house,1,42),/outside/);
  assert.deepEqual(house,blank());
  house.garage.side=1;
  assert.throws(()=>rescale(house,0,6),/garage/);
  assert.equal(house.width,10);
});
test('quality controls adjust render resolution, cap oversized canvases and store only a mode per home',t=>{
  const writes=[],events=[];
  global.RavenSuite={key:name=>'test-home:'+name};global.localStorage={setItem:(k,v)=>writes.push([k,v])};
  global.dispatchEvent=e=>events.push(e.type);
  t.after(()=>{delete global.dispatchEvent;delete global.localStorage;delete global.RavenSuite});
  const density=()=>api.density(600,400,1);
  change('light');const low=density();change('auto');const mid=density();change('detail');
  assert.ok(low<mid&&mid<density());assert.ok(api.density(6000,4000,2)**2*6000*4000<=6300001);
  assert.equal(change('invalid'),false);
  assert.deepEqual(writes,['light','auto','detail'].map(v=>['test-home:graphics',v]));
  assert.deepEqual(events,Array(3).fill('raven-graphics'));
});
test('scan module does not send files, embed remote readers or persist scan content',()=>{
  const code=fs.readFileSync(require.resolve('../home/visuals.js'),'utf8');
  assert.doesNotMatch(code,/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|createObjectURL|indexedDB|https?:/);
  assert.equal((code.match(/setItem\(/g)||[]).length,1);
});
