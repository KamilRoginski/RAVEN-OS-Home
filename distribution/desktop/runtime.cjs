'use strict';
const fs=require('node:fs'),path=require('node:path');
const {Readable}=require('node:stream');
const origin='raven://app';
const denied=()=>new Response(null,{status:403});
function reports(folder){
  if(!folder||!fs.existsSync(folder))return [];
  return fs.readdirSync(folder,{withFileTypes:true}).filter(x=>x.isFile()&&/^[a-zA-Z0-9_-]+\.json$/.test(x.name)).slice(0,100).flatMap(x=>{
    try{
      const f=path.join(folder,x.name);
      if(fs.statSync(f).size>1500000)return [];
      const record=JSON.parse(fs.readFileSync(f,'utf8'));
      return record&&(record.kind==='raven-task-v1'||typeof record.id==='string'&&Array.isArray(record.events))?[record]:[];
    }catch{return []}
  });
}
// Adapt Chromium requests to the existing checked routes in memory. No TCP listener.
async function dispatch(request,route,owner=false,folder=null){
  const u=new URL(request.url);
  if(!request.url.startsWith(origin+'/')||u.host!=='app'||u.protocol!=='raven:'||u.username||u.password||u.search)return denied();
  const headers=Object.fromEntries(request.headers);
  if((headers.origin&&headers.origin!==origin)||!['GET','POST'].includes(request.method))return denied();
  const assistant=u.pathname==='/api/brain'||u.pathname==='/api/brain/pull';
  if(request.method==='POST'&&!u.pathname.startsWith('/homey/')&&!assistant)return denied();
  if(owner&&u.pathname==='/agent-reports')return Response.json(reports(folder),{headers:{'Cache-Control':'no-store'}});
  const limit=assistant?65536:16384;
  if(request.method==='POST'&&Number(headers['content-length'])>limit)return new Response(null,{status:413});
  const body=request.method==='POST'?Buffer.from(await request.arrayBuffer()):Buffer.alloc(0);
  if(body.length>limit)return new Response(null,{status:413});
  const req=Readable.from(body.length?[body]:[]);
  const host=owner?'127.0.0.1:8792':'127.0.0.1:8793';
  Object.assign(req,{method:request.method,url:u.pathname,signal:request.signal,headers:{...headers,host,origin:'http://'+host,'content-length':String(body.length)}});
  return new Promise((resolve,reject)=>{
    const fields=new Headers();let status=200;
    const res={
      setHeader(k,v){fields.set(k,v)},
      writeHead(code,h={}){status=code;for(const [k,v] of Object.entries(h))fields.set(k,v);return this},
      end(bytes){resolve(new Response(bytes??null,{status,headers:fields}))}
    };
    Promise.resolve(route(req,res)).catch(reject);
  });
}
module.exports={dispatch,origin,reports};
