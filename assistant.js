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
  async function browser(messages,signal,progress){
    const session=await globalThis.LanguageModel.create({...options,signal,
      initialPrompts:[{role:'system',content:system},...messages.slice(0,-1)],
      monitor(m){m.addEventListener('downloadprogress',e=>progress?.(Math.round(e.loaded*100)))}
    });
    try{
      if(messages.length)return await session.prompt(messages.at(-1).content,{signal});
    }finally{session.destroy()}
  }
  let worker,idle;
  function release(){
    clearTimeout(idle);
    worker?.terminate();worker=null;
  }
  function mini(messages,signal){
    if(messages.at(-1).content.length>2000)throw Error('Use a shorter message with RAVEN Mini, up to 2,000 characters.');
    const recent=messages.slice();
    while(recent.length>1&&recent.reduce((n,m)=>n+m.content.length,0)>3400)recent.splice(0,2);
    clearTimeout(idle);
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      worker??=new Worker('/api/mini/worker.js',{type:'module'});
      const finish=(answer)=>{
        clearTimeout(timeout);signal.removeEventListener('abort',cancel);
        if(!answer){release();reject(Error('Mini could not answer. Check available memory, shorten the question or choose another model.'));return}
        worker.onmessage=worker.onerror=null;
        idle=setTimeout(release,60000);
        resolve(answer);
      };
      const cancel=()=>finish(null),timeout=setTimeout(cancel,180000);
      signal.addEventListener('abort',cancel,{once:true});
      worker.onerror=cancel;worker.onmessage=e=>finish(e.data.answer);
      worker.postMessage([{role:'system',content:'You are RAVEN, a helpful assistant. Answer clearly and concisely. You have no live web or device access. Do not invent home readings.'},...recent]);
    });
  }
  async function reply(engine,messages,signal){
    if(engine.provider==='local')return mini(messages,signal);
    if(engine.provider==='browser')return browser(messages,signal);
    const {provider,model}=engine;
    return (await api('',{provider,model,messages},signal)).answer;
  }
  return {discover,reply,supported,release,
    install:(signal,progress)=>browser([],signal,progress),
    pull:(model,signal)=>api('/pull',{model,confirm:true},signal)};
})();
