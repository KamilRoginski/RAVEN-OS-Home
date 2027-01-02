'use strict';
// Only a general question and its recent, same-provider general turns enter this module.
globalThis.RavenAssistant=(()=>{
  const options={expectedInputs:[{type:'text',languages:['en']}],expectedOutputs:[{type:'text',languages:['en']}]};
  const system='You are RAVEN, a concise, warm and inventive conversational assistant. Give direct, helpful answers, with a little dry wit when appropriate. For voice, lead with the answer. Be honest about uncertainty. You have no live web, sensor or device access. Never claim to have performed a command. For household readings, suggest Home mode.';
  function supported(){
    return (location.protocol==='raven:'&&location.hostname==='app')||
      (['http:','https:'].includes(location.protocol)&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)&&!globalThis.RavenNative);
  }
  async function api(endpoint,payload,signal){
    if(!supported())throw Error('Use the RAVEN desktop app or its local server for that connection.');
    const init={cache:'no-store',redirect:'error',signal,headers:{'X-Raven-Brain':'local'}};
    if(payload){
      init.method='POST';
      init.headers['Content-Type']='application/json';
      init.body=JSON.stringify(payload);
    }
    const r=await fetch('/api/brain'+endpoint,init);
    if(!(r.headers.get('content-type')||'').includes('application/json'))throw Error('Restart the updated RAVEN app to reach its AI service.');
    const result=await r.json();
    if(!r.ok||result.error)throw Error(result.error||'The model did not respond.');
    return result;
  }
  async function browserStatus(){
    let timer;
    try{
      return await Promise.race([
        globalThis.LanguageModel?.availability(options),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(null),3000)})
      ]);
    }catch{return null}
    finally{clearTimeout(timer)}
  }
  async function discover(signal){
    const [builtIn,server]=await Promise.all([
      browserStatus(),
      supported()?api('',null,AbortSignal.any([signal,AbortSignal.timeout(6000)])).catch(()=>null):null
    ]);
    const engines=[];
    if(builtIn==='available')engines.push({provider:'browser',name:'Browser AI'});
    for(const model of server?.models||[])engines.push({provider:'ollama',name:'Ollama · '+model,model});
    if(server?.local&&globalThis.Worker&&globalThis.WebAssembly)engines.push({provider:'local',name:'RAVEN Mini'});
    if(server?.openai)engines.push({provider:'openai',name:'OpenAI · Cloud'});
    return {engines,builtIn,server};
  }
  async function browser(messages,signal,progress,write){
    const session=await globalThis.LanguageModel.create({...options,signal,
      initialPrompts:[{role:'system',content:system},...messages.slice(0,-1)],
      monitor(m){m.addEventListener('downloadprogress',e=>progress?.(Math.round(e.loaded*100)))}
    });
    try{
      if(!messages.length)return;
      const prompt=messages.at(-1).content;
      if(!write||!session.promptStreaming)return await session.prompt(prompt,{signal});
      let text='';
      for await(const delta of session.promptStreaming(prompt,{signal})){
        signal.throwIfAborted();text+=delta;write(delta);
      }
      return text;
    }finally{session.destroy()}
  }
  let worker,idle,cancelPending;
  function release(){
    clearTimeout(idle);
    if(cancelPending)return cancelPending();
    worker?.terminate();worker=null;
  }
  function warm(engine){
    if(engine?.provider!=='local'||worker||globalThis.document?.hidden)return;
    try{
      const session=worker=new Worker('/api/mini/worker.js',{type:'module'});
      const discard=()=>{if(session===worker)release()};
      session.onerror=discard;
      session.onmessage=e=>{if(e.data.error)discard()};
      idle=setTimeout(discard,90000);
      session.postMessage({warm:true});
    }catch{release()}
  }
  function mini(messages,signal,write){
    if(messages.at(-1).content.length>2000)throw Error('Use a shorter message with RAVEN Mini, up to 2,000 characters.');
    const recent=messages.slice();
    while(recent.length>1&&recent.reduce((n,m)=>n+m.content.length,0)>3400)recent.splice(0,2);
    clearTimeout(idle);
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      if(cancelPending)throw Error('Please wait for the current response.');
      const active=worker??=new Worker('/api/mini/worker.js',{type:'module'});
      const finish=(answer)=>{
        if(worker!==active||cancelPending!==cancel)return;
        cancelPending=null;
        clearTimeout(timeout);signal.removeEventListener('abort',cancel);
        if(!answer){release();reject(Error('Mini could not answer. Check available memory, shorten the question or choose another model.'));return}
        worker.onmessage=worker.onerror=null;
        idle=setTimeout(release,60000);
        resolve(answer);
      };
      const cancel=()=>finish(null),timeout=setTimeout(cancel,180000);
      cancelPending=cancel;
      signal.addEventListener('abort',cancel,{once:true});
      active.onerror=cancel;
      active.onmessage=e=>{
        if(active!==worker||cancelPending!==cancel||e.data.ready)return;
        if(typeof e.data.delta==='string'){write?.(e.data.delta);return}
        finish(e.data.answer);
      };
      try{
        active.postMessage([{role:'system',content:'You are RAVEN. Be concise. No live web or device access. Never invent readings.'},...recent]);
      }catch{cancel()}
    });
  }
  async function reply(engine,messages,signal,write){
    if(engine.provider==='local')return mini(messages,signal,write);
    if(engine.provider==='browser')return browser(messages,signal,null,write);
    const {provider,model}=engine;
    return (await api('',{provider,model,messages},signal)).answer;
  }
  return {discover,reply,supported,release,warm,
    install:(signal,progress)=>browser([],signal,progress),
    pull:(model,signal)=>api('/pull',{model,confirm:true},signal)};
})();
