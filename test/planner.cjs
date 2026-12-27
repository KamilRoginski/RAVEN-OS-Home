'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const plan=require('../home/planner.js');
const H=3600000;
const config={kwp:4,tilt:32,bearing:90,loss:20,hours:2};
const day=Date.parse('2026-03-04T00:00:00Z');

function data(start,zone='UTC',count=72){
  const hourly={time:[],global_tilted_irradiance:[],precipitation:[],cloud_cover:[]};
  for(let i=0;i<count;i++){
    hourly.time.push((start+H*i)/1000);
    hourly.global_tilted_irradiance.push(0);
    hourly.precipitation.push(0);hourly.cloud_cover.push(25);
  }
  return {timezone:zone,hourly};
}
test('Only selected coordinates and panel geometry enter an explicit weather request',()=>{
  const station={name:'House name',latitude:48.99126,longitude:-1.87626};
  const u=plan.forecastURL(station,{...config,litres:500,daily:18});
  assert.equal(u.origin,'https://api.open-meteo.com');
  assert.equal(u.searchParams.get('latitude'),'48.99');
  assert.equal(u.searchParams.get('longitude'),'-1.88');
  assert.equal(u.searchParams.get('azimuth'),'-90');
  assert.equal(u.searchParams.get('tilt'),'32');
  assert.equal(u.searchParams.get('timeformat'),'unixtime');
  assert.equal(u.searchParams.get('timezone'),'auto');
  assert.doesNotMatch(u.href,/House|kwp|litres|daily|loss|hours|99126|87626/);
  assert.throws(()=>plan.forecastURL({},config));
  assert.throws(()=>plan.forecastURL(station,{...config,kwp:0}));
});
test('Forecast uses preceding-hour irradiance with the following midnight included once',()=>{
  const payload=data(day-H*24),h=payload.hourly;
  h.global_tilted_irradiance[24]=1500;
  h.global_tilted_irradiance[25]=500;
  h.global_tilted_irradiance[35]=1000;
  h.global_tilted_irradiance[36]=800;
  h.global_tilted_irradiance[48]=100;
  h.global_tilted_irradiance[49]=1500;
  h.precipitation[24]=50;h.precipitation[48]=2;
  const result=plan.estimate(payload,config,day-6*H);
  assert.equal(result.start,day);
  assert.equal(result.hours,24);
  assert.equal(result.covered,24);
  assert.ok(Math.abs(result.total-7.68)<1e-8);
  assert.equal(result.window.start,day+10*H);
  assert.equal(result.window.end,day+12*H);
  assert.ok(Math.abs(result.window.energy-5.76)<1e-8);
  assert.equal(result.rain,2);
  assert.equal(result.cloud,25);
  assert.equal(result.rows[0].energy,1.6);
  assert.equal(result.rows[23].energy,.4*.8);
});
test('Split arrays add their own capacity-weighted irradiance, without counting shared rain twice',()=>{
  const cfg={...config,kwp2:3,tilt2:12,bearing2:295};
  const a=data(day-24*H),b=data(day-24*H);
  a.hourly.global_tilted_irradiance[34]=1000;
  b.hourly.global_tilted_irradiance[34]=500;
  a.hourly.precipitation[34]=b.hourly.precipitation[34]=2;
  const f=plan.estimate(a,cfg,day-H,b);
  assert.equal(f.total,4.4);assert.equal(f.rain,2);
  assert.throws(()=>plan.estimate(a,cfg,day-H));
  assert.throws(()=>plan.estimate(a,{...config,kwp2:2},day-H,b));
  b.hourly.global_tilted_irradiance[35]=null;
  assert.equal(plan.estimate(a,cfg,day-H,b).total,null);
  b.hourly.time[1]+=60;
  assert.throws(()=>plan.estimate(a,cfg,day-H,b));
});
test('No forecast totals or EV advice based on incomplete, overlapping or mismatched readings',()=>{
  const payload=data(day-24*H);
  assert.equal(plan.estimate(payload,config,day-3*H).window,null);
  payload.hourly.global_tilted_irradiance[35]=1000;
  payload.hourly.global_tilted_irradiance[29]=null;
  payload.hourly.cloud_cover[35]=null;
  const p=plan.estimate(payload,config,day-3*H);
  assert.equal(p.window,null);
  assert.equal(p.total,null);
  assert.equal(p.covered,23);
  assert.equal(p.cloud,null);
  assert.equal(p.rows[4].energy,null);
  assert.throws(()=>plan.estimate({...payload,hourly_units:{global_tilted_irradiance:'kW/m²'}},config,day-H));
  assert.throws(()=>plan.estimate({...payload,timezone:'Missing/Site'},config,day-H));
  assert.throws(()=>plan.estimate(payload,{...config,kwp:undefined},day-H));
  payload.hourly.time[16]=payload.hourly.time[15];
  assert.throws(()=>plan.estimate(payload,config,day-H));
});
test('Property timezone handles 23 and 25 hour days and UTC half-hour boundaries',()=>{
  for(const [at,zone,want] of [['2026-03-28T10:00Z','Europe/Paris',23],['2026-10-24T10:00Z','Europe/Paris',25],
    ['2026-03-28T10:00Z','Asia/Kolkata',24]]){
    const t=Date.parse(at),payload=data(t-8*H,zone);
    payload.hourly.global_tilted_irradiance.fill(1000);
    payload.hourly.precipitation.fill(1);
    const f=plan.estimate(payload,{...config,kwp:1,loss:0},t);
    assert.equal(f.hours,want);assert.equal(f.total,want);assert.equal(f.rain,want);
    assert.equal(f.window.end-f.window.start,2*H);
  }
});
test('Demand changes require fresh adjacent intervals and coverage in both hours',()=>{
  const rows=Array.from({length:25},(_,i)=>({at:new Date(day+i*H/12).toISOString(),values:{siteLoad:i<=12?600:1200}}));
  const usage=plan.loadChange(rows,day+2*H);
  assert.equal(usage.prior,600);assert.equal(usage.watts,1175);assert.equal(usage.alert,true);
  assert.equal(plan.loadChange(rows,day+3*H),null);
  const sparse=[...rows];sparse.splice(3,3);
  assert.equal(plan.loadChange(sparse),null);
  rows[22].stale=true;assert.equal(plan.loadChange(rows),null);
  rows[22].stale=false;rows[18].values.siteLoad=null;assert.equal(plan.loadChange(rows),null);
});
test('Planner backup accepts only known numeric limits and real calendar dates',()=>{
  const input={...config,litres:250,daily:10,measured:'2026-03-04',service:'2026-03-27'};
  assert.deepEqual(plan.sanitize({...input,label:'untrusted',user:{},address:'x'}),input);
  assert.deepEqual(plan.sanitize({kwp:'1.2',tilt:-45,loss:140,bearing:361,hours:1.2,daily:0,
    litres:Infinity,measured:'2026-02-29',service:'2026-03-04T12:00Z'}),{});
  assert.deepEqual(plan.sanitize(null),{});
  const items=plan.reminders(input,'2026-03-18');
  assert.equal(items.length,2);
  assert.match(items[0].text,/11 full days/);
  assert.ok(items.every(item=>item.alert));
  assert.equal(plan.reminders(input,'2026-03-03').length,1);
  assert.match(plan.reminders(input,'2026-03-31')[0].text,/Check the tank/);
});
function demo(){
  const nodes={},node=id=>nodes[id]??={};
  let renders=0;
  const form=node('#planForm');
  form.elements=Object.entries(config).map(([name,value])=>({name,value:String(value),type:'number',valueAsNumber:value}));
  form.reportValidity=()=>true;
  form.isConnected=true;
  const requests=[];
  const now=day-H*5;
  const ctx=vm.createContext({
    Date:class extends Date{static now(){return now}},
    state:{household:true,name:'First',weatherLocation:{name:'Weather station',latitude:50,longitude:10},planner:config},
    hm:{sample:false},imported:null,readings:()=>({samples:[]}),
    action:id=>id,panel:s=>s,heading:(title,label)=>title+label,esc:s=>s,modal:{querySelector:node},showModal(){},
    closeModal(){},toast(){},render(){renders++},persist:()=>true,
    async fetch(url,options){
      requests.push({url,options});
      return {ok:true,json:async()=>data(day-24*H)};
    },
    setTimeout,clearTimeout,AbortController,URL
  });
  form.querySelector=node;
  vm.runInContext(fs.readFileSync(require.resolve('../home/planner.js'),'utf8'),ctx);
  return {planner:ctx.RavenPlanner,requests,ctx,node,renderCount:()=>renders};
}
test('Card, assistant and dialog are offline until explicitly requested, then cache is scoped to the home',async()=>{
  const {planner,requests,ctx,node,renderCount}=demo();
  assert.match(planner.card(),/suite:plan/);
  assert.match(planner.summary(),/Refresh/);
  planner.open();
  assert.equal(requests.length,0);
  await node('.planFetch').onclick();
  assert.equal(requests.length,1);
  assert.equal(requests[0].options.credentials,'omit');
  assert.equal(requests[0].options.redirect,'error');
  assert.equal(requests[0].options.referrerPolicy,'no-referrer');
  assert.equal(renderCount(),2);
  assert.match(planner.summary(),/estimated solar/);
  ctx.state.name='Different';assert.doesNotMatch(planner.summary(),/estimated solar/);
  ctx.state.name='First';ctx.state.weatherLocation.longitude=11;
  assert.doesNotMatch(planner.summary(),/estimated solar/);
  ctx.state.weatherLocation.longitude=10;ctx.state.planner.kwp=100;
  assert.doesNotMatch(planner.summary(),/estimated solar/);
});

