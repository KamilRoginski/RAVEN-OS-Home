'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const optics=require('../home/optics.js');
const {shape,blank,api}=require('../home/capture.js');
const marker='float ao=skyVisibility(world,n);\nvec3 glass=mix(room,mirror,reflectance);\ngl_FragColor=vec4(mist(rgb,range),1.);';
test('The surface adapter recognizes a complete shader only',()=>{
  assert.equal(optics.refine('float ao=skyVisibility(world,n);'),'float ao=skyVisibility(world,n);');
  const richer=optics.refine(marker);
  for(const name of ['normalDetail','doubled','shadowLift'])assert.ok(richer.includes(name));
});
test('Shader installation is instance-only and rejected programs retain the original source',()=>{
  for(const ok of [true,false]){
    class FakeGL {
      shaderSource(shader,src){shader.src=src}
      compileShader(){}
      getShaderParameter(){return ok}
    }
    const gl=new FakeGL(),canvas={dataset:{},getContext:()=>gl};
    const root={getElementById:()=>canvas};
    const adapter=optics.host({attachShadow:()=>root}).attachShadow({mode:'open'});
    assert.equal(adapter.getElementById('canvas').getContext('webgl'),gl);
    const vertex={},shader={};
    gl.shaderSource(vertex,'void main(){}');
    gl.shaderSource(shader,marker);
    assert.equal(shader.src,ok?optics.refine(marker):marker);
    assert.equal(vertex.src,'void main(){}');
    assert.equal(Object.hasOwn(gl,'shaderSource'),false);
  }
});
test('The shadow disc preserves contact, uses ground level and leaves geometry untouched',()=>{
  const geometry=shape(blank()),snapshot=structuredClone(geometry);
  const {walls,tiles,wing}=geometry,passes=[];
  optics.cast(walls,tiles,wing,(face,color)=>passes.push({face,color}),true);
  assert.ok(passes.length>=9);
  for(const {face,color} of passes){
    assert.ok(face.every(p=>p.every(Number.isFinite)&&p[2]===0));
    assert.match(color,/^rgba\(/);
  }
  assert.deepEqual(geometry,snapshot);
  assert.deepEqual(api.toolkit.shape(blank()),snapshot);
});
test('Roof relief follows the same projected roof and has bounded tessellation',()=>{
  const m=blank(),mix=(a,b,k)=>a.map((v,i)=>v+(b[i]-v)*k);
  for(const roof of [0,1,2]){
    m.roof=roof;
    for(const face of shape(m).tiles){
      let samples=0;
      optics.slate(face,mix,pts=>{
        samples++;
        assert.ok(pts.flat().every(Number.isFinite));
      },true);
      assert.ok(samples>0&&samples<=36*34);
    }
  }
});
