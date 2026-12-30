'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {report}=require('../home/readiness.js');
test('diagnostics only project a bounded set of status flags',()=>{
  const data=report({name:'never include',address:'never include',hubName:'never include',error:'never include',connected:true,secret:'never include',property:true});
  assert.equal(data.checks.hub,false);
  assert(!JSON.stringify(data).includes('never include'));
  assert(Object.values(data.checks).every(v=>typeof v==='boolean'));
});
test('sample, historical and expired channels cannot pass the current reading check',()=>{
  const good={connected:true,reading:true,age:1500};
  assert(report(good).checks.reading);
  for(const other of [{sample:true},{imported:true},{age:91000},{age:-6000},{reading:false},{connected:false},{error:true}]){
    assert.equal(report({...good,...other}).checks.reading,false);
  }
});