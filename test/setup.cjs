'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const vm=require('node:vm');
const fs=require('node:fs');
const {createBridge,discoveryPacket,announcedHub,localSource}=require('../homey.cjs');

function answer(provider,id,ttl=40){
  const question=discoveryPacket(provider,id);
  question.writeUInt16BE(0x8400,2);
  question.writeUInt16BE(1,6);
  // One PTR answer, with both names compressed against the question.
  return Buffer.concat([question,Buffer.from([192,12,0,12,0,1,0,0,0,ttl,0,6,3,68,101,110,192,12])]);
}
test('Only a matching service announcement on a directly attached private network is suggested',()=>{
  const interfaces=[{family:'IPv4',address:'192.168.9.14',netmask:'255.255.255.0',internal:false}];
  assert.ok(localSource('192.168.9.19',interfaces));
  for(const a of ['192.168.8.15','8.8.8.8','127.0.0.1','::1'])assert.equal(localSource(a,interfaces),false);
  for(const provider of ['homey','assistant']){
    const q=discoveryPacket(provider,314);
    assert.equal(q.readUInt16BE(4),1);
    assert.equal(q.readUInt16BE(q.length-4),12);
    const packet=answer(provider,314);
    assert.equal(announcedHub(packet,provider,314),true);
    assert.equal(announcedHub(packet,provider,315),false);
    assert.equal(announcedHub(packet,provider==='homey'?'assistant':'homey',314),false);
    assert.equal(announcedHub(answer(provider,314,0),provider,314),false);
    for(let i=0;i<packet.length;i++)assert.equal(announcedHub(packet.subarray(0,i),provider,314),false);
    packet[packet.length-1]=packet.length-2;
    assert.equal(announcedHub(packet,provider,314),false);
  }
});
test('Discovery is explicit, origin checked, rate limited and never sends or returns credentials',async()=>{
  let now=0;
  const calls=[];
  const bridge=createBridge({now:()=>now,fetchDevices:async()=>assert.fail('Unrequested hub access'),discover:async provider=>{
    calls.push(provider);
    return ['192.168.0.10','192.168.0.10','10.1.1.3','127.0.0.1','example.org'];
  }});
  async function find(body,headers={},method='POST'){
    const req=Readable.from([Buffer.from(JSON.stringify(body))]);
    req.method=method;req.url='/homey/discover';
    req.headers={host:'127.0.0.1:8792',origin:'http://127.0.0.1:8792','content-type':'application/json',...headers};
    let status,data;
    await bridge(req,{writeHead(s,h){status=s;assert.equal(h['Cache-Control'],'no-store')},end(raw){data=JSON.parse(raw)}});
    return {status,data};
  }
  const input={provider:'homey'};
  assert.equal((await find(input,{origin:'https://outside.invalid'})).status,403);
  assert.equal((await find(input,{},'GET')).status,405);
  assert.equal((await find(input,{'x-raven-session':'wrong'})).status,400);
  for(const body of [{},{provider:'__proto__'},{provider:'other'},{...input,address:'10.0.0.1'},{...input,key:'extra'}]){
    assert.equal((await find(body)).status,400);
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(await find(input),{status:200,data:{provider:'homey',addresses:['192.168.0.10','10.1.1.3']}});
  assert.equal((await find(input)).status,429);
  now=5000;
  assert.equal((await find(input)).status,200);
  assert.equal((await find({provider:'assistant'})).status,200);
  assert.deepEqual(calls,['homey','homey','assistant']);
});

function ui(){
  const context=vm.createContext({
    location:{origin:'http://127.0.0.1:8793'},finite:Number.isFinite,
    mode:'',page:'devices',document:{hidden:false},state:{bindings:{}},imported:null,
    action:(id,label)=>label,icon:()=>'',render(){},toast(){},closeModal(){},navigate(){}
  });
  const run=script=>vm.runInContext(script,context);
  for(const name of ['model','autolink','homey-ui']){
    if(name==='homey-ui')context.model=context.ObservatoryModel;
    run(fs.readFileSync(require.resolve('../home/'+name+'.js'),'utf8'));
  }
  return {context,run};
}

test('Room suggestions are conservative and duplicate IDs cannot overwrite readings',()=>{
  const {context,run}=ui();
  const d={id:'a',name:'Kitchen plug',capabilities:[{id:'watts',value:42}]};
  assert.equal(context.hmRoomSuggestion(d),'Kitchen');
  assert.equal(context.hmRoomSuggestion({...d,name:'Kitchen to garage'}),'');
  assert.equal(context.hmRoomSuggestion({...d,name:'Küche'}),'Kitchen');
  assert.equal(context.hmRoomSuggestion({...d,name:'Power'}),'');
  const b={...d,id:'b'};
  assert.equal(context.hmInventory([d,b]).devices.length,2);
  assert.equal(context.hmInventory([d,d]).devices.length,1);
  const mismatch=context.hmInventory([d,b,{...d,name:'Bedroom'}]);
  assert.equal(mismatch.conflicts,1);
  assert.equal(mismatch.devices.length,1);
  assert.equal(mismatch.devices[0].id,'b');
  assert.equal(context.hmInventory([{...d,capabilities:[d.capabilities[0],d.capabilities[0]]}]).devices.length,0);
  run("state.deviceRooms={one:[['a','Office']]};hm.hub='one'");
  assert.equal(context.hmRooms().get('a'),'Office');
  run("hm.hub='two'");
  assert.equal(context.hmRooms().size,0);
  run("hm.hub='one';hm.sample=true");
  assert.equal(context.hmRooms().size,0);
});

test('Retry recovers in-session history, honors backoff, and stops after authorization fails',async()=>{
  const {context,run}=ui();
  const log=[];
  const data={hub:'demo',provider:'homey',at:new Date(Date.now()-30000).toISOString(),devices:[
    {id:'meter',name:'Solar generation',available:true,capabilities:[{id:'measure_power',units:'W',value:5}]}
  ]};
  let code=0;
  context.request=async operation=>{
    log.push(operation);
    if(operation==='disconnect')return {};
    if(code)throw Object.assign(Error('Unavailable'),{status:code});
    return data;
  };
  run("hmPost=request;hm.hub='demo';hm.session='in-memory'");
  await run('hmPoll()');
  assert.equal(run('hm.samples.length'),1);
  code=502;
  await run('hmPoll()');
  assert.equal(run('hm.samples.length'),0);
  assert.equal(run('hm.devices.length'),0);
  await run('hmPoll()');
  assert.deepEqual(log,['read','read']);
  assert.equal(context.hmRetryMs(1),30000);
  assert.equal(context.hmRetryMs(2),60000);
  assert.equal(context.hmRetryMs(12),300000);
  code=0;
  data.at=new Date(Date.now()+30000).toISOString();
  await run('hmPoll(true)');
  assert.equal(run('hm.samples.length'),3);
  assert.equal(run('hm.samples[1].values.solar'),null);
  assert.equal(run('hm.samples[2].values.solar'),5);
  assert.equal(run('hm.retryAt'),0);
  code=403;
  await run('hmPoll()');await run('hmPoll(true)');
  assert.equal(run('hm.session'),'');
  assert.deepEqual(log,['read','read','read','read','disconnect']);
  assert.equal(run('hm.samples.length'),0);
});
test('QR guidance identifies format only and never echoes, opens or saves payload text',()=>{
  const {context}=ui();
  const code='MT:'+'A'.repeat(19);
  assert.match(context.hmQRType([{rawValue:code}]),/Matter format/);
  assert.ok(!context.hmQRType([{rawValue:code}]).includes(code));
  assert.doesNotMatch(context.hmQRType([{rawValue:'https://outside.invalid'}]),/outside|Matter format/);
  assert.doesNotMatch(context.hmQRType([{rawValue:code},{rawValue:code}]),/Matter format/);
  assert.equal(context.hmPairAssist('matter'),'');
});
test('Discovery prompts before choosing an announced address and clears stale credentials',async()=>{
  const {context,run}=ui();
  const fields={address:{value:'192.168.3.15'},secret:{value:'old',focus(){}}};
  const form={elements:fields,isConnected:true,querySelector:()=>({})};
  const choices=[],status={},button={};
  const lookup={'#hmConnect':form,'#hmFound':status,'[data-action="hm:discover"]':button,
    '#hmResults':{append(item){choices.push(item)},replaceChildren(){choices.length=0}}};
  context.$=s=>lookup[s];
  context.document.createElement=()=>({});
  const calls=[];
  context.request=async(operation,body,session)=>{
    calls.push([operation,JSON.stringify(body),session]);
    return {provider:'homey',addresses:['172.16.0.7','bad-address','127.0.0.1']};
  };
  await run('hmPost=request;hmHandle("discover")');
  assert.deepEqual(calls,[['discover','{"provider":"homey"}','']]);
  assert.equal(choices.length,1);
  assert.equal(fields.address.value,'192.168.3.15');
  assert.match(status.textContent,/Verify/);
  choices[0].onclick();
  assert.equal(fields.address.value,'172.16.0.7');
  assert.equal(fields.secret.value,'');
  assert.equal(calls.length,1);
});
test('An accidental duplicate sensor assignment is rejected without replacing the prior meter choices',async()=>{
  const {context,run}=ui();
  const messages=[];
  context.toast=m=>messages.push(m);
  context.FormData=class{get(k){return ['solar','siteLoad'].includes(k)?'same':''}has(){return false}};
  context.form={id:'hmMap',elements:{siteLoad:{focus(){}}}};
  run("hm.sample=true;hm.bindings={solar:{id:'before',reverse:false}}");
  await run('hmSubmit(form)');
  assert.equal(messages.length,1);
  assert.match(messages[0],/already assigned/);
  assert.equal(run('hm.bindings.solar.id'),'before');
  assert.equal(run('hm.bindings.siteLoad'),undefined);
});

