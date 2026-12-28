'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const crypto=require('node:crypto').webcrypto;
function fixture(){
  const controls={},modals=[],downloads=[];
  const data={values:{solar:1320,siteLoad:3100,outdoor:18.3,batterySOC:75.2,gridNet:-550,garage:25,hotWater:52},at:new Date().toISOString()};
  const makeElement=()=>({isConnected:true,value:'',elements:{},querySelector:k=>controls[k]??=(makeElement()),reportValidity:()=>true});
  const env=vm.createContext({
    crypto,TextEncoder,TextDecoder,Blob,setTimeout:fn=>fn(),
    $:key=>controls[key],fetch:()=>assert.fail('No network calls'),
    esc:v=>String(v),action:()=>'',readings:()=>({samples:[data]}),imported:null,
    state:{household:true,deviceRooms:{device:'hidden-room'},weatherLocation:{name:'hidden-location'},name:'hidden-home'},
    hm:{provider:'homey',sample:false,session:crypto.randomUUID(),hub:'hidden-identifier',homeName:'hidden-home',devices:[{name:'hidden-device'}]},
    showModal(mode,title,html){
      for(const field of Object.values(controls))field.isConnected=false;
      modals.push({title,html});
      const form=controls['#rvViewForm']=makeElement();
      form.elements={pass:makeElement(),viewFile:makeElement()};
      if(html.includes('name="again"'))form.elements.again=makeElement();
      controls['[role=status]']=makeElement();controls['.primary']=makeElement();
      controls['#rvViewRead']=makeElement();controls['#rvViewEdit']=makeElement();
      const selection=controls['#rvSelections']=makeElement();
      selection.elements={audience:makeElement(),recipient:makeElement()};
      controls['#rvViewFields']=makeElement();
    },
    document:{createElement:()=>({click(){downloads.push(this)}})},
    URL:{createObjectURL:blob=>blob,revokeObjectURL(){}}
  });
  for(const name of ['vault','family'])vm.runInContext(fs.readFileSync(require.resolve('../home/'+name+'.js'),'utf8'),env);
  return {env,api:env.RavenFamily,data,controls,modals,downloads};
}
const selected=['sun','outside','storage','grid','solar','siteLoad','photo','location','deviceRooms','session'];
const submit=form=>form.onsubmit({preventDefault(){},stopPropagation(){}});
test('Family files contain only reviewed fields allowed by each role and never raw profile data',()=>{
  const {api,env}=fixture();
  const view=api.current();
  for(const [role,allowed] of Object.entries({restricted:['sun'],guest:['sun','outside'],family:['sun','outside','storage','grid'],custom:['sun','outside','storage','grid','solar']})){
    const packet=api.prepare(view,'Guest',role,selected);
    assert.deepEqual(Object.keys(packet.fields),allowed);
    assert.equal(packet.source,'recorded');
    assert.doesNotMatch(JSON.stringify(packet),/hidden-|siteLoad|deviceRooms|session|photo/);
    assert.ok(!JSON.stringify(packet).includes(env.hm.session));
  }
  assert.deepEqual(Object.keys(api.prepare(view,'Guest','custom',['grid']).fields),['grid']);
  assert.throws(()=>api.prepare(view,'Guest','restricted',['grid']));
  assert.throws(()=>api.prepare(view,'Guest','custom',[]));
});
test('Untrusted files reject bad values, invalid dates, unknown roles, role escalation and unexpected keys',()=>{
  const {api}=fixture();
  const v=api.prepare(api.current(),'Guest','guest',selected);
  for(const patch of [
    {role:'administrator'},{role:'__proto__'},{source:'apple'},{source:'toString'},{format:1},
    {at:'yesterday'},{at:Date.now()+3600000},{at:0},{for:'<img src=x>'},{for:' '},{for:'A'.repeat(41)},
    {fields:{}},{fields:[]},{fields:{outside:111}},{fields:{sun:'true'}},{fields:{grid:1}},{fields:{outdoor:18}},
    {fields:{sun:true,storage:90}},{fields:{name:'unknown'}},{fields:JSON.parse('{"__proto__":{}}')},
    {role:'family',fields:{storage:101}},{role:'family',fields:{grid:7}},
    {role:'custom',fields:{solar:-3}},{role:'custom',fields:{solar:NaN}},{photos:[]},{profile:{}}
  ])assert.throws(()=>api.validate({...v,...patch}));
});
test('Opening a view never imports settings. Wrong passphrases fail and guest summaries stay in their dialog',async()=>{
  const {env,api,controls,modals,downloads}=fixture();
  const before=JSON.stringify([env.state,env.hm]),secret=crypto.randomUUID();
  api.open();
  const selection=controls['#rvSelections'];
  selection.elements.audience.value='guest';selection.elements.recipient.value='Friend';
  selection.elements.audience.onchange();
  controls['#rvViewFields'].querySelectorAll=()=>[{value:'outside'}];
  await submit(selection);
  assert.match(modals.at(-1).title,/Review/);
  assert.equal(downloads.length,0);
  const review=controls['#rvViewForm'];
  review.elements.pass.value=secret;review.elements.again.value='mistyped';
  await submit(review);
  assert.equal(review.elements.pass.value,'');assert.equal(downloads.length,0);
  review.elements.pass.value=secret;review.elements.again.value=secret;
  await submit(review);
  assert.equal(downloads.length,1);
  assert.match(downloads[0].download,/^RAVEN-view-\d{4}-\d\d-\d\d\.ravenview$/);
  const file=downloads[0].href;file.name=downloads[0].download;
  assert.ok(!(await file.text()).includes('Friend'));
  env.hm={provider:'apple'};env.state={started:false};
  const recipient=JSON.stringify([env.state,env.hm]);
  assert.notEqual(recipient,before);
  api.read();
  const guest=controls['#rvViewForm'];
  guest.elements.viewFile.files=[file];guest.elements.pass.value=crypto.randomUUID();
  await submit(guest);
  assert.match(controls['[role=status]'].textContent,/Incorrect passphrase/);
  assert.equal(guest.elements.pass.value,'');
  guest.elements.pass.value=secret;await submit(guest);
  assert.equal(modals.at(-1).title,'Read-only summary');
  assert.match(modals.at(-1).html,/Friend.*Guest.*18 °C/);
  assert.doesNotMatch(modals.at(-1).html,/Solar|hidden-|battery/i);
  assert.equal(JSON.stringify([env.state,env.hm]),recipient);
});
test('Apple, disconnected, stale and empty sources cannot be exported. Demo and imported data are labeled',()=>{
  const {api,env,data}=fixture();
  env.hm.provider='apple';assert.equal(api.current(),null);
  env.hm.provider='homey';env.hm.error='paused';assert.equal(api.current(),null);
  env.hm.error='';data.at=new Date(Date.now()-100000).toISOString();assert.equal(api.current(),null);
  env.hm.sample=true;assert.equal(api.current().source,'sample');
  env.imported={source:'HomeKit'};assert.equal(api.current(),null);
  env.imported={source:'Meter history'};assert.equal(api.current().source,'file');
  data.values={solar:0,gridNet:0,outdoor:null,batterySOC:null};
  assert.equal(api.current().fields.sun,false);
  assert.equal(api.current().fields.grid,0);
  data.values={};assert.equal(api.current(),null);
});
test('A closed viewer cannot reopen after a delayed file read, and oversized files are rejected before processing',async()=>{
  const {env,api,controls,modals}=fixture();
  const packet=api.prepare(api.current(),'Guest','guest',['outside']);
  let count=0;
  const pending=Promise.withResolvers();
  env.RavenVault={unseal:async()=>packet};
  api.read();
  const viewer=controls['#rvViewForm'];
  const file={name:'example.ravenview',size:8193,arrayBuffer(){count++;return pending.promise}};
  viewer.elements.viewFile.files=[file];viewer.elements.pass.value=crypto.randomUUID();
  await submit(viewer);
  assert.equal(count,0);
  assert.match(controls['[role=status]'].textContent,/8 KB/);
  file.size=200;viewer.elements.pass.value=crypto.randomUUID();
  const delayed=submit(viewer);
  viewer.isConnected=false;
  pending.resolve(new ArrayBuffer(200));
  await delayed;
  assert.equal(count,1);
  assert.equal(modals.length,1);
});

