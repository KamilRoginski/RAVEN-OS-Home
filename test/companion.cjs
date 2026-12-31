'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const c=require('../home/companion.js');
const now=new Date(2026,1,1,12).getTime(),blank={at:now,kind:'meal',name:'Pet',minutes:0};
test('Journal counts only today and due reminders, excludes unknown fields',()=>{
  const data=c.clean({
    log:[blank,{...blank,at:now-86400000},{...blank,kind:'constructor'},{...blank,minutes:-1},
      {...blank,kind:'walk',minutes:25},{...blank,kind:'garden',minutes:9,token:'ignored'}],
    remind:[{...blank,at:now+60000},blank]
  });
  assert.deepEqual(c.today(data,now),{meals:1,walk:25,garden:9,due:1,checks:3});
  assert.equal(data.remind[0].at,now);assert.equal(JSON.stringify(data).includes('token'),false);
  assert.equal(c.clean({log:Array(300).fill(blank)}).log.length,180);
});
test('Camera address accepts only private LAN HTTPS dashboard roots',()=>{
  for(const s of ['https://10.2.3.4','https://192.168.10.2:8443','https://172.31.0.25'])assert.equal(c.camera(s),s+'/');
  for(const s of ['http://192.168.0.1','https://example.org','https://192.168.0.1:0','https://127.0.0.1',
    'https://169.254.169.254','https://192.168.0.20/camera','https://192.168.0.20/?test=1',
    'https://name@192.168.1.1','https://192.168.0.1@outside','https://172.32.0.4',
    'https://010.1.2.3','https://192.168.009.001','javascript:alert(1)'])assert.equal(c.camera(s),'');
});
test('Sensor display excludes stale and simulated data, IDs and unsupported states',()=>{
  const at=new Date(now).toISOString();
  const h={session:'session',at,devices:[{name:'Room',available:true,capabilities:[{units:'°F',value:68},{units:'W',value:10}]},
    {name:'Stale',available:true,capabilities:[{units:'°C',value:20,lastUpdated:new Date(now-1e6).toISOString()}]}]};
  const activity={at,rows:[{kind:'motion',value:true,name:'Entry',id:'secret'},{kind:'window',value:true}]};
  assert.deepEqual(c.sensors(h,activity,now),[{name:'Room',value:'20 °C'},{name:'Entry',value:'Activity'}]);
  assert.deepEqual(c.sensors(h,activity,now+91000),[]);
  assert.deepEqual(c.sensors({...h,sample:true},activity,now),[]);
});
