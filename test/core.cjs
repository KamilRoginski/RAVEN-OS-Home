const assert = require('node:assert/strict');
const test = require('node:test');
require('../home/commands.js');
require('../home/model.js');
const { validate, houseLoad, latest, pathSegments } = globalThis.ObservatoryModel;
const cmd = globalThis.ravenCommand;
test('spoken navigation, questions and commands',()=>{
  assert.deepEqual(cmd('Raven, show me the house from above'), {type:'page',page:'overview'});
  assert.deepEqual(cmd('Show me energy'),{type:'page',page:'energy'});
  assert.deepEqual(cmd('Give me a briefing'),{type:'query',topic:'briefing'});
  assert.deepEqual(cmd('Open the garage door'),{type:'set',key:'gate',value:true});
  assert.deepEqual(cmd('Turn on exterior lights'),{type:'set',key:'lights',value:true});
  assert.deepEqual(cmd('Set heating to 21.5°C'),{type:'set',key:'target',value:21.5});
  assert.deepEqual(cmd('Switch to away mode'),{type:'scene',scene:'away'});
});
test('ambiguous and out-of-range commands cannot change state',()=>{
  for (const phrase of ['Is the garage door open?', 'Do not unlock the door', 'Set heating to 45', 'Unlock the door and open the garage', 'Set temperature to -19', 'Turn the heat off?']){
    assert.ok(!['scene','set'].includes(cmd(phrase).type),phrase);
  }
});
const row=(minute,values)=>({at:new Date(Date.UTC(2025,0,1,1,minute)).toISOString(),values});
const parse=(...samples)=>validate({schemaVersion:1,samples});
test('measurements are sorted and unknown data is preserved',()=>{
  const a=row(0,{solar:null,siteLoad:2250,garage:500}),b=row(5,{batterySOC:70,gridNet:-1250});
  assert.equal(latest(parse(b,a)).values.gridNet,-1250);
  assert.equal(houseLoad(a.values),1750);
  assert.equal(houseLoad(b.values),null);
  assert.equal(parse(a).samples[0].values.solar,null);
  assert.throws(()=>parse(a,a));
  assert.throws(()=>parse(row(2,{batterySOC:110})));
  assert.throws(()=>parse(row(3,{siteLoad:-4})));
  assert.throws(()=>parse(row(4,{unknown:0})));
  assert.equal(pathSegments([row(0,{solar:2}),row(20,{solar:3})],'solar').length,2);
});

// Exercise the browser's mapping code in a fresh JS context with no network.
function mappingContext(){
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
  const scope=vm.createContext({location:{origin:'null'},imported:null,model:globalThis.ObservatoryModel,
    finite:Number.isFinite,esc:String,clamp:(n,a,b)=>Math.max(a,Math.min(b,n)),navigate(){},showModal(){}});
  for(const name of ['autolink.js','homey-ui.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../home',name),'utf8'),scope);
  return vm.runInContext('({hmValue,hmReadings,hmHasData,hmLoadPreview,hmClose})',scope);
}
test('Meter assignments keep power separate from energy, convert units and suppress invalid readings',()=>{
  const {hmValue}=mappingContext();
  const now=Date.now();
  const sample=(value,units,lastUpdated=null)=>({d:{available:true},c:{value,units,lastUpdated}});
  assert.equal(hmValue('solar',sample(2.73,'kW'),false,now),2730);
  assert.equal(hmValue('solar',sample(2.73,'kWh'),false,now),null);
  assert.equal(hmValue('solar',sample(-280,'W'),false,now),null);
  assert.equal(hmValue('solar',sample(-280,'W'),true,now),280);
  assert.equal(hmValue('gridNet',sample(-1.2,'kW'),false,now),-1200);
  assert.equal(hmValue('siteLoad',sample(2000,'W',new Date(now-960000).toISOString()),false,now),null);
  assert.equal(hmValue('batterySOC',sample(0,'%'),false,now),0);
  assert.equal(hmValue('batterySOC',sample(102,'%'),false,now),null);
  assert.equal(hmValue('outdoor',sample(68,'°F'),false,now),20);
  const offline=sample(200,'W');offline.d.available=false;
  assert.equal(hmValue('garage',offline,false,now),null);
});
test('Preview history exports valid data and cannot leak into a disconnected session',()=>{
  const ui=mappingContext();
  assert.equal(ui.hmHasData(),false);
  ui.hmLoadPreview();
  const readings=validate(ui.hmReadings());
  assert.match(readings.source,/sample/);
  assert.ok(readings.samples.length>280);
  const last=latest(readings);
  assert.equal(last.values.solar,3840);
  assert.equal(last.values.siteLoad,1960);
  assert.equal(last.values.gridNet,-880);
  assert.equal(last.values.hotWater,null);
  ui.hmClose();
  assert.equal(ui.hmHasData(),false);
  assert.equal(latest(ui.hmReadings()).values.solar,undefined);
});


