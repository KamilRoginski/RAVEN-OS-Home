'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {timeline,context,conditions,day,chart}=require('../home/replay.js');
const t=Date.parse('2026-03-21T14:30:00Z');
const at=offset=>new Date(t+offset).toISOString();
const reading=(offset,n)=>({at:at(offset),values:{solar:n}});
test('Replay overlays the local session by timestamp and shows missed polls',()=>{
 const rows=timeline([reading(0,100),reading(30000,200)],[reading(30000,250),reading(120000,400)]);
 assert.deepEqual(rows.map(r=>r.values.solar),[100,250,undefined,400]);
 assert.equal(rows[2].gap,true);
 assert.equal(rows[2].time,t+30001);
 assert.match(chart(rows),/#fa8a7a/);
});
test('Replay keeps a restart gap and never invents missing power',()=>{
 const rows=timeline([reading(0,100),{at:at(1),gap:true,values:{}},reading(7000,0)],[]);
 assert.equal(rows[1].gap,true);assert.equal(rows[2].values.solar,0);
 assert.equal(rows[2].values.gridNet,undefined);
 assert.equal(timeline([], [reading(1,Infinity)])[0].gap,true);
 assert.equal(timeline([], [{at:'bad'}]).length,0);
});
test('Session context records sensor transitions and declines stale weather',()=>{
 const h={at:at(0),watch:[{kind:'door',id:'s',channel:'one',name:'Side',value:false}]};
 const a=context(h,{at:t-3600001});
 assert.equal(a.frame.weather,null);assert.deepEqual(a.frame.sensors.changes,[]);
 h.watch[0].value=true;
 const b=context(h,{at:t,code:75},a.seen);
 assert.deepEqual(b.frame.sensors.changes,['Side · open']);
 assert.equal(conditions(b.frame.weather).kind,'snow');
 assert.equal(conditions({code:61}).kind,'rain');
 assert.equal(conditions({code:45}).kind,'fog');
 assert.equal(conditions({code:2}).kind,'cloud');
 const rows=timeline([], [{at:h.at,values:{}}],new Map([[t,b.frame]]));
 assert(!rows[0].gap);assert.equal(rows[0].frame.sensors.active,1);
});
test('Five minute series, midnight and daylight changes keep local calendar dates',()=>{
 assert.equal(timeline([], [reading(0,0),reading(300000,2)],null,600000).length,2);
 const midnight=new Date(2026,2,29).getTime();
 assert.notEqual(day(midnight),day(midnight-1));
 assert.equal(day(midnight),day(midnight+3600000));
});
