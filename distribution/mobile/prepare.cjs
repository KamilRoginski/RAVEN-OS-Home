'use strict';
const fs=require('node:fs'),path=require('node:path');
const {publicFiles}=require('../desktop/prepare.cjs');
function change(src,from,to){
  if(!src.includes(from))throw Error('Dashboard layout changed. Review mobile adaptation for '+from);
  return src.replaceAll(from,()=>to);
}
function prepare(source,out=path.join(__dirname,'www')){
  const files=new Map(publicFiles(source));
  const text=p=>files.get(p).toString('utf8');
  if(fs.existsSync(out))throw Error('Build into a fresh mobile directory.');
  const bridge=text('homey.cjs');
  const filter=bridge.slice(bridge.indexOf('const knownUnits'),bridge.indexOf('async function parseBody'));
  if(!filter.includes('function assistantDevices')||!filter.includes('function normalize')||filter.includes('require('))throw Error('Review meter filtering changes.');
  const runtime=change(fs.readFileSync(path.join(__dirname,'mobile.js'),'utf8'),'// @include-meter-filters','class BridgeError extends Error {}\n'+filter);
  let html=change(text('home/index.html'),'<script defer src="homey-ui.js">','<script defer src="mobile.js"></script>\n  <script defer src="homey-ui.js">');
  html=change(html,'<title>',`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src blob:; connect-src 'self' https://geocoding-api.open-meteo.com https://api.open-meteo.com https://get.geojs.io; manifest-src 'self'; worker-src 'none'; base-uri 'none'; form-action 'none'">\n  <title>`);
  let ui=change(text('home/homey-ui.js'),"const hmHosted=['raven://app','http://127.0.0.1:8792','http://127.0.0.1:8793'].includes(location.origin);","const hmHosted=true;");
  ui=ui.slice(0,ui.indexOf('async function hmPost('))+'const hmPost=(action,payload={},session=hm.session)=>RavenNative.post(action,payload,session);\n'+ui.slice(ui.indexOf('function hmClose()'));
  ui=ui.slice(0,ui.indexOf('function hmSettings(){'))+`function hmSettings(){
    return hmHouseholdPanel()+panel(heading('App privacy')+
      '<p>Photos and meter assignments stay on this device. RAVEN reads your chosen local hub over HTTPS. Disconnect to clear the session. Keep exported readings private.</p>'+
      '<p>The house designer uses the photos or video you choose. Recording may use the camera and microphone. Only images from your clip go into the design. If capture is unavailable, choose an existing file.</p>'+
      (hmDirectApple?'<p>Apple Home readings and assignments stay in memory until you disconnect. RAVEN excludes them from exports. Use iOS privacy settings to revoke HomeKit permission.</p>':'')+
      '<p>Weather searches send the place you enter to Open-Meteo. Weather updates use the coordinates of the place you choose. Check network IP asks GeoJS to estimate your city from your public IP. RAVEN does not save that address.</p>');
  }\n`+ui.slice(ui.indexOf('function hmPins('));
  ui=change(ui,"const local=hmEntities()&&address==='127.0.0.1';","const local=false;");
  ui=change(ui,"const local=input.value.trim()==='127.0.0.1';","const local=false;");
  ui=change(ui,'LAN connections require HTTPS. Use 127.0.0.1 for HTTP on this computer.','Use HTTPS on the same local network as your hub.');
  ui=change(ui,"(hmEntities()?' or 127.0.0.1 for this computer.':'.')","'.'");
  const app=change(text('home/app.js'),"case 'export':{","case 'export':{\n      if(hmAppleActive())return toast('Apple Home readings stay on this device.');\n      if(globalThis.RavenNative)return RavenNative.share(readings());");
  // Native choosers expect MIME types. Request JPEG for the camera only,
  // keeping all supported still formats for existing photos and batches.
  let capture=change(text('home/capture.js'),'accept="video/*,.mov,.mp4,.webm,.m4v"','accept="video/*"');
  capture=change(capture,`accept="'+accept+'" capture="environment"`,`accept="image/jpeg" capture="environment"`);
  files.set('home/capture.js',Buffer.from(capture));
  files.set('home/index.html',Buffer.from(html));
  files.set('home/homey-ui.js',Buffer.from(ui));
  files.set('home/app.js',Buffer.from(app));
  files.set('home/mobile.js',Buffer.from(runtime));
  for(const [name,bytes] of files){
    if(!name.startsWith('home/'))continue;
    const dest=path.join(out,name.slice(5));
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,bytes,{flag:'wx'});
  }
}
module.exports={prepare,change};
