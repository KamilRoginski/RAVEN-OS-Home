'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const care=require('../home/caretaker.js');
const item={kind:'equipment',name:'Air filter',baseline:'2024-01-31',interval:1};
const base=Date.parse('2026-03-01T00:00:00Z');
const command={metric:'solar',direction:'above',limit:2000,minutes:10,task:'charge'};
const sample=(minutes,solar=3000)=>({at:new Date(base+minutes*60000).toISOString(),values:{solar}});
test('Calendar reminders clamp leap years and end-of-month intervals',()=>{
  assert.equal(care.dueDate(item).day,'2024-02-29');
  assert.equal(care.dueDate({...item,baseline:'2024-02-29',interval:12}).day,'2025-02-28');
  assert.equal(care.dueDate({...item,baseline:'2026-02-30'}),null);
  assert.equal(care.dueDate({...item,interval:0}),null);
});
test('Earlier use-based maintenance date wins and impossible runtime values are ignored',()=>{
  const r={...item,hours:60,observed:'2024-02-10',limit:120};
  assert.deepEqual(care.dueDate(r),{day:'2024-02-20',basis:'estimated from runtime'});
  assert.equal(care.dueDate({...r,hours:400}).day,'2024-02-29');
  assert.equal(care.dueDate({...r,observed:'2024-01-20'}).day,'2024-02-29');
});
test('Checks flag offline devices and service due dates, excluding unknowns and expirations',()=>{
  const c=care.clean({records:[{...item,warranty:'2024-03-01'}]});
  const dates=care.agenda(c,'2024-02-29');
  assert.equal(dates.length,2);
  assert.deepEqual(care.checks([{available:true},{available:false},{}],dates),{score:33,total:3,overdue:1,offline:1});
  assert.equal(care.checks([],[]).score,null);
});
test('Records, routines and briefing preferences are bounded and allowlisted',()=>{
  const result=care.clean({records:[{...item,name:'  air\u0000filter',other:123,serial:'s'.repeat(100)},null,{}],
    rules:[command,{...command,task:'open'},{...command,direction:'unknown'},{...command,limit:NaN}],morning:['health','key','health']});
  assert.equal(result.records.length,1);assert.equal(result.records[0].name,'air filter');
  assert.equal(result.records[0].serial.length,80);assert.ok(!('other' in result.records[0]));
  assert.deepEqual(result.rules,[command]);assert.deepEqual(result.morning,['health']);
  assert.equal(care.clean({records:Array(120).fill(item)}).records.length,100);
});
test('Simulator counts one firing per uninterrupted threshold interval and never mutates readings',()=>{
  const rows=[sample(0),sample(5),sample(10),sample(15),sample(20,2000),sample(25),sample(35)];
  const before=JSON.stringify(rows);
  const x=care.simulate(command,rows);
  assert.equal(x.count,2);assert.deepEqual(x.times,[base+600000,base+2100000]);assert.equal(JSON.stringify(rows),before);
  for(const change of [{gap:true},{stale:true},{values:{}},{source:'another'}])
    assert.equal(care.simulate(command,[sample(0),{...sample(5),...change},sample(10)]).count,0);
  assert.equal(care.simulate(command,[sample(0),sample(11)]).count,0);
  assert.equal(care.simulate({...command,metric:'batterySOC',limit:120},rows),null);
  assert.equal(care.simulate({...command,task:'run hardware'},rows),null);
});
test('Optional summaries decline unavailable engines and do not start downloads',async()=>{
  let created=false;
  for(const state of ['unavailable','downloading','downloadable']){
    const engine={availability:async()=>state,create:async()=>{created=true}};
    assert.equal(await care.summarize(engine,'facts',new AbortController().signal),null);
  }
  assert.equal(created,false);
});
test('Summary only uses selected aggregate data and frees the local model on success and failure',async()=>{
  const c=care.clean({morning:['plan','service','health']});
  const facts=care.briefing(c,'morning',{plan:'Location label',service:'Personal record',generic:'Maintenance count',fuel:'Fuel reminder',health:'Hub status'},false);
  assert.doesNotMatch(facts,/Location label|Personal record/);
  let destroyed=0,received='';
  const engine={availability:async()=>'available',create:async()=>({
    prompt:async q=>{received=q;if(destroyed)throw Error('interrupt');return 'Local test'},
    destroy(){destroyed++}
  })};
  assert.equal(await care.summarize(engine,facts,new AbortController().signal),'Local test');
  assert.match(received,/Maintenance count/);
  assert.equal(await care.summarize(engine,facts,new AbortController().signal),null);
  assert.equal(destroyed,2);
});
test('Local files accept recognized binary headers only for the selected content type',()=>{
  const pdf=Buffer.from('%PDF-1.6');
  assert.equal(care.allowedFile('application/pdf',pdf),true);
  assert.equal(care.allowedFile('image/jpeg',pdf),false);
  assert.equal(care.allowedFile('text/html',pdf),false);
  assert.equal(care.allowedFile('image/svg+xml',Buffer.from('<svg></svg>')),false);
  assert.equal(care.allowedFile('image/png',Buffer.from([137,80,78,71,13,10,26,10])),true);
});
test('Cleanup is scoped to the current home and never touches other profiles',async()=>{
  const names=[];
  const context={RavenSuite:{key:s=>'current:'+s},indexedDB:{deleteDatabase(name){
    names.push(name);const req={};queueMicrotask(()=>req.onsuccess());return req;
  }}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../home/caretaker.js'),'utf8'),context);
  await context.RavenCaretaker.eraseFiles();
  assert.deepEqual(names,['current:care-files']);
});
test('Ask RAVEN can distinguish local maintenance and warranty dates from a control request',()=>{
  const context={state:{household:true,caretaker:{records:[{...item,warranty:'2030-01-01'}]}},imported:null,hm:{},
    readings:()=>({samples:[]}),Intl};
  vm.runInNewContext(fs.readFileSync(require.resolve('../home/caretaker.js'),'utf8'),context);
  assert.match(context.RavenCaretaker.answer('What needs maintenance?'),/Air filter/);
  assert.match(context.RavenCaretaker.answer('Show warranties'),/2030-01-01/);
  assert.match(context.RavenCaretaker.answer('Morning briefing'),/Live device checks unavailable/);
  assert.equal(context.RavenCaretaker.answer('Start maintenance'),null);
});
