'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const pl=require('../home/powerlab.js');
const H=3600000,start=Date.UTC(2026,1,1);
const rates={buy:.3,sell:.1,currency:'EUR'};
const forecast={at:start-4*H,start,zone:'UTC',rows:Array.from({length:24},(_,i)=>i>=11&&i<14?4:0)};
const ev={energy:6,charger:5,efficiency:80,base:1};
const solar={cost:12000,yield:5000,share:50,upkeep:100,currency:'EUR'};
const row=(hour,values)=>({at:new Date(start+hour*H).toISOString(),values});
const series=(hours,values)=>Array.from({length:hours*12+1},(_,i)=>row(i/12,{...values}));
const close=(v,n)=>assert.ok(Math.abs(v-n)<1e-8,v+' != '+n);
test('Forecast calibration admits only complete, continuous planner rows',()=>{
  const plan={...forecast,end:start+24*H,total:12,rows:forecast.rows.map((energy,i)=>({at:start+i*H,until:start+(i+1)*H,ms:H,energy}))};
  assert.deepEqual(pl.fromPlanner(plan),forecast);
  assert.equal(pl.fromPlanner({...plan,total:null}),null);
  plan.rows[3].ms=0;
  assert.equal(pl.fromPlanner(plan),null);
  const x=pl.clean({forecasts:[forecast,{...forecast,zone:'bad zone'}],unrelated:'ignored',ev:{...ev,extra:1}});
  assert.equal(x.forecasts.length,1);assert.deepEqual(x.ev,ev);assert.ok(!('unrelated' in x));
});
test('EV optimizer applies efficiency, other demand, fractional hours and export credit',()=>{
  const x=pl.charge(ev,forecast,rates);
  assert.equal(x.start,start+11*H);assert.equal(x.end,x.start+1.5*H);
  close(x.solar,4.5);close(x.grid,3);close(x.cost,1.35);close(x.savings,.9);
  assert.equal(pl.charge(ev,forecast,null).cost,null);
  assert.equal(pl.charge({...ev,charger:0},forecast,rates),null);
  assert.equal(pl.charge({...ev,energy:1000},forecast,rates),null);
  assert.equal(pl.charge({...ev,base:50},forecast,rates).solar,0);
});
test('Simple solar payback needs matching currencies and positive cash flow',()=>{
  const x=pl.investment(solar,rates);
  assert.equal(x.avoided,750);assert.equal(x.credit,250);assert.equal(x.annual,900);close(x.years,12000/900);close(x.roi,7.5);
  assert.equal(pl.investment({...solar,upkeep:1500},rates).years,null);
  assert.equal(pl.investment({...solar,currency:'GBP'},rates),null);
  assert.equal(pl.investment({...solar,share:110},rates),null);
});
test('Manual meters remain separate, with tank refills and resets blocking false usage',()=>{
  const first='2026-01-01',next='2026-01-11',today='2026-01-12';
  const lines=[{meter:'oil',day:first,value:200},{meter:'oil',day:next,value:150},
    {meter:'first',day:next,value:30},{meter:'second',day:first,value:42},{meter:'first',day:first,value:20}];
  const oil=pl.usage(lines,'oil',today);
  assert.equal(oil.rate,5);assert.equal(oil.empty,'2026-02-10');assert.equal(oil.daysLeft,29);
  assert.equal(pl.usage(lines,'first',today).rate,1);assert.equal(pl.usage(lines,'second',today),null);
  assert.equal(pl.usage(lines,'first',first),null);
  lines[1].reset=true;assert.equal(pl.usage(lines,'oil',today),null);
  lines[2].value=3;assert.equal(pl.usage(lines,'first',today),null);
  assert.deepEqual(pl.clean({logs:[{meter:'oil',value:1,day:'2026-02-31'}]}).logs,[]);
});
test('Exact hourly integration splits import/export and skips stale, dropped, and cross-source pairs',()=>{
  const pair=[row(0,{gridNet:2000}),row(1/6,{gridNet:-2000})];
  const r=pl.bins(pair,start,1)[0];close(r.buy,1/12);close(r.sell,1/12);
  for(const key of ['gap','stale','source']){
    const rows=[pair[0],{...pair[1],[key]:true}];
    assert.equal(pl.bins(rows,start,1)[0].ms.gridNet,0);
  }
  assert.equal(pl.bins([pair[0],row(.2,{gridNet:1})],start,1)[0].ms.gridNet,0);
  assert.deepEqual(pl.bins(pair.reverse(),start,1),[]);
  const across=pl.bins([row(11/12,{siteLoad:1000}),row(13/12,{siteLoad:1000})],start,2);
  close(across[0].siteLoad,1/12);close(across[1].siteLoad,1/12);
});
test('Predicted and measured output are matched to the same well-observed hours',()=>{
  const rows=series(24,{solar:1000});
  let result=pl.compare(rows,forecast);
  assert.equal(result.hours,24);close(result.actual,24);close(result.expected,12);close(result.change,100);
  rows[11*12+1].values.solar=null;
  result=pl.compare(rows,forecast);
  assert.equal(result.hours,23);close(result.actual,23);close(result.expected,8);
  assert.equal(pl.compare([],forecast).change,null);
});
test('Review flags sustained hour differences and needs a full week for the bill projection',()=>{
  const rows=series(168,{siteLoad:1000,gridNet:1000,batterySOC:52});
  for(const row of rows.slice(-13))row.values.siteLoad=3000;
  let r=pl.review(rows,rates);
  assert.ok(r.demand.high);close(r.demand.baseline,1);close(r.demand.now,3);
  assert.deepEqual(r.battery,{low:52,high:52});close(r.cost.month,216);
  rows[75].gap=true;
  assert.equal(pl.review(rows,rates).cost,null);
  assert.equal(pl.review(rows.slice(-22),rates).demand,null);
});
test('Planner tools and text commands stay local, escape user fields and bypass control requests',()=>{
  const context={state:{powerLab:{solar},tariff:rates},esc:s=>s,Intl};
  vm.runInNewContext(fs.readFileSync(require.resolve('../home/powerlab.js'),'utf8'),context);
  assert.match(context.RavenPowerLab.answer('What is the solar payback?'),/13\.3 years/);
  assert.equal(context.RavenPowerLab.answer('Turn off upstairs meter'),null);
  assert.match(context.RavenPowerLab.tools(),/Meter review/);
});
