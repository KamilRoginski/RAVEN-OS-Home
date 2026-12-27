'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync(require.resolve('../home/flow.js'),'utf8');
const env={state:{view:'residence',household:true,positions:{}},hm:{sample:true},editing:false,imported:null,
  nowValues:()=>({solar:2500,siteLoad:2000,gridNet:-500})};
vm.runInNewContext(script,env);
const F=env.RavenFlow;
test('measured paths reverse only the grid leg and never estimate missing circuits',()=>{
  const flows=v=>JSON.parse(JSON.stringify(F.routes(v)));
  assert.deepEqual(flows(env.nowValues()),[['solar',0,4,2500],['export',4,1,500],['load',4,2,2000]]);
  assert.deepEqual(flows({gridNet:2}),[['import',1,4,2]]);
  assert.deepEqual(flows({solar:0,siteLoad:null,gridNet:0,batterySOC:82}),[]);
  assert.deepEqual(flows({solar:-1,siteLoad:NaN,gridNet:Infinity}),[]);
});
test('photo positions survive old profiles, overlap and invalid coordinates',()=>{
  const initial=[[16,33],[36,78],[62,55],[75,46]];
  const points=F.points('satellite',initial);
  assert.equal(points.length,5);
  assert.equal(points[0][0],16);
  points[0][0]=4;
  assert.equal(initial[0][0],16);
  assert.notEqual(points[4][1],F.points('residence')[4][1]);
  assert.equal(F.points('satellite',[['broken',null]])[0][0],50);
  assert.equal(F.path([51,23],[51,23],false),null);
  for(const [x,y] of [[15,50],[23,21],[0,0],[100,99]])
    assert.doesNotMatch(JSON.stringify(F.path([43,50],[x,y],true)),/NaN|Infinity/);
});
test('stale or absent sessions stop moving, historical imports stay visibly static',()=>{
  const now=Date.now(),session={session:'test',at:new Date(now).toISOString()};
  assert.equal(F.source(true,null,session,now),'Live');
  assert.equal(F.source(true,null,session,now+91000),'Paused');
  assert.match(F.layer(),/spark/);
  env.imported={};
  assert.match(F.layer(),/data-source="File"/);
  assert.doesNotMatch(F.layer(),/spark/);
  env.imported=null;
  env.hm={...session,error:'offline'};
  assert.equal(F.layer(),'');
  env.hm={...session,at:new Date(now-91000).toISOString()};
  assert.equal(F.layer(),'');
  env.hm=session;
  assert.match(F.layer(),/data-flow="export"/);
  env.state.flow=false;
  assert.equal(F.layer(),'');
});

test('grid direction and animated flow diagram agree without inventing readings',()=>{
  assert.equal(F.exchange(-2300),'Export 2.30 kW');
  assert.equal(F.exchange(142),'Import 142 W');
  assert.equal(F.exchange(0),'Grid idle');
  assert.equal(F.exchange(null),'');
  assert.equal(F.exchange(NaN),'');
  const pv=F.diagram({solar:2250,gridNet:-1250,siteLoad:1000},'Sample');
  assert(pv.indexOf('Solar')<pv.indexOf('Junction'));
  assert(pv.indexOf('Grid')>pv.indexOf('Junction'));
  assert.match(pv,/1.25 kW/);
  const grid=F.diagram({gridNet:260},'Live');
  assert(grid.indexOf('Grid')<grid.indexOf('Junction'));
  assert.doesNotMatch(grid,/Solar|Home|Battery/);
  for(const s of ['Offline','Paused'])assert.equal(F.diagram({gridNet:100},s),'');
  assert.equal(F.diagram({batterySOC:91},'File'),'');
});
