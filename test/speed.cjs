'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../home/assistant.js'),'utf8');
const local={provider:'local'},turns=[{role:'user',content:'Tell me a story.'}];
function setup(extra={}){
  const workers=[],env={
    setTimeout,clearTimeout,document:{hidden:false},
    Worker:class {
      constructor(){workers.push(this);this.posts=[]}
      postMessage(data){this.posts.push(data)}
      terminate(){this.ended=true}
    },...extra};
  vm.runInNewContext(source,env);
  return {api:env.RavenAssistant,workers};
}
test('warmup shares one worker, streams real fragments and releases idle state',async t=>{
  const {api,workers}=setup();t.after(api.release);
  api.warm(local);api.warm(local);
  assert.equal(workers.length,1);const w=workers[0];
  assert.equal(w.posts[0].warm,true);
  const fragments=[];
  const answer=api.reply(local,turns,new AbortController().signal,d=>fragments.push(d));
  assert.equal(w.posts[1][1].content,turns[0].content);
  w.onmessage({data:{ready:true}});
  w.onmessage({data:{delta:'Once'}});
  w.onmessage({data:{delta:' upon'}});
  assert.deepEqual(fragments,['Once',' upon']);
  w.onmessage({data:{answer:'Once upon'}});
  assert.equal(await answer,'Once upon');api.release();
  assert.equal(w.ended,true);
});
test('stop destroys inference, discards late text and allows a new question',async t=>{
  const {api,workers}=setup();t.after(api.release);
  const request=new AbortController(),parts=[];
  const result=api.reply(local,turns,request.signal,d=>parts.push(d));
  const late=workers[0].onmessage;
  request.abort();await assert.rejects(result);
  assert.equal(workers[0].ended,true);
  const next=api.reply(local,turns,new AbortController().signal);
  late({data:{delta:'old'}});
  assert.deepEqual(parts,[]);
  workers[1].onmessage({data:{answer:'fresh'}});
  assert.equal(await next,'fresh');
});
test('browser model streams in order and releases on completion',async()=>{
  let destroyed=false;
  const {api}=setup({LanguageModel:{create:async()=>({
    async *promptStreaming(){yield 'hello';yield ' there'},
    destroy(){destroyed=true}
  })}});
  const parts=[];
  const answer=await api.reply({provider:'browser'},turns,new AbortController().signal,d=>parts.push(d));
  assert.deepEqual(parts,['hello',' there']);assert.equal(answer,'hello there');assert.ok(destroyed);
});
