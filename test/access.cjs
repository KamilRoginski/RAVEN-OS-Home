'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
require('../home/vault.js');require('../home/family.js');
const {packet,parse,encode,decode}=require('../home/access.js');
test('live view is read-only, scoped by role, fresh and does not include unrelated fields',()=>{
 const source={source:'recorded',at:Date.now(),fields:{sun:true,outside:2,grid:-1,solar:100,storage:30,hall:true}};
 const guest=packet(source,'guest');
 assert.deepEqual(guest.fields,{sun:true,outside:2});
 assert.deepEqual(packet(source,'family').fields,{sun:true,outside:2,storage:30,grid:-1});
 assert.deepEqual(parse(JSON.stringify(guest),'guest'),guest);
 assert.throws(()=>parse(JSON.stringify(guest),'family'));
 assert.throws(()=>parse(JSON.stringify({...guest,fields:{...guest.fields,storage:99}}),'guest'));
 assert.throws(()=>parse(JSON.stringify({...guest,command:'test'}),'guest'));
 assert.equal(packet({...source,at:0},'guest'),null);
 assert.equal(packet({...source,source:'file'},'guest'),null);
});
test('one-time answers are tied to the expected offer, passphrase and role',async()=>{
 const code=crypto.randomUUID().replaceAll('-',''),id=crypto.randomUUID().replaceAll('-','');
 const sd={type:'answer',sdp:'m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'};
 const token=await encode(sd,code,'guest',id);
 assert.equal((await decode(token,code,'answer',id)).role,'guest');
 await assert.rejects(decode(token,code,'offer',id));
 await assert.rejects(decode(token,code,'answer',code));
 await assert.rejects(decode(token,id,'answer',id));
});
