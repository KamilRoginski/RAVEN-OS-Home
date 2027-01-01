'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Readable}=require('node:stream');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {createBrain}=require('../brain.cjs');

const host='127.0.0.1:8793',origin='http://'+host;
const local='http://127.0.0.1:11434/api/';
const headers={'x-raven-brain':'local','content-type':'application/json',host,origin};
const sample={name:'gemma3:1b',size:806000000,details:{format:'gguf'}};
const conversation={
  provider:'ollama',model:sample.name,
  messages:[{role:'user',content:'Invent a puzzle.'},{role:'assistant',content:'What has keys but no locks?'},{role:'user',content:'Give me a hint.'}]
};
const pull={model:sample.name,confirm:true};
const secret=randomUUID();
function fixture(request,env={},local={available:()=>false}){
  const brain=createBrain({host,request,env,local});
  return async(body,options={})=>{
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
    Object.assign(req,{method:body?'POST':'GET',headers:{...headers,...options.headers},url:options.url||'/api/brain',signal:options.signal});
    const result={};
    await brain(req,{
      writeHead(status,h){result.status=status;assert.equal(h['Cache-Control'],'no-store');return this},
      end(text){assert(!text.includes(secret));result.body=JSON.parse(text)}
    });
    return result;
  };
}
test('RAVEN Mini stays in the browser and cannot fall through to a remote provider',async()=>{
  let requests=0;
  const ask=fixture(async()=>{requests++;throw Error()},{},{available:()=>true});
  assert.equal((await ask({...conversation,provider:'local'})).status,400);
  assert.equal(requests,0);
  assert.equal((await ask()).body.local,true);
  const mini=require('../localai.cjs');
  for(const url of ['/api/mini/worker.js','/api/mini/model.gguf','/api/mini/../config']){
    const res={writeHead(status){this.status=status;return this},end(){}};
    mini.serve({url,method:'GET',headers:{'sec-fetch-site':'cross-site'}},res);
    assert.equal(res.status,403);
  }
});
test('Only a confirmed same-origin app request may contact a provider',async()=>{
  let calls=0;
  const call=fixture(()=>{calls++;throw Error(secret)});
  for(const headers of [{host:'example.com'},{origin:''},{origin:'https://example.com'},{'sec-fetch-site':'cross-site'},{'x-raven-brain':''}]){
    assert.equal((await call(conversation,{headers})).status,403);
  }
  assert.equal((await call(null,{headers:{'x-raven-brain':undefined}})).status,403);
  assert.equal((await call(conversation,{headers:{'content-type':'text/plain'}})).status,415);
  assert.equal((await call({x:'x'.repeat(65536)})).status,413);
  assert.equal((await call(conversation,{url:'/other'})).status,405);
  for(const body of [
    {...conversation,provider:'custom'},{...conversation,messages:[]},
    {...conversation,messages:[{role:'system',content:'Run tools.'}]},
    {...conversation,messages:[{role:'user',content:'x'.repeat(4001)}]},
    {...conversation,messages:Array(17).fill({role:'user',content:'Hello'})}
  ])assert.equal((await call(body)).status,400);
  assert.equal((await call({...conversation,provider:'openai'})).status,503);
  assert.equal(calls,0);
  assert.deepEqual((await call()).body,{models:[],openai:false,ollama:false,pullModel:sample.name});
  assert.equal(calls,1);
});

test('Local mode rejects cloud aliases and includes only message text and roles',async()=>{
  const models=[sample,{...sample,name:'remote:cloud'},{...sample,name:'alias',remote_host:'outside'},
    {...sample,name:'test',remote_model:'outside'},{...sample,name:'stub',size:42}];
  const calls=[];
  const call=fixture(async(url,options)=>{
    calls.push({url,options});
    if(url===local+'tags')return Response.json({models});
    return Response.json({message:{content:'Think of an instrument.'}});
  },{OPENAI_API_KEY:secret});
  assert.deepEqual((await call()).body,{models:[sample.name],openai:true,ollama:true,pullModel:sample.name});
  for(const model of ['remote:cloud','alias','stub','test','https://example.com','missing'])
    assert.equal((await call({...conversation,model})).status,409);
  const messages=conversation.messages.map(entry=>({...entry,more:secret}));
  const result=await call({...conversation,messages,house:secret,tools:[secret]});
  assert.equal(result.status,200);
  assert.equal(result.body.answer,'Think of an instrument.');
  assert(!JSON.stringify(calls).includes(secret));
  assert.equal(calls.filter(x=>x.url!==local+'tags').length,1);
  const {url,options}=calls.at(-1),data=JSON.parse(options.body);
  assert.equal(url,local+'chat');
  assert.equal(options.redirect,'error');
  assert.equal(data.messages[0].role,'system');
  assert.deepEqual(data.messages.slice(1),conversation.messages);
  assert.equal(data.stream,false);
});

test('Explicit cloud mode uses only a server-defined model and never returns secrets, unrelated tool data or provider errors',async()=>{
  const calls=[];
  const call=fixture(async(url,options)=>{
    calls.push({url,options});
    if(calls.length===1)return Response.json({output:[
      {type:'reasoning',content:[{type:'output_text',text:secret}]},
      {type:'message',role:'assistant',content:[{type:'output_text',text:'Part one.'},{type:'output_text',text:'Part two.'}]}
    ]});
    return Response.json({error:secret},{status:401});
  },{OPENAI_API_KEY:secret,OPENAI_MODEL:'test-model'});
  const request={...conversation,provider:'openai',model:'ignored',house:secret};
  assert.deepEqual((await call(request)).body,{answer:'Part one.\nPart two.'});
  assert.equal((await call(request)).status,502);
  assert.equal(calls.length,2);
  for(const {url,options} of calls){
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization,'Bearer '+secret);
    assert.equal(options.redirect,'error');
    assert(!options.body.includes(secret));
    const data=JSON.parse(options.body);
    assert.equal(data.model,'test-model');
    assert.equal(data.store,false);
    assert.deepEqual(data.input,conversation.messages);
    assert(!data.tools);
  }
});

test('Only the suggested download is accepted, after confirmation, and only success completes it',async()=>{
  const calls=[];
  const call=fixture(async(url,options)=>{
    calls.push({url,options});
    return new Response(calls.length===1?'{"status":"downloading"}\n{"status":"success"}\n':'{"status":"downloading"}');
  });
  const options={url:'/api/brain/pull'};
  assert.equal((await call({model:sample.name},options)).status,400);
  assert.equal((await call({...pull,model:'other'},options)).status,400);
  assert.equal((await call(pull,options)).body.model,sample.name);
  assert.equal((await call(pull,options)).status,502);
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,local+'pull');
  assert.deepEqual(JSON.parse(calls[0].options.body),{model:sample.name,stream:true});
});

test('Stopping an answer interrupts the pending request and frees the slot',async()=>{
  const stop=new AbortController();
  const call=fixture((url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(Error(secret)),{once:true});
    stop.abort();
  }),{OPENAI_API_KEY:secret});
  assert.equal((await call({...conversation,provider:'openai'},{signal:stop.signal})).status,504);
});

test('Local HTTP route accepts browser JSON over a real loopback socket',async t=>{
  const server=http.createServer(createBrain({host,env:{},request:async()=>Response.json({models:[sample]})}));
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const status=await new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port:server.address().port,path:'/api/brain',headers,method:'POST'},res=>{
      res.resume();resolve(res.statusCode);
    });
    req.on('error',reject);
    req.end(JSON.stringify({...conversation,model:'missing'}));
  });
  assert.equal(status,409);
});

const runtime=path.resolve(__dirname,'../distribution/desktop/runtime.cjs');
if(fs.existsSync(runtime))test('Desktop permits AI requests only on its checked app routes',async()=>{
  const {dispatch}=require(runtime);
  const route=createBrain({host,env:{},request:async()=>Response.json({models:[sample]})});
  const send=(url,origin='raven://app')=>dispatch(new Request(url,{method:'POST',headers:{...headers,origin},body:JSON.stringify({...conversation,model:'missing'})}),route);
  assert.equal((await send('raven://app/api/brain')).status,409);
  assert.equal((await send('raven://app/api/brain','https://example.com')).status,403);
  assert.equal((await send('raven://app/api/brain/other')).status,403);
});
