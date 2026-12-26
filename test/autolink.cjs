'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
require('../home/model.js');
const {metrics} = globalThis.ObservatoryModel;
const {hmAutoMatch} = require('../home/autolink.js');
const at = Date.UTC(2026,1,1,12);
const match = devices => hmAutoMatch(devices,metrics,at);
const meter = (name, units='W', value=10, title='', code='reading') => ({
  id:'hub-'+name, name, available:true, capabilities:[
    {id:code,title,units,value,lastUpdated:new Date(at).toISOString()}
  ]
});

test('the actual household preview matches all six intended channels and skips lifetime energy',()=>{
  const context=vm.createContext({model:globalThis.ObservatoryModel,location:{origin:'null'}});
  for (const file of ['autolink.js','homey-ui.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../home',file),'utf8'),context);
  }
  const preview=vm.runInContext('hmSimulate()',context);
  const original=JSON.stringify(preview.devices);
  const result=context.hmAutoMatch(preview.devices,metrics,Date.parse(preview.at));
  const expected=['solar','siteLoad','gridNet','batterySOC','garage','outdoor'];
  assert.equal(Object.keys(result.bindings).length,6);
  expected.forEach((key,i)=>{
    const d=preview.devices[i];
    assert.deepEqual(JSON.parse(result.bindings[key].id),[d.id,d.capabilities[0].id]);
    assert.equal(result.bindings[key].reverse,false);
  });
  assert.equal(result.ambiguous.length,0);
  assert.equal(JSON.stringify(preview.devices),original);
});

test('English, German, capability IDs and Home Assistant entity names identify specific readings',()=>{
  const cases=[
    ['solar',meter('PV inverter','kW',0,'AC output')],
    ['solar',meter('Dach','W',610,'PV-Leistung')],
    ['solar',meter('Solar generation','MW',0.001)],
    ['siteLoad',meter('Whole-house consumption','W',495)],
    ['siteLoad',meter('Stromzähler','W',460,'Hausverbrauch')],
    ['siteLoad',meter('Controller','W',10,'Power','siteLoad')],
    ['garage',meter('Garage consumption','W',0)],
    ['garage',meter('Garagensteckdose','W',30)],
    ['gridNet',meter('Netzleistung','kW',-0.8)],
    ['gridNet',meter('Grid exchange','W',470)],
    ['gridNet',{...meter('Main meter'),id:'sensor.grid_net_power'}],
    ['batterySOC',meter('Heimspeicher','%',0,'Ladezustand')],
    ['batterySOC',meter('Home battery','%',100,'State of charge')],
    ['hotWater',meter('Warmwasserspeicher','°C',52)],
    ['hotWater',meter('DHW tank','°F',122)],
    ['outdoor',meter('Außentemperatur','°C',-5)],
    ['outdoor',meter('Outside temperature','°F',31)],
    ['compressor',meter('Verdichterfrequenz','Hz',50)],
    ['compressor',meter('Compressor','Hz',40,'Frequency')]
  ];
  for (const [key,d] of cases){
    const binding={id:JSON.stringify([d.id,d.capabilities[0].id]),reverse:false};
    assert.deepEqual(match([d]),{bindings:{[key]:binding},ambiguous:[]},d.name);
  }
});

test('conflicts stay unassigned regardless of order, including multi-channel devices',()=>{
  const a=meter('Solar inverter A'),b=meter('Solar inverter B'),c=meter('Outdoor air','°C');
  const d=meter('Grid meter','W',56,'Grid net','first');
  d.capabilities.push({...d.capabilities[0],id:'second'});
  const expected={bindings:{outdoor:{id:JSON.stringify([c.id,'reading']),reverse:false}},ambiguous:['solar','gridNet']};
  assert.deepEqual(match([a,b,c,d]),expected);
  assert.deepEqual(match([d,c,b,a]),expected);
  assert.deepEqual(match([meter('Outdoor hot water','°C')]),{bindings:{},ambiguous:['hotWater','outdoor']});
});

test('wrong units, single appliances, one-way grid meters and component channels never auto-bind',()=>{
  for(const d of [
    meter('Solar generation','kWh'),meter('House consumption','Wh'),meter('Solar generation','VA'),
    meter('Solar inverter','W',10,'Lifetime yield'),meter('PV forecast'),meter('PV power L1'),
    meter('Power'),meter('Total demand'),meter('House consumption washing machine'),meter('Smart plug'),
    meter('Garage door opener'),meter('Garage EV charger'),meter('Garage freezer'),
    meter('Battery','%'),meter('Door battery','%'),
    meter('Home battery','%',30,'State of health'),meter('Home battery','%',101),meter('Garage battery','%'),
    meter('House consumption','W',-10),meter('Solar generation','kW',-3),
    meter('Grid import'),meter('Grid export'),meter('Net grid','W',10,'Export'),
    meter('Netzbezug'),meter('Netzeinspeisung'),meter('Grid frequency','Hz'),meter('Outside','K'),
    meter('Outdoor humidity','%'),meter('Hot water setpoint','°C'),meter('Compressor','kHz')
  ]) assert.deepEqual(match([d]),{bindings:{},ambiguous:[]},d.name);
});

test('offline, stale, null and invalid channels cannot win or block a valid candidate',()=>{
  const active=meter('PV generation'), offline={...meter('PV west'),available:false};
  const devices=[null,{},offline,meter('PV north','W',null),meter('PV south','W',NaN)];
  for(const lastUpdated of [at-900001,at+300001,'invalid']){
    const d=meter('PV output');d.capabilities[0].lastUpdated=lastUpdated;
    devices.push(d);
  }
  assert.deepEqual(match(devices),{bindings:{},ambiguous:[]});
  assert.deepEqual(match([...devices,active]),match([active]));
});
