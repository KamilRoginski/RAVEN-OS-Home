'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {unproject,routes}=require('../home/utilities.js');
test('utility path follows the selected model plane and rejects edge-on picks',()=>{
 const p=([x,y,z])=>({x:100+x*8-y,y:150+y*2-z,visible:true});
 const [x,y,z]=unproject(p,112,156,2,[0,0,0]);
 assert(Math.hypot(x-2,y-4,z-2)<1e-4);
 assert.equal(unproject(()=>({x:0,y:0,visible:true}),1,3,2,[0,0]),null);
});
test('untrusted route geometry stays bounded',()=>{
 const r={kind:'data',name:'A',path:[[0,1,2],[4,5,6]]};
 assert.deepEqual(routes([r,{...r,kind:'constructor'},{...r,path:[[1,NaN,2]]},null]),[r]);
});
