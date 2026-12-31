'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const bo=require('../home/blackout.js');
test('Battery runtime includes reserve, efficiency, target and average loads',()=>{
  const c={...bo.example(),size:10,soc:70,reserve:20,efficiency:80,enabled:['cold','cold','untrusted'],cold:100,load:800,horizon:8};
  const v=bo.calculate(c);
  assert.equal(v.kwh,4);assert.equal(v.budget,500);
  assert.equal(v.whole.hours,5);assert.equal(v.essentials.hours,40);
  assert.equal(v.whole.meets,false);assert.equal(v.essentials.meets,true);
});
test('Zero reserve margin, overload, empty selection and invalid inputs',()=>{
  const c=bo.example();
  assert.equal(bo.calculate({...c,soc:1}).whole.hours,0);
  assert.equal(bo.calculate({...c,output:.1}).whole.overload,true);
  assert.equal(bo.calculate({...c,enabled:[]}).essentials.hours,null);
  for(const soc of [null,'80',NaN,Infinity,-1,101])assert.equal(bo.calculate({...c,soc}),null);
  assert.equal(bo.calculate({...c,enabled:['other'],other:1e10}),null);
});
test('Simulator accepts only fresh non-demo samples for optional copied fields',()=>{
  const now=Date.now(),at=new Date(now).toISOString();
  const hub={session:'test',at,samples:[{at,values:{batterySOC:70,siteLoad:950}}]};
  assert.deepEqual(bo.snapshot(hub,now),{soc:70,load:950});
  for(const h of [{sample:true},{error:'offline'},{session:''},{at:null}])assert.equal(bo.snapshot({...hub,...h},now),null);
  assert.equal(bo.snapshot(hub,now+90000),null);
});
