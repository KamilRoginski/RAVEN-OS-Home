'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {patch,track,price}=require('../home/lens.js');
test('camera marker follows a translated detail and rejects blank patches',()=>{
 const data=shift=>Uint8ClampedArray.from({length:40*40*4},(_,i)=>((i>>2)%40-shift)*((i/160)|0)*53%255);
 const t=patch(data(0),40,40,18,18);
 assert.deepEqual(track(data(4),40,40,18,18,t),[22,18]);
 assert.equal(track(data(0),40,40,18,18,t.map(()=>0)),null);
 assert.equal(patch(data(0),40,40,2,2),null);
});
test('hourly cost needs both current watts and a buy rate',()=>{
 assert.equal(price(2500,.2),.5);assert.equal(price(200,null),null);assert.equal(price(-200,.2),null);
});
