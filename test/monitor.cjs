'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {project,transition,relevant,fresh,status}=require('../home/monitor.js');

test('Homey projection contains only authorized binary channels, hides unrelated attributes and rejects duplicates',()=>{
  const data={
    d:{name:'Front',class:'door',capabilitiesObj:{alarm_contact:{value:true},alarm_motion:{value:false},onoff:{value:true},locked:{value:false},measure_power:{value:26},camera:{value:'hidden'}}},
    w:{name:'Rear',class:'window',available:false,capabilitiesObj:{'alarm_contact.glass':{value:false}}},
    m:{name:'Air',capabilitiesObj:{alarm_water:{value:1}}},
    a:{name:'hidden',capabilitiesObj:{locked:{value:true},alarm_smoke:{value:true}}}
  };
  const rows=project(data,'homey');
  assert.deepEqual(rows.map(row=>[row.kind,row.value]),[['door',true],['motion',false],['window',null],['water',null]]);
  assert.doesNotMatch(JSON.stringify(rows),/hidden|locked|onoff|camera|power/);
  assert.deepEqual(project(data,'apple'),[]);
  data.repeat={...data.d,id:'d'};
  assert.equal(project(data,'homey').find(r=>r.id==='d').value,null);
});
test('Home Assistant includes only allowlisted binary states, with unknown distinctly unavailable',()=>{
  const item=(id,kind,state='off')=>({entity_id:id,state,attributes:{device_class:kind,friendly_name:'Reading',latitude:25,other:'hidden'}});
  const data=[item('binary_sensor.glass','window','on'),item('binary_sensor.wet','moisture','unavailable'),
    item('binary_sensor.hall','occupancy'),item('binary_sensor.stove','running'),item('lock.front','door'),
    item('person.home','occupancy'),item('camera.front','motion'),item('sensor.front','door'),item('binary_sensor.unknown','__proto__')];
  const rows=project(data,'assistant');
  assert.deepEqual(rows.map(status),['Open','Unavailable','No presence signal']);
  assert.doesNotMatch(JSON.stringify(rows),/hidden|latitude|camera|running|lock|person/);
});
test('first reading establishes a baseline, repeated states only update on an actual change',()=>{
  const contact={kind:'door',id:'a',channel:'door',value:false,name:'Door'};
  const a=transition(new Map(),[contact],'t0');
  assert.deepEqual(a.events,[]);
  const b=transition(a.next,[contact],'t1');
  assert.equal([...b.next.values()][0].since,'t0');assert.equal(b.events.length,0);
  const c=transition(b.next,[{...contact,value:true}],'t2');
  assert.equal(c.events.length,1);assert.equal(c.events[0].at,'t2');
  assert.equal(status(c.events[0]),'Open');
  const gone=transition(c.next,[],'t3');
  assert.equal(status(gone.events[0]),'Unavailable');
  assert.equal(relevant(gone.events,true).length,0);
});
test('vacation only adds motion and presence to opening and water alerts',()=>{
  const events=['door','window','contact','water','moisture','motion','occupancy'].map(kind=>({kind,value:true}));
  events.push({kind:'door',value:false},{kind:'motion',value:null});
  assert.equal(relevant(events,false).length,5);
  assert.equal(relevant(events,true).length,7);
});
test('disconnected, failed, stale and sample data cannot be presented as current',()=>{
  const at=new Date().toISOString();
  const live={at,session:'fixture'};
  assert(fresh(live));
  for(const override of [{session:''},{sample:true},{error:'offline'},{at:'invalid'}])assert(!fresh({...live,...override}));
  assert(!fresh(live,Date.parse(at)+90000));
});
test('sensor changes stay in this session and never notify before the user opts in',async()=>{
  const storage=new Map(),events={},notices=[];
  const now=Date.now()-4000;
  const sensor={name:'Upper floor',kind:'door',id:'z',channel:'alarm_contact',value:false};
  const hm={session:'test',provider:'homey',at:new Date(now).toISOString(),watch:[sensor]};
  const env={hm,mode:'monitorDialog',profileStore:'fixture',stamp:String,document:{addEventListener:(type,fn)=>{events[type]=fn}},
    window:{addEventListener(){}},setInterval(){},$:()=>null,problem:assert.fail,closeModal(){},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    Notification:class {static permission='granted';constructor(title,data){notices.push(data)}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../home/monitor.js'),'utf8'),env);
  const snapshot=(n,value)=>{hm.at=new Date(now+n*1000).toISOString();sensor.value=value;env.RavenMonitor.observe(hm)};
  snapshot(0,false);snapshot(1,true);
  assert.equal(notices.length,0);
  events.click({target:{closest:()=>({dataset:{monitor:'alerts'}})}});
  snapshot(2,false);snapshot(3,true);
  assert.equal(notices.length,1);assert.doesNotMatch(notices[0].body,/Upper floor|alarm_contact|door/);
  assert.equal(storage.size,0);
  env.RavenMonitor.stop();
  snapshot(4,false);snapshot(5,true);
  assert.equal(notices.length,1);
});
