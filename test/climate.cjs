'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {atmosphere,counts,windowState,flight,bindId}=require('../home/climate.js');
test('Local conditions preserve precipitation, wind and daylight, independently of previews',()=>{
 const wx={code:71,windKmh:12,precipitation:.2,daylight:false,cloud:.91};
 assert.deepEqual(atmosphere('local',wx),{kind:'snow',wind:12,precipitation:.2,daylight:false,cloud:.91});
 assert.equal(atmosphere('day',wx).kind,'clear');
 assert.equal(atmosphere('night').daylight,false);
 assert.equal(atmosphere('local',{code:61}).kind,'rain');
 assert.equal(atmosphere('local',{code:45}).kind,'fog');
 assert.equal(atmosphere('local',{code:3}).kind,'cloud');
 assert.equal(atmosphere('local',null).kind,'clear');
});
test('Patrol reports preserve unavailability and distinguish contact from presence',()=>{
 assert.equal(counts(null),null);
 assert.equal(counts({rows:[]}),null);
 const rows=[{kind:'window',value:null},{kind:'motion',value:true},{kind:'water',value:true},{kind:'door',value:false}];
 assert.deepEqual(counts({rows}),{total:4,active:1,unknown:1,attention:1});
 assert.notEqual(bindId(rows[1],rows),null);
 assert.equal(bindId(rows[1],[...rows,rows[1]]),null);
});
test('Fresh window readings require one matching switch and the right hub',()=>{
 const at='2026-03-21T14:30:00Z',t=Date.parse(at);
 const hub={at,session:'fixture',provider:'homey',hub:'A'};
 const link={channels:['front','rear'],hub:'A',provider:'homey'};
 const options=[{id:'front',d:{available:true},c:{id:'onoff',value:false}},{id:'rear',d:{available:true},c:{id:'onoff',value:true}}];
 assert.deepEqual(windowState(hub,link,options,t),[false,true]);
 assert.deepEqual(windowState({...hub,sample:true},link,options,t),[null,null]);
 assert.deepEqual(windowState(hub,link,options,t+90000),[null,null]);
 assert.deepEqual(windowState(hub,{...link,hub:'B'},options,t),[null,null]);
 assert.deepEqual(windowState(hub,link,[...options,options[0]],t),[null,true]);
});
test('The orbit holds each viewpoint before sliding to the next',()=>{
 for(let i=0;i<5;i++){
  assert.equal(flight(i,0),flight(i,3100));
  const dest=i===4?flight(0,0)+2*Math.PI:flight(i+1,0);
  assert(Math.abs(flight(i,6600)-dest)<1e-8);
  assert(flight(i,4800)>flight(i,3100)&&flight(i,4800)<dest);
 }
});
