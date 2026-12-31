'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const v=require('../home/vehicles.js');
const H=3600000,now=new Date(2026,1,1,5,0).getTime(),start=now+H;
const c={...v.example('ev',now),charge:20,target:50,capacity:40,power:10,efficiency:80,base:1,rate:20};
const f={start,at:now,rows:Array.from({length:24},(_,i)=>i===4?11:i===3?5:1)};
test('Chooses a continuous slot with a fractional start to maximize direct solar',()=>{
  const p=v.plan(c,now,f);
  assert.equal(p.input,15);assert.equal(p.km,40);assert.equal(p.duration,1.5*H);
  assert.equal(p.start,start+3.5*H);assert.equal(p.end,start+5*H);
  assert.equal(p.solar,12);assert.equal(p.solarRange,48);
  assert(p.end<=p.leave);
});
test('Charging fallback handles expired or partial forecast, departure and target edge cases',()=>{
  for(const plan of [null,{...f,at:now-4*H},{...f,rows:[4]}, {...f,rows:f.rows.map(()=>null)}]){
    const p=v.plan(c,now,plan);
    assert.equal(p.solar,null);assert.equal(p.end,p.leave);
  }
  const late=v.plan(c,now+11*H,f);
  assert.equal(late.late,true);assert.equal(late.reachable,40);
  assert(v.plan(c,now+13*H).past);
  assert.equal(v.plan({...c,target:10},now,f).input,0);
  assert.equal(v.plan({...c,power:0},now,f),null);
  assert.equal(v.plan({...c,leave:'2026-02-31T13:00'},now,f),null);
});
test('Fuel range uses remaining litres and never attempts a charging plan',()=>{
  const p=v.plan({...v.example('fuel',now),fuel:50,tank:60,litres:10},now,f);
  assert.equal(p.km,300);assert.equal(p.input,undefined);
  assert.equal(v.clean({...c,secret:'ignore'}).secret,undefined);
});
test('Read-only choices require available, current, compatible hub channels without keys or IDs',()=>{
  const hub={at:new Date(now).toISOString(),provider:'homey',session:'test',devices:[
    {id:'hidden',name:'Car',available:true,capabilities:[{units:'%',value:70},{units:'W',value:7200},{units:'kW',value:0},
      {units:'%',value:102},{units:'%',value:50,lastUpdated:new Date(now-H).toISOString()}]},
    {available:false,capabilities:[{units:'%',value:20}]}
  ]};
  const rows=v.channels(hub,now);assert.equal(rows.length,2);
  assert.equal(rows[1].value,7.2);assert.equal(JSON.stringify(rows).includes('hidden'),false);
  for(const h of [{session:''},{sample:true},{error:'offline'},{provider:'apple'}])assert.deepEqual(v.channels({...hub,...h},now),[]);
  assert.deepEqual(v.channels(hub,now+H),[]);
});
