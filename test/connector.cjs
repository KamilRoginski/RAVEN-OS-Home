'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Readable} = require('node:stream');
const {EventEmitter} = require('node:events');
const http = require('node:http');
const https = require('node:https');
const {createBridge} = require('../homey.cjs');

const start = Date.UTC(2026, 11, 1, 12);
const host = '127.0.0.1:8792';
// Only mock transports see these synthetic fixtures. No saved network or key.
const {randomInt,randomUUID} = require('node:crypto');
const fakeAddress = () => [10,randomInt(1,255),randomInt(1,255),randomInt(1,255)].join('.');
const credentials = {address:fakeAddress(),key:randomUUID()};
const sample = {
  meter: {
    name:'Kitchen', class:'socket', settings:{unrelated:'DO NOT EXPOSE'},
    capabilitiesObj:{
      'measure_power.L1':{value:-350.5, title:{en:'Power'}, lastUpdated:new Date(start-1000).toISOString()},
      'meter_power.returned':{value:20}, measure_current:{value:4}, measure_voltage:{value:230},
      measure_frequency:{value:50}, onoff:{value:false}, measure_temperature:{value:21.4},
      inverter_output:{units:'kW',value:4.15}, measure_battery:{value:0},
      meter_water:{units:'m³',value:4},alarm_motion:{value:true},dim:{value:0.4},
      measure_humidity:{units:'%',value:25}
    }
  },
  battery:{id:'storage',available:false,capabilitiesObj:{measure_battery:{value:43}}},
  other:{name:'DO NOT EXPOSE',capabilitiesObj:{locked:{value:false}}}
};
async function call(handler, path, {body={},token,headers={},method='POST'}={}) {
  const request = Readable.from([Buffer.from(typeof body === 'string'?body:JSON.stringify(body))]);
  Object.assign(request,{url:'/homey/'+path, method,headers:{
    host, origin:'http://'+host, 'content-type':'application/json; charset=utf-8',
    'x-raven-session':token, ...headers
  }});
  let result;
  const response = {
    writeHead(status,h){result={status,headers:h};},
    end(raw){result.data=JSON.parse(raw);}
  };
  await handler(request,response);
  assert.equal(result.headers['Cache-Control'],'no-store');
  assert.doesNotMatch(JSON.stringify(result), /DO NOT EXPOSE/);
  assert.ok(!JSON.stringify(result).includes(credentials.key));
  return result;
}

test('Homey sanitizes energy data, preserves sign and zero, never returns the key', async()=>{
  let at=start;
  const handler=createBridge({fetchDevices:async(address,key)=>{
    assert.equal(address,credentials.address);
    assert.equal(key,credentials.key);
    return sample;
  },now:()=>at});
  const {status,data}=await call(handler,'connect',{body:credentials});
  assert.equal(status,200);
  assert.match(data.token,/^[0-9a-f]{64}$/);
  assert.equal(data.at,new Date(start).toISOString());
  assert.equal(data.devices.length,2);
  const [socket,battery]=data.devices;
  assert.equal(socket.id,'meter');
  assert.equal(socket.capabilities.length,9);
  assert.deepEqual(socket.capabilities[0],{
    id:'measure_power.L1',value:-350.5,title:'Power',units:'W',lastUpdated:new Date(start-1000).toISOString()
  });
  assert.deepEqual(socket.capabilities.map(c=>c.units),['W','kWh','A','V','Hz','','°C','kW','%']);
  assert.equal(socket.capabilities.at(-1).value,0);
  assert.equal(socket.capabilities[5].value,false);
  assert.equal(battery.available,false);
  assert.equal(battery.capabilities[0].value,null);
  at+=60000;
  const read=await call(handler,'read',{token:data.token});
  assert.equal(read.data.at,new Date(at).toISOString());
  assert.equal(read.data.hub,data.hub);
  assert.ok(!Object.hasOwn(read.data,'token'));
});

test('Limits the endpoint, request method, body, local IP, origin and content type',async()=>{
  let calls=0;
  const handler=createBridge({fetchDevices:async()=>{calls++;return sample;}});
  for(const address of ['127.0.0.1','169.254.169.254','8.8.8.8','192.168.1.1:443','192.168.257.1',
    'https://10.0.0.1','172.32.1.1','172.15.1.1','::1','192.168.0.1/','192.168.000.1','10.1.2.3\n']){
    assert.equal((await call(handler,'connect',{body:{...credentials,address}})).status,400,address);
  }
  for(const [config,status] of [
    [{headers:{origin:'https://outside.invalid'}},403],
    [{headers:{origin:''}},403],
    [{headers:{host:'outside.invalid'}},403],
    [{method:'GET'},405],
    [{headers:{'content-type':'text/plain'}},415],
    [{body:'{oops'},400],
    [{body:'a'.repeat(8193)},413],
    [{body:{...credentials,key:'test\r\nheader: invalid'}},400],
    [{body:{...credentials,key:''}},400],
  ]) assert.equal((await call(handler,'connect',{body:credentials,...config})).status,status);
  assert.equal((await call(handler,'connect?token=x',{body:credentials})).status,404);
  assert.equal((await call(handler,'read',{token:'unknown'})).status,401);
  assert.equal(calls,0);
});

test('Different homes remain isolated, reads renew sessions, disconnect and expiry revoke access',async()=>{
  let at=start;
  const handler=createBridge({now:()=>at,fetchDevices:async address=>({[address]:{...sample.meter,name:address}})});
  async function connect(address){
    return (await call(handler,'connect',{body:{...credentials,address}})).data;
  }
  const first=fakeAddress(),second='172.16.0.1',third='172.31.0.1';
  const a=await connect(first),b=await connect(second),c=await connect(third);
  assert.notEqual(a.token,b.token);
  assert.notEqual(a.hub,b.hub);
  assert.equal((await connect(first)).hub,a.hub);
  assert.deepEqual((await call(handler,'disconnect',{token:c.token})).data,{ok:true});
  assert.equal((await call(handler,'read',{token:c.token})).status,401);
  at+=20*60000;
  assert.equal((await call(handler,'read',{token:a.token})).data.devices[0].name,first);
  at+=11*60000;
  assert.equal((await call(handler,'read',{token:b.token})).status,401);
  assert.equal((await call(handler,'read',{token:a.token})).status,200);
});

test('Disconnect during an in-flight read cannot restore that session',async()=>{
  let done;
  const handler=createBridge({fetchDevices:()=>new Promise(resolve=>{done=resolve;})});
  const pending=call(handler,'connect',{body:credentials});
  await new Promise(resolve=>setImmediate(resolve));
  done(sample);
  const {data:{token}}=await pending;
  const read=call(handler,'read',{token});
  await new Promise(resolve=>setImmediate(resolve));
  await call(handler,'disconnect',{token});
  done(sample);
  assert.equal((await read).status,401);
  assert.equal((await call(handler,'read',{token})).status,401);
});

test('Homey requests are TLS GETs pinned to the private address, reject redirects and redact errors',async t=>{
  const options=[];
  let status=200;
  t.mock.method(https,'request',(config,cb)=>{
    options.push(config);
    const req=new EventEmitter();
    req.end=()=>{
      const res=Readable.from([Buffer.from(status===200?JSON.stringify(sample):credentials.key)]);
      Object.assign(res,{statusCode:status,headers:{'x-homey-id':'demo-homey-id'}});
      res.on('close',()=>req.emit('close'));
      cb(res);
    };
    return req;
  });
  const handler=createBridge();
  const {data}=await call(handler,'connect',{body:credentials});
  const [cfg]=options;
  assert.equal(cfg.hostname,credentials.address);
  assert.equal(cfg.servername,credentials.address.replaceAll('.','-')+'.homey.homeylocal.com');
  assert.equal(cfg.headers.Host,cfg.servername);
  assert.equal(cfg.rejectUnauthorized,true);
  assert.equal(cfg.method,'GET');
  assert.equal(cfg.path,'/api/manager/devices/device/');
  assert.equal(cfg.headers.Authorization,'Bearer '+credentials.key);
  assert.match(data.hub,/^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(data).includes('demo-homey-id'));
  status=302;
  assert.equal((await call(handler,'read',{token:data.token})).status,502);
  assert.equal(options.length,2);
  status=401;
  assert.equal((await call(handler,'read',{token:data.token})).status,403);
  assert.equal((await call(handler,'read',{token:data.token})).status,401);
  const fail=createBridge({fetchDevices:()=>{throw Error(credentials.key)}});
  assert.equal((await call(fail,'connect',{body:credentials})).status,502);
});

function assistantFixture(t) {
  const fixture = {calls:[],status:200,states:[]};
  for(const transport of [http,https]) t.mock.method(transport,'request',(options,callback)=>{
    fixture.calls.push({https:transport===https,...options});
    const request=new EventEmitter();
    request.end=()=>{
      const response=Readable.from([Buffer.from(JSON.stringify(fixture.states))]);
      response.statusCode=fixture.status;
      response.headers={location:'https://outside.invalid'};
      response.once('close',()=>request.emit('close'));
      callback(response);
    };
    return request;
  });
  return fixture;
}

test('Home Assistant discovers compatible readings on loopback and never forwards unrelated states or attributes',async t=>{
  const f=assistantFixture(t), bridge=createBridge();
  const body={...credentials,provider:'assistant',address:'127.0.0.1'};
  const time=new Date(start).toISOString();
  const reading=(id,state,device_class,unit_of_measurement)=>({
    entity_id:'sensor.'+id,state,last_reported:time,last_updated:new Date(start-3600000).toISOString(),
    context:{user_id:'DO NOT EXPOSE'},attributes:{
      device_class,unit_of_measurement,friendly_name:'Meter '+id,private_note:'DO NOT EXPOSE'
    }
  });
  f.states=[
    reading('pv','3.8','power','kW'),reading('grid','-200','power','W'),
    reading('total','298.6','energy','kWh'),reading('battery','0','battery','%'),
    reading('volts','230','voltage','V'),reading('amps','0.06','current','A'),
    reading('grid_frequency','50.01','frequency','Hz'),reading('air','16.7','temperature','°C'),
    reading('spare','unavailable','power','W'),reading('garage','unknown','power','W'),
    reading('broken','','power','W'),reading('bad','1.2 kW','power','kW'),
    {entity_id:'switch.desk',state:'off'},{entity_id:'light.room',state:'on'},
    {entity_id:'binary_sensor.power',state:'on',attributes:{device_class:'power'}},
    reading('other','45','humidity','%'),reading('unrelated','300','energy','W'),
    ...['person','zone','device_tracker','lock','calendar','camera','binary_sensor'].map(domain=>({
      entity_id:domain+'.private',state:'on',attributes:{friendly_name:'DO NOT EXPOSE'}
    }))
  ];
  const {status,data}=await call(bridge,'connect',{body});
  assert.equal(status,200);
  assert.equal(data.provider,'assistant');
  assert.equal(data.devices.length,15);
  const config=f.calls[0];
  assert.equal(config.https,false);
  assert.equal(config.hostname,'127.0.0.1');
  assert.equal(config.port,8123);
  assert.equal(config.headers.Host,'127.0.0.1:8123');
  assert.equal(config.headers.Authorization,'Bearer '+credentials.key);
  assert.equal(config.method,'GET');
  assert.equal(config.path,'/api/states');
  assert.deepEqual(data.devices[0],{id:'sensor.pv',name:'Meter pv',class:'sensor',available:true,
    capabilities:[{id:'measure_power',title:'Power',units:'kW',value:3.8,lastUpdated:time}]});
  assert.deepEqual(data.devices.map(d=>d.capabilities[0].value),
    [3.8,-200,298.6,0,230,0.06,50.01,16.7,null,null,null,null,false,true,true]);
  assert.equal(data.devices[8].available,false);
  f.states[0].state='4.1';
  const {token}=data;
  const read=await call(bridge,'read',{token,body:{provider:'homey',address:'8.8.8.8'}});
  assert.equal(read.data.devices[0].capabilities[0].value,4.1);
  assert.equal(read.data.hub,data.hub);
  assert(!('token' in read.data));
  assert.deepEqual(f.calls[1],config);
  assert.equal((await call(bridge,'disconnect',{token})).status,200);
  assert.equal((await call(bridge,'read',{token})).status,401);
  assert.equal(f.calls.length,2);
});

test('Home Assistant verifies LAN TLS, restricts targets, never follows redirects and revokes denied sessions',async t=>{
  const f=assistantFixture(t), bridge=createBridge();
  const body={...credentials,provider:'assistant'};
  for(const invalid of [
    {address:'8.8.8.8'},{address:'127.0.0.2'},{address:'127.0.0.1',port:443},
    {address:'127.0.0.1',hostname:'other.example'},{address:'http://192.168.1.1'},
    {hostname:'outside.invalid:80'},{hostname:'host.invalid\r\nX-Header: test'},
    {hostname:'user@host.invalid'},{hostname:'192.168.1.1'},{hostname:'https://hub.example/'},
    {port:80},{port:22},{provider:'unknown'}
  ]){
    assert.equal((await call(bridge,'connect',{body:{...body,...invalid}})).status,400);
  }
  assert.equal(f.calls.length,0);
  const {data}=await call(bridge,'connect',{body:{...body,hostname:'hub.example',port:443}});
  const cfg=f.calls[0];
  assert.equal(cfg.https,true);
  assert.equal(cfg.method,'GET');
  assert.equal(cfg.hostname,credentials.address);
  assert.equal(cfg.port,443);
  assert.equal(cfg.path,'/api/states');
  assert.equal(cfg.servername,'hub.example');
  assert.equal(cfg.headers.Host,'hub.example');
  assert.equal(cfg.rejectUnauthorized,true);
  const token=data.token;
  f.status=302;
  f.states={message:'DO NOT EXPOSE'};
  assert.equal((await call(bridge,'read',{token})).status,502);
  assert.equal(f.calls.length,2);
  f.status=403;
  assert.equal((await call(bridge,'read',{token})).status,403);
  assert.equal((await call(bridge,'read',{token})).status,401);
  f.status=200;
  assert.equal((await call(bridge,'connect',{body})).status,502);
  assert.equal(f.calls.at(-1).port,8123);
  assert.equal(f.calls.at(-1).https,true);
  assert.equal(f.calls.at(-1).rejectUnauthorized,true);
  f.states=[{entity_id:'light.one',state:'on',attributes:{friendly_name:credentials.key}}];
  assert.equal((await call(bridge,'connect',{body})).status,502);
});
