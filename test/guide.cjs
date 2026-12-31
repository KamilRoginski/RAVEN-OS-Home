'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {findings,watts}=require('../home/guide.js');
const t=Date.parse('2026-03-21T14:30:00Z');
const at=offset=>new Date(t+offset).toISOString();
test('Field guide separates grid direction, solar changes and usage changes',()=>{
 const row={at:at(30000),values:{solar:700,gridNet:200,siteLoad:900}};
 const prev={at:at(0),values:{solar:900,gridNet:-100,siteLoad:800}};
 const list=findings(row,prev);
 assert.match(list[0].title,/Buying 200 W/);
 assert.match(list[0].body,/rose by 300 W/);
 assert.match(list[0].body,/Solar output fell by 200 W/);
 assert.match(list[0].body,/Usage rose by 100 W/);
 assert.doesNotMatch(findings(row,{...prev,at:at(-90000)})[0].body,/rose by/);
 assert.match(findings(prev)[0].title,/Sending 100 W out/);
});
test('Unknown data becomes a setup tour, not a fictional live reading',()=>{
 assert.match(findings()[0].title,/meter/);
 assert.equal(findings({values:{gridNet:0}})[0].title,'No grid exchange');
 assert.equal(findings({values:{garage:400,siteLoad:200}})[0].point,'garage');
 assert.equal(watts(-1280),'1.28 kW');
});
test('Real sensor signals refer to the home, never a fabricated position',()=>{
 const row={values:{batterySOC:68}};
 const list=findings(row,{},[{name:'Entry',kind:'door',value:true},{name:'Kitchen',kind:'motion',value:null}]);
 assert.equal(list[0].role,'watch');
 assert.match(list[0].body,/unmapped/);
 assert.doesNotMatch(list[0].body,/Kitchen/);
 assert.equal(list[1].point,'battery');
 assert.doesNotMatch(list[1].body,/discharging/);
});
