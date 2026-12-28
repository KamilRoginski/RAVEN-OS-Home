'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=name=>fs.readFileSync(require.resolve('../home/'+name+'.js'),'utf8');
function boot(id='',privateHome=false,values=new Map()){
  const context=vm.createContext({crypto,RavenHome:privateHome?{owner:'Test',name:'Personal',location:''}:null,sessionStorage:{getItem:()=>id},
    localStorage:{get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k),removeItem:k=>values.delete(k),setItem:(k,v)=>values.set(k,v)}});
  const run=s=>vm.runInContext(s,context);
  for(const name of ['model','data','suite'])run(source(name));
  return {run,values,s:context.RavenSuite};
}
test('Public profiles never re-use private, untrusted or sibling storage names',()=>{
  const {s,values,run}=boot();
  const id=s.makeId(),other=boot(id),p=boot(id,true);
  assert.equal(boot('../../test').run('profileStore'),run('profileStore'));
  assert.notEqual(other.run('profileStore'),run('profileStore'));
  assert.notEqual(other.run('photoStore'),p.run('photoStore'));
  assert.notEqual(other.s.key('capture'),s.key('capture'));
  values.set(s.store(''),JSON.stringify({name:'First',started:true}));
  values.set(p.run('profileStore'),JSON.stringify({name:'Private',started:true}));
  values.set(s.store(id),JSON.stringify({name:'Second',started:true}));
  values.set(s.key('capture'),'bad');
  assert.deepEqual([...s.homes()].map(x=>x.name),['First','Second']);
});
test('Layout ignores malformed options and keeps the map available',()=>{
  const s=boot().s;
  assert.deepEqual(JSON.parse(JSON.stringify(s.cleanLayout([{slot:0,hidden:true,full:true},{slot:1,hidden:true},{slot:1},{slot:'2'},null]))),
    [{slot:0,hidden:false,full:true},{slot:1,hidden:true,full:false}]);
});

test('A design belongs only to its active home, even with identical names in a shared browser',()=>{
  const values=new Map();
  const a=boot('',false,values),b=boot(a.s.makeId(),false,values),owner=boot('',true,values);
  for(const user of [a,b,owner]){
    user.run(source('capture'));
    user.run("state.name='House';state.started=true;persist()");
    assert.equal(user.run('RavenCapture.has()'),false);
    assert.equal(user.run("RavenCapture.key()"),user.s.key('capture'));
    const design=require('../home/capture.js').blank();
    design.width=user===a?11:user===b?12:13;
    values.set(user.s.key('capture'),JSON.stringify(design));
    assert.equal(user.run('RavenCapture.has()'),true);
  }
  assert.equal(a.s.homes().length,2);
  b.s.clean();
  assert.equal(b.run('RavenCapture.has()'),false);
  assert.equal(JSON.parse(values.get(a.s.key('capture'))).width,11);
  assert.equal(JSON.parse(values.get(owner.s.key('capture'))).width,13);
});
