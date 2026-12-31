'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {topic,analyze,distinct,windowFor}=require('../home/intelligence.js');
const hour=new Date(2026,1,1,12).getTime(),row=(t,w)=>({at:new Date(t).toISOString(),values:{gridNet:w,solar:900,siteLoad:2000}});
const samples=[row(hour-3600000,9000),row(hour,1200),row(hour+50000,-1400)];
test('the assistant cites the record for the requested interval and direction',()=>{
 assert.equal(topic('why am I buying power at noon?'),'Balance');
 assert.equal(analyze(samples,'import at noon',hour).row.values.gridNet,1200);
 assert.equal(analyze(samples,'selling at 12 pm',hour).row.values.gridNet,-1400);
 assert.match(analyze(samples,'at noon',hour).reason,/1.10 kW/);
 assert.equal(analyze(samples,'yesterday',hour).row,undefined);
 assert.equal(windowFor('at 14 pm',hour),null);
 assert.equal(distinct(samples,[row(hour,700)])[1].values.gridNet,700);
});
test('tool routing stays specific and leaves standard commands alone',()=>{
 assert.equal(topic('what if we lose grid power in an outage'),'Blackout');
 assert.equal(topic('patrol the house'),'Climate');
 assert.equal(topic('show the pergola proposal'),'Renovate');
 assert.equal(topic('what is my vehicle range'),'Vehicles');
 assert.equal(topic('temperature in my kitchen'),null);
});
