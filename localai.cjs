'use strict';
const fs=require('node:fs'),path=require('node:path');
const base=path.join(__dirname,'private'),lib=path.join(base,'wasm','node_modules','@wllama','wllama','esm');
const assets=new Map([
  ['/api/mini/index.js',[path.join(lib,'index.js'),'text/javascript']],
  ['/api/mini/core.wasm',[path.join(lib,'wasm','wllama.wasm'),'application/wasm']],
  ['/api/mini/model.gguf',[path.join(base,'ai','qwen2.5-0.5b-instruct-q4_k_m.gguf'),'application/octet-stream']]
]);
function available(){
  try{
    return !process.resourcesPath&&[...assets].every(([url,[file]])=>{
      const s=fs.statSync(file);
      return s.isFile()&&(!url.endsWith('gguf')||s.size===491400032);
    });
  }catch{return false}
}
// A separate worker has local-only networking. It has no DOM, app state or command API.
function infer(){
  let loading;
  async function load(){
    // Load the bundled JavaScript and weights in parallel on loopback.
    const [{Wllama},data]=await Promise.all([
      import('/api/mini/index.js'),
      fetch('/api/mini/model.gguf',{redirect:'error',cache:'no-store'})
    ]);
    if(!data.ok)throw Error('Missing local model');
    const wasm=new Wllama({default:self.location.origin+'/api/mini/core.wasm'},{suppressNativeLog:true,compat:false});
    await wasm.loadModel([await data.blob()],{n_ctx:2048,n_batch:128,n_threads:1,n_gpu_layers:0,warmup:false});
    return wasm;
  }
  self.onmessage=async e=>{
    try{
      const model=await (loading??=load());
      if(e.data?.warm){self.postMessage({ready:true});return}
      let answer='';
      const stream=await model.createChatCompletion({messages:e.data,temperature:0.2,max_tokens:224,
        cache_prompt:true,stream:true});
      for await(const chunk of stream){
        const delta=chunk.choices?.[0]?.delta?.content;
        if(!delta||typeof delta!=='string')continue;
        answer+=delta;self.postMessage({delta});
      }
      if(!answer.trim())throw Error('Empty answer');
      self.postMessage({answer:answer.trim()});
    }catch(error){self.postMessage({error:true})}
  };
}
function serve(req,res){
  if(req.method!=='GET'||req.headers['sec-fetch-site']!=='same-origin'||!available())return res.writeHead(403).end();
  if(req.url==='/api/mini/worker.js'){
    if(req.headers['sec-fetch-dest']!=='worker')return res.writeHead(403).end();
    return res.writeHead(200,{'Content-Type':'text/javascript','Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'self' blob:"}).end('('+infer.toString()+')()');
  }
  const file=assets.get(req.url);
  if(!file)return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':file[1],'Content-Length':fs.statSync(file[0]).size});
  // Avoid thousands of small file reads for local model weights.
  const stream=fs.createReadStream(file[0],{highWaterMark:1024*1024});
  res.once('close',()=>stream.destroy());
  stream.on('error',()=>res.destroy()).pipe(res);
}
module.exports={available,serve};
