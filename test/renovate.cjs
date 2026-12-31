'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {estimate,footprint,surface,fit,summary,clear}=require('../home/renovate.js');
const proposal={type:'solar',w:3.34,d:3.54,price:255.43,currency:'EUR'};
test('Solar layout chooses the better orientation, includes gaps and never invents a unit price',()=>{
  const solar=estimate(proposal);
  assert.equal(solar.count,6);assert.equal(solar.cost,1532.58);
  assert.equal(estimate({...proposal,w:3.33}).count,4);
  assert.equal(estimate({...proposal,w:1.76,d:1.1}).layout.pw,1.76);
  assert.equal(estimate({...proposal,w:.5}).cost,null);
  assert.equal(estimate({...proposal,price:null}).cost,null);
  assert.equal(estimate({...proposal,price:0}).cost,0);
});
test('Paving rounds after the extra 5%, canopy is priced by surface area',()=>{
  const plan={...proposal,type:'lawn',w:2.4,d:2,price:2.15};
  const pavers=estimate(plan);
  assert.equal(pavers.count,20);assert.equal(pavers.units,21);assert.equal(pavers.cost,45.15);
  const glass=estimate({...plan,type:'pergola',price:312.4});
  assert.equal(glass.units,4.8);assert.equal(glass.cost,1499.52);
});
test('Reject malformed or unbounded estimates and degenerate areas',()=>{
  for(const entry of [{w:0},{d:Infinity},{w:NaN},{d:101},{price:-1},{price:'100'},{type:'constructor'},{currency:'free'}]){
    assert.equal(estimate({...proposal,...entry}),null);
  }
  assert.equal(surface(null),null);
  assert.equal(surface(Array(4).fill([0,0,0])),null);
});
test('Fit measures the pitch of a roof and narrows a proposal to stay on a hip',()=>{
  const bounds=surface([[0,0,1],[8,0,1],[4,4,4],[4,4,4]]);
  assert.equal(bounds.depth,5);assert.equal(bounds.widthAt(2.5),4);
  const p=fit(bounds,{...proposal,w:7,d:2.5});
  assert.equal(p.w,4);
  assert.deepEqual(bounds.position(p.w,p.d),[[2,0,1],[6,0,1],[6,2,2.5],[2,2,2.5]]);
  const q=fit(bounds,{...proposal,w:20,d:9});
  assert(q.w<=bounds.widthAt(q.d));assert(q.d<bounds.depth);
});
test('Photo placement accepts either winding but rejects folds and off-photo coordinates',()=>{
  const square=[[10,20],[60,20],[60,70],[10,70]];
  assert(footprint(square));assert(footprint([...square].reverse()));
  assert(!footprint([square[1],square[0],...square.slice(2)]));
  assert(!footprint([[0,0],[120,0],[100,100],[0,100]]));
  assert(!footprint([]));
});
test('Saved reports follow the active household and clear independently',()=>{
  let home=0;const db=new Map();
  globalThis.RavenStudio={load:name=>db.get(home+name),save:(name,value)=>db.set(home+name,value)};
  try{
    db.set('0renovate',{...proposal,scene:'model'});
    assert.match(summary(),/6 panels/);
    home=1;assert.match(summary(),/No renovation/);clear();
    home=0;assert.match(summary(),/6 panels/);clear();assert.match(summary(),/No renovation/);
  }finally{delete globalThis.RavenStudio}
});
