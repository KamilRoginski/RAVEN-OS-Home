'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const m=require('../home/maintenance.js');
const H=3600000,now=Date.UTC(2026,1,1);
function history(hours,fn){
  return Array.from({length:hours*12+1},(_,i)=>{
    const distance=hours-i/12;
    return {at:new Date(now-distance*H).toISOString(),source:'A',values:fn(distance,i)};
  });
}
test('Review requires repeated same-direction changes and at least three prior matched periods',()=>{
  const series=d=>({siteLoad:d<=2?1200:500,garage:d<=1?1500:300,hotWater:d<=2?30:50});
  const a=m.analyze(history(8*24,series));
  assert.equal(a.flags,2);
  assert.equal(a.rows.find(r=>r.k==='garage').alert,false);
  const row=a.rows.find(r=>r.k==='hotWater');
  assert.equal(row.latest.days,7);assert.equal(row.latest.baseline,50);
  assert.equal(row.latest.flag,-1);
  assert.equal(m.analyze(history(48,series)).flags,0);
});
test('Excludes stale data, gaps, discontinuous intervals and unknown or mixed channels',()=>{
  const rows=history(24,()=>({compressor:10,hotWater:-250}));
  const gap=rows.map((r,i)=>i>100&&i<205?{...r,gap:true}:r);
  const a=m.analyze(gap);assert.equal(a.rows.length,1);
  assert(a.rows[0].coverage<18);
  assert.equal(m.estimate(a,100,now),null);
  assert.equal(m.analyze([rows[0],rows.at(-1)]).rows.length,0);
  assert.equal(m.analyze(rows.map(r=>({...r,stale:true}))).rows.length,0);
  assert.equal(m.analyze(rows.reverse()),null);
  assert.equal(m.analyze([{...rows.at(-1),source:'B'},rows[0]]),null);
});
test('Compressor frequency projects operating hours only from sufficiently recent coverage',()=>{
  const a=m.analyze(history(24,(_,i)=>({compressor:i%2?25:0})));
  assert.deepEqual(m.estimate(a,120,now),{daily:12,days:10});
  assert.equal(m.estimate(a,120,now+2*H),null);
  assert.equal(m.estimate(a,-1,now),null);
  assert.equal(m.estimate(m.analyze(history(24,()=>({compressor:0}))),120,now),null);
});
