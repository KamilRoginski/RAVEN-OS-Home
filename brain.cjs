'use strict';
const mini=require('./localai.cjs');

// This module knows nothing about household profiles, devices, files or the
// office. The only history it sends is the submitted general conversation.
const ollama='http://127.0.0.1:11434/api/';
const responses='https://api.openai.com/v1/responses';
const pullModel='gemma3:1b';
const instructions=[
  'You are RAVEN, a capable, calm home companion with a little dry wit.',
  'Answer the actual question in the language the user is using. Start with the useful answer.',
  'Be concise enough to read aloud unless the user wants detail. Use concrete examples.',
  'Ask a focused question if important information is missing. Be honest about uncertainty.',
  'This is a general conversation. You cannot browse, access live information, see the home, operate equipment or perform actions.',
  'Never invent readings or say you performed an action. For household readings, suggest asking in Home mode.',
  'Do not ask for passwords, credentials or sensitive household data.'
].join(' ');
class Problem extends Error {
  constructor(status,message){super(message);this.status=status}
}
function check(condition,message='Check the conversation and try again.'){
  if(!condition)throw new Problem(400,message);
}

async function input(req){
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))
    throw new Problem(415,'Expected a JSON request.');
  const limit=65536,tooLarge=new Problem(413,'Shorten the message and try again.');
  if(Number(req.headers['content-length'])>limit)throw tooLarge;
  let length=0;
  const chunks=[];
  req.setTimeout?.(10000,()=>req.destroy());
  try{
    for await(const part of req){
      if((length+=part.length)>limit)throw tooLarge;
      chunks.push(part);
    }
  }finally{req.setTimeout?.(0)}
  let value;
  try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new Problem(400,'Invalid JSON request.')}
  check(value&&typeof value==='object'&&!Array.isArray(value));
  return value;
}

function history(messages){
  check(Array.isArray(messages)&&messages.length<=15&&messages.length%2===1);
  let length=0;
  return messages.map((entry,i)=>{
    const role=i%2?'assistant':'user';
    check(entry?.role===role&&typeof entry.content==='string'&&entry.content.trim().length);
    check(entry.content.length<=4000&&(length+=entry.content.length)<=12000,'Please shorten the conversation.');
    return {role,content:entry.content};
  });
}

async function json(response){
  const chunks=[];
  let size=0;
  for await(const part of response.body){
    if((size+=part.byteLength)>1024*1024)throw Error();
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Require a downloaded weights file. A cloud alias can be visible in the
// loopback server alongside local models, even under a custom tag.
function installed(model){
  return typeof model?.name==='string'&&/^[a-z0-9][a-z0-9._:/-]{0,159}$/i.test(model.name)&&
    !/cloud/i.test(model.name)&&!model.remote_model&&!model.remote_host&&
    model.size>1024*1024&&['gguf','safetensors','mlx'].includes(model.details?.format);
}

// Read progress incrementally. Some downloads outlast an HTTP header timeout
// when the server is asked to buffer progress until completion.
async function download(response){
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      buffer+=done?'\n':value;
      const lines=buffer.split('\n');
      buffer=lines.pop();
      if(buffer.length>16384)throw Error();
      for(const line of lines){
        if(!line.trim())continue;
        const event=JSON.parse(line);
        if(event.error)throw Error();
        if(event.status==='success')return {model:pullModel};
      }
      if(done)throw Error();
    }
  }finally{await reader.cancel().catch(()=>{})}
}

function createBrain({host,env=process.env,request=fetch,local=mini}){
  let active=0,pulling=false;
  async function send(url,signal,data,key){
    const headers={'Accept':'application/json'};
    const options={signal,headers,redirect:'error',credentials:'omit'};
    if(data){
      headers['Content-Type']='application/json';
      options.method='POST';
      options.body=JSON.stringify(data);
    }
    if(key)headers.Authorization='Bearer '+key;
    const response=await request(url,options);
    if(!response.ok){
      await response.body?.cancel();
      if(response.status===429)throw new Problem(429,'Provider limit reached. Check your usage or try again later.');
      if(key&&[401,403].includes(response.status))throw new Problem(502,'Check the OpenAI API key and model access on this computer.');
      if(key&&[400,404].includes(response.status))throw new Problem(502,'Check the configured OpenAI model and try a shorter question.');
      throw Error();
    }
    return response;
  }

  async function models(signal){
    const result=await json(await send(ollama+'tags',AbortSignal.any([signal,AbortSignal.timeout(2200)])));
    if(!Array.isArray(result.models))throw Error();
    return result.models.filter(installed).map(x=>x.name).slice(0,100);
  }

  async function answer(body,signal){
    const messages=history(body.messages);
    let text;
    if(body.provider==='ollama'){
      check(typeof body.model==='string');
      if(!(await models(signal)).includes(body.model))
        throw new Problem(409,'Choose an installed local Ollama model and try again.');
      const result=await json(await send(ollama+'chat',signal,{
        model:body.model,stream:false,messages:[{role:'system',content:instructions},...messages],
        options:{num_predict:1200}
      }));
      text=result.message?.content;
    }else{
      check(body.provider==='openai');
      const key=env.OPENAI_API_KEY?.trim();
      if(!key)throw new Problem(503,'OpenAI is not configured on this computer.');
      const result=await json(await send(responses,signal,{
        model:env.OPENAI_MODEL?.trim()||'gpt-5.4-mini',store:false,
        instructions,input:messages,max_output_tokens:1800
      },key));
      text=result.output?.filter(x=>x.type==='message'&&x.role==='assistant')
        .flatMap(x=>x.content).map(x=>x.type==='output_text'?x.text:x.type==='refusal'?x.refusal:'')
        .filter(x=>typeof x==='string'&&x.trim()).join('\n');
    }
    if(typeof text!=='string'||!text.trim())throw new Problem(502,'No answer received. Try a shorter question or choose another model.');
    return {answer:text.trim()};
  }

  return async function brain(req,res){
    const reply=(status,value)=>res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(value));
    const {headers,method,url}=req;
    const origin='http://'+host;
    if(headers.host!==host||headers['x-raven-brain']!=='local'||
        (headers['sec-fetch-site']&&headers['sec-fetch-site']!=='same-origin')||
        ((method==='POST'||headers.origin)&&headers.origin!==origin))
      return reply(403,{error:'Use the local RAVEN app.'});
    const pull=url==='/api/brain/pull';
    if(!(url==='/api/brain'&&['GET','POST'].includes(method))&&!(pull&&method==='POST'))
      return reply(405,{error:'Request not supported.'});
    const controller=new AbortController();
    const disconnect=()=>controller.abort();
    res.once?.('close',disconnect);
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(pull?900000:120000),...(req.signal?[req.signal]:[])]);
    try{
      if(method==='GET'){
        const names=await models(signal).catch(()=>null);
        return reply(200,{models:names||[],ollama:names!==null,openai:!!env.OPENAI_API_KEY?.trim(),pullModel,...(local.available()?{local:true}:{})});
      }
      const body=await input(req);
      signal.throwIfAborted();
      if(pull){
        check(body.model===pullModel&&body.confirm===true,'Select and confirm the suggested model first.');
        if(pulling)throw new Problem(409,'A model download is already running.');
        pulling=true;
        try{
          const result=await download(await send(ollama+'pull',signal,{model:pullModel,stream:true}));
          return reply(200,result);
        }finally{pulling=false}
      }
      if(active>=2)throw new Problem(429,'Please finish a current answer first.');
      active++;
      try{return reply(200,await answer(body,signal))}finally{active--}
    }catch(error){
      if(res.destroyed||res.writableEnded)return;
      if(signal.aborted)return reply(504,{error:'The request stopped or timed out. Please try again.'});
      if(error instanceof Problem)return reply(error.status,{error:error.message});
      return reply(502,{error:pull?'Check Ollama, free space and the internet connection.':'Could not reach the selected model. Check its connection and try again.'});
    }finally{res.off?.('close',disconnect)}
  };
}

module.exports={createBrain};
