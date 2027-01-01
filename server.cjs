'use strict';
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {spawn}=require('node:child_process');
const {createBridge}=require('./homey.cjs');
const {createBrain}=require('./brain.cjs');
const {cleanCopy}=require('./release.cjs');
const hasOffice=fs.existsSync(path.join(__dirname,'office','index.html'));
const personal=['personal.html','personal.js'].every(name=>fs.existsSync(path.join(__dirname,'home',name)));
const types={'.html':'text/html; charset=utf-8','.svg':'image/svg+xml','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png','.cjs':'application/octet-stream','.webmanifest':'application/manifest+json'};
// A public installation has its own browser origin, separate from the private office.
const port=personal||hasOffice?8792:8793;
const base='127.0.0.1:'+port;
const bridge=createBridge({host:base});
const brain=createBrain({host:base});
const startPage=personal?'/home/personal.html':'/home/';
const home='http://'+base+startPage;
const policy=[
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https://geocoding-api.open-meteo.com https://api.open-meteo.com https://get.geojs.io", "img-src 'self' blob: data:", "media-src blob:", "font-src 'self'",
  "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'", "manifest-src 'self'"
].join('; ');
function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Referrer-Policy','same-origin');
  if(req.headers.host!==base||(req.headers.origin&&req.headers.origin!=='http://'+base))return res.writeHead(403).end();
  if(req.url==='/api/brain'||req.url==='/api/brain/pull')return brain(req,res);
  if(req.url.startsWith('/api/mini/'))return require('./localai.cjs').serve(req,res);
  if(req.url.startsWith('/homey/'))return bridge(req,res);
  if(req.method!=='GET')return res.writeHead(405).end();
  // The host and origin guards above keep this private endpoint on loopback.
  // No hostnames, adapter names, MAC addresses or network probes are needed.
  if(personal&&req.url==='/network-info'){
    if(req.headers['x-raven-network']!=='local'||(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'))
      return res.writeHead(403).end();
    const addresses=new Set();
    try{
      for(const row of Object.values(require('node:os').networkInterfaces()).flat()){
        if(!row||row.internal||row.family!=='IPv4')continue;
        if(/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(row.address))addresses.add(row.address);
      }
    }catch{ /* A device may have no readable private interfaces. */ }
    return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({addresses:[...addresses]}));
  }
  if(req.url==='/'||(personal&&req.url==='/home/'))return res.writeHead(302,{Location:startPage}).end();
  if(req.url==='/clean-copy'){
    if(req.headers['x-raven-copy']!=='download')return res.writeHead(403).end();
    try{
      const zip=cleanCopy(__dirname);
      return res.writeHead(200,{'Content-Type':'application/zip','Content-Length':zip.length,
        'Content-Disposition':'attachment; filename="RAVEN_OS_Homey.zip"'}).end(zip);
    }catch{return res.writeHead(409).end('The original release could not be verified.')}
  }
  if(!hasOffice&&(req.url.startsWith('/office/')||req.url==='/agent-reports'))return res.writeHead(404).end();
  if(req.url.startsWith('/home/'))res.setHeader('Content-Security-Policy',policy);
  if(req.url==='/agent-reports'){
    try{
      const dir=path.join(__dirname,'feed');
      if(!fs.existsSync(dir))return res.writeHead(200,{'Content-Type':'application/json'}).end('[]');
      const data=fs.readdirSync(dir,{withFileTypes:true}).filter(x=>x.isFile()&&/^[a-zA-Z0-9_-]+\.json$/.test(x.name)).slice(0,100).map(x=>{
       const p=path.join(dir,x.name);if(fs.statSync(p).size>1500000)return null;
       try{return JSON.parse(fs.readFileSync(p,'utf8'))}catch{return null}
      }).filter(Boolean);
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(data));
    }catch{return res.writeHead(503).end()}
  }
  const route=req.url.replace(/\/$/,'/index.html');
  if(!/^\/(office|home)\/(assets\/)?[a-zA-Z0-9_-]+(\.[a-z]+)?$/.test(route))return res.writeHead(404).end();
  const file=path.join(__dirname,route);
  if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'text/plain'});res.end(fs.readFileSync(file));
}
module.exports=handler;
if(require.main===module){
  const server=http.createServer(handler);
  server.on('error',err=>{
    console.error(err.code==='EADDRINUSE'
      ? 'Port '+port+' is in use. Stop the other server and try again.'
      : 'Could not start the RAVEN local server. Check local network permissions.');
    process.exitCode=1;
  });
  server.listen(port,'127.0.0.1',()=>{
    console.log('Home dashboard  '+home);
    if(hasOffice)console.log('Agent office    http://'+base+'/office/');
    console.log('Keep this window open while using RAVEN. Press Ctrl+C to stop.');
    const openOffice=hasOffice&&process.argv.includes('--office');
    if(process.argv.includes('--open')||openOffice){
      const page=openOffice?'http://'+base+'/office/':home;
      const program=process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open';
      const child=spawn(program,[page],{windowsHide:true,stdio:'ignore'});
      child.on('error',()=>console.log('Open '+page+' in your browser.'));
      child.unref();
    }
  });
}

