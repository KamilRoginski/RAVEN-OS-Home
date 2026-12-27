'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const start=Date.UTC(2026,0,9,10);
const stamp=ms=>new Date(ms).toISOString();
function make(){
  const env=vm.createContext({
    location:{origin:'http://127.0.0.1:8793'},AbortSignal,finite:Number.isFinite,
    Date:class extends Date{static now(){return start}},
    fetch:()=>assert.fail('The advisor must remain local')
  });
  const run=source=>vm.runInContext(source,env);
  for(const name of ['model','commands','data','autolink','homey-ui','insights','advisor']){
    run(fs.readFileSync(require.resolve('../home/'+name+'.js'),'utf8'));
  }
  const cap=(id,units,value,lastUpdated=stamp(start))=>({id,title:id,units,value,lastUpdated});
  const device=(id,name,...capabilities)=>({id,name,capabilities,available:true});
  const power=n=>cap('measure_power','W',n);
  env.devices=[
    device('a','Kitchen kettle',power(550)),
    device('b','Office heater',cap('measure_power','kW',1.1)),
    device('c','Home battery',cap('measure_battery','%',68),power(750)),
    device('d','Grid meter',power(9200)),
    device('e','Kitchen sensor',cap('measure_battery','%',9)),
    {...device('f','Garage plug',power(825)),available:false},
    device('g','Basement switch',cap('measure_power','W',887,stamp(start-20*60000))),
    device('h','Whole house',power(2700)),
    device('i','Solar inverter',power(7000)),
    device('j','Kitchen kettle',power(550)),
    device('k','Bedroom plug',cap('measure_power','W',999,null)),
    device('m','Dual socket',power(650),cap('measure_power.2','W',654))
  ];
  env.samples=Array.from({length:25},(_,i)=>({at:stamp(start+(i-24)*300000),
    values:{siteLoad:1000+1000*i/24,solar:500,gridNet:1000}}));
  run("state.household=true;state.tariff={currency:'EUR',buy:.3,sell:.1};hm.devices=devices;hm.hub='hub';hm.session='tab';hm.at=samples.at(-1).at;hm.samples=samples;");
  return {env,run,...env.RavenAdvisor};
}
test('Only fresh, individual appliance channels can rank. Home totals, stale plugs and ambiguous channels stay out',()=>{
  const {answer}=make();
  const reply=answer('Raven, what is using the most electricity?');
  assert.match(reply,/Office heater 1.1 kW.*Kitchen kettle 550 W/);
  assert.doesNotMatch(reply,/Grid meter|Whole house|Home battery|Garage plug|Basement switch|Solar inverter|Bedroom plug|Dual socket/);
  assert.match(reply,/did not add/);
  assert.equal(reply.match(/Kitchen kettle/g).length,1);
  assert.match(answer('Top consumers'),/Office heater/);
});
test('Device queries use edited rooms. Follow-ups are invalidated across sessions, files and previews',()=>{
  const {answer,reset,run}=make();
  run("state.deviceRooms={hub:[['e','Pantry']]}");
  assert.match(answer('Show the pantry'),/Kitchen sensor/);
  assert.match(answer('Any low batteries?'),/Kitchen sensor.*9%/);
  assert.match(answer('How about the office heater?'),/1.1 kW/);
  assert.match(answer('Is it working?'),/Office heater/);
  run("hm.session='second'");
  assert.equal(answer('Is it working?'),null);
  answer('Office heater');reset();
  assert.equal(answer('What about it?'),null);
  answer('Office heater');run('hm.samples=[...hm.samples]');
  assert.equal(answer('Is it working?'),null);
  answer('Office heater');run('hm.sample=true');
  assert.equal(answer('What about it?'),null);
  answer('Office heater');run('imported={samples}');
  assert.match(answer('Device health'),/Imported files/);
  assert.equal(answer('Is it working?'),null);
});
test('Feedback distinguishes unavailable, outdated, simulated and disconnected sources',()=>{
  const {answer,run}=make();
  assert.match(answer('What is offline?'),/Garage plug offline.*Basement switch \(outdated\).*Bedroom plug \(time unknown\)/);
  assert.match(answer('Which batteries are low?'),/Kitchen sensor 9%/);
  run("hm.at='2025-11-18T21:15:00Z'");
  assert.match(answer('Top consumers'),/out of date/);
  run("hm.error='Offline'");
  assert.match(answer('Device health'),/disconnected/);
  run("hm.error='';hm.at=samples.at(-1).at;hm.sample=true");
  assert.match(answer('Device health'),/^Sample home/);
});
test('Cost and use comparisons handle interpolation, insufficient history, missing tariffs and gaps',()=>{
  const {answer,run}=make();
  assert.match(answer('Compare energy usage over the last hour'),/1\.75 kWh.*1\.25 kWh.*40% higher/);
  assert.match(answer('Cost last hour'),/EUR 0\.30 cost.*60 of 60 minutes.*fixed fees/);
  assert.match(answer('My bill last month'),/rolling periods/);
  run('hm.samples=samples.slice(0,20)');
  assert.match(answer('Cost last hour'),/out of date/);
  run('hm.samples=samples');
  run('samples[9].values.siteLoad=null');
  assert.match(answer('Compare usage'),/without gaps/);
  run('imported={samples};hm.error="down";state.tariff=null');
  assert.match(answer('What did electricity cost?'),/^Imported readings.*Set import/);
  run("state.tariff={currency:'EUR',buy:.3,sell:.1};imported={samples:samples.slice(-1)}");
  assert.match(answer('Cost last hour'),/at least two/);
});
test('Trip and recent activity stay read-only. Navigation, legacy actions and unrecognized words fall through',()=>{
  const {env,answer,run,prompts}=make();
  run("state.log=[{title:'Opened dashboard',at:Date.now()-4000}]");
  const before=run('JSON.stringify({state,hm})');
  assert.match(answer('Prepare my house for our vacation'),/doors.*no changes/);
  assert.match(answer('What happened while I was away?'),/Opened dashboard/);
  assert.equal(answer('Show me energy'),null);
  assert.equal(answer('Show devices'),null);
  assert.equal(answer('Set heating to 19'),null);
  assert.equal(answer('Unlock the front door'),null);
  assert.equal(answer('nonsense'),null);
  env.RavenPlanner={summary:()=> 'Estimates need more data.'};
  assert.equal(answer('Solar forecast?'),'Estimates need more data.');
  assert.ok(prompts().every(t=>!/[<>:]/.test(t)));
  assert.equal(run('JSON.stringify({state,hm})'),before);
});
test('Setup guidance describes the local connection path without trying to pair or requesting credentials',()=>{
  const {answer,run,prompts}=make();
  run("hm=hmBlank()");
  assert.ok(prompts().includes('Connect hardware'));
  assert.match(answer('Connect hardware'),/Find nearby.*Never paste/);
  assert.match(answer('How do I pair Matter?'),/hub app/);
  assert.equal(run('hm.session'),'');
});

