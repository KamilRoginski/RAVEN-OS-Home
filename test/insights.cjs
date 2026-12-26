'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {summarize,estimate,rate}=require('../home/insights.js');
const epoch=Date.UTC(2026,1,1);
const sample=(minute,gridNet,solar=1000,siteLoad=500)=>({
  at:new Date(epoch+minute*60000).toISOString(),values:{gridNet,solar,siteLoad}
});
const rates={currency:'EUR',buy:.3,sell:.1};
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,`${x} differs from ${y}`);

test('flat solar, variable load and demand peak use elapsed local history',()=>{
  const s=summarize([sample(0,600),sample(4,600,1000,2000),sample(10,600)],1);
  near(s.solar,1/6);near(s.siteLoad,1.25/6);
  assert.deepEqual(s.peak,{watts:2000,at:epoch+240000});
  near(s.bought,.1);near(s.sold,0);near(estimate(s,rates),.03);
});
test('a sign change splits import and export at zero in either direction',()=>{
  const s=summarize([sample(0,1000),sample(10,-3000),sample(20,1000)],1);
  near(s.bought,1/24);near(s.sold,9/24);near(estimate(s,rates),-.025);
});
test('the first interval is clipped to the selected window before zero crossing',()=>{
  const s=summarize([sample(0,-1000),sample(10,1000),sample(65,null)],1);
  near(s.bought,1/24);near(s.sold,0);near(s.solar,1/12);
  assert.equal(s.coverage.gridNet,300000);
});
test('missing channels, stale points and oversized intervals never bridge gaps',()=>{
  const data=[sample(0,300),sample(5,null),sample(10,600,null),sample(27,300),
    {...sample(28,500,700,4000),stale:true},sample(33,300)];
  const s=summarize(data,24);
  assert.deepEqual(s.coverage,{solar:300000,siteLoad:600000,gridNet:0});
  assert.equal(s.bought,null);assert.equal(s.sold,null);assert.equal(s.peak.watts,500);
  assert.equal(estimate(s,rates),null);
});
test('zero flow is valid, single readings, short spans and stale feeds cannot trigger costs',()=>{
  const samples=[sample(0,0),sample(3,0),sample(6,0)];
  assert.equal(estimate(summarize(samples,1),rates),0);
  assert.equal(estimate(summarize(samples,1,epoch+22*60000),rates),null);
  assert.equal(estimate(summarize(samples.slice(1),1),rates),null);
  assert.equal(estimate(summarize([sample(0,0),sample(1,0),sample(2,0)],1),rates),null);
  assert.equal(summarize([sample(0,0)],1).solar,null);
});
test('rates support decimal commas and require both valid prices',()=>{
  assert.equal(rate('0,0812'),.0812);assert.equal(rate('.32'),.32);assert.equal(rate('0'),0);
  for(const s of ['',' ','NaN','-1','1e9','2.3.4','0.1234567','1,234.50'])assert.equal(rate(s),null);
  const s=summarize([sample(0,0),sample(5,0),sample(10,0)],1);
  for(const invalid of [null,{}, {...rates,buy:null},{...rates,sell:-1},{...rates,currency:'???'}])assert.equal(estimate(s,invalid),null);
});
