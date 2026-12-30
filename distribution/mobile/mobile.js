'use strict';
// Executed inside the installed app only. No session data in localStorage.
globalThis.RavenNative=(()=>{
  // @include-meter-filters
  const capacitor=globalThis.Capacitor;
  const nativeApple=capacitor?.isNativePlatform?.()&&capacitor.getPlatform?.()==='ios'
    ? capacitor.Plugins?.RavenHub:null;
  const homeKit=['homeKitHomes','homeKitRead','homeKitClose'].every(k=>typeof nativeApple?.[k]==='function');
  let session=null,timeout,listing=null;
  const failure=(status,message)=>Object.assign(new Error(message),{status});
  const expired=()=>failure(401,'Connection expired. Reconnect your hub.');
  const appleFailure=code=>code===403
    ? failure(403,'Allow RAVEN to access HomeKit in iOS Settings under Privacy & Security, then try again.')
    : code===401
      ? failure(401,'Apple Home access changed. Reconnect and choose your home again.')
      : failure(502,'Apple Home is unavailable. Check the Home app on this device and try again.');
  function closeApple(){
    nativeApple.homeKitClose({}).catch(()=>{});
  }
  function cancelHomes(){
    if(session?.endpoint.provider==='apple'&&!session.until){
      session=null;
      closeApple();
    }
    if(!listing)return;
    listing=null;
    closeApple();
  }
  // Only an explicit user action can start discovery. Keep the returned IDs
  // in memory and accept a selection from this authorization request only.
  async function homes(){
    if(!homeKit)throw failure(400,'Use the RAVEN iOS app for direct Apple Home access.');
    if(session||listing)throw failure(409,'Finish or cancel the current connection first.');
    const request=listing={};
    try{
      const {homes}=await nativeApple.homeKitHomes({});
      if(listing!==request)throw appleFailure(401);
      if(!Array.isArray(homes))throw appleFailure(502);
      const rows=homes.filter(h=>typeof h?.id==='string'&&h.id&&typeof h.name==='string');
      if(!rows.length)throw failure(404,'No homes found. Set up a home in the Apple Home app, then try again.');
      request.ids=new Set(rows.map(h=>h.id));
      return rows.map(({id,name})=>({id,name}));
    }catch(error){
      if(listing===request)cancelHomes();
      if(error.status===404)throw error;
      throw appleFailure(Number(error.code||error.status));
    }
  }
  function forget(){
    clearTimeout(timeout);
    cancelHomes();
    if(session?.endpoint.provider==='apple')closeApple();
    else if(session)session.endpoint.key='';
    session=null;
  }
  async function digest(data){
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  }
  function touch(s){
    clearTimeout(timeout);
    s.until=Date.now()+1800000;
    timeout=setTimeout(()=>{if(s===session)forget()},1800000);
  }
  async function post(action,payload,token){
    const connect=action==='connect';
    const owner=connect?{endpoint:{...payload},token:crypto.randomUUID()}:session;
    if(connect){
      if(session)throw failure(409,'Disconnect the active hub first.');
      if(payload.provider==='apple'){
        if(!homeKit||!listing?.ids?.has(payload.homeId))throw appleFailure(401);
        owner.endpoint={provider:'apple',homeId:payload.homeId};
        listing=null;
      }else if(!['homey','assistant'].includes(payload.provider)||!hmPrivateIP(payload.address)||!payload.key)
        throw failure(400,'Enter a private network address and a hub credential.');
      else cancelHomes();
      session=owner;
    }else if(!owner||token!==owner.token)throw expired();
    if(action==='disconnect'){forget();return {ok:true}}
    if(!connect&&(action!=='read'||Date.now()>=owner.until)){forget();throw expired()}
    const {provider,address,port,hostname,homeId}=owner.endpoint;
    const apple=provider==='apple';
    try{
      const {devices:raw,identity}=apple
        ? await nativeApple.homeKitRead({homeId})
        : await Capacitor.Plugins.RavenHub.read({...owner.endpoint});
      if(session!==owner)throw expired();
      if(apple&&identity!==homeId)throw appleFailure(401);
      const devices=provider==='assistant'?assistantDevices(raw):normalize(raw);
      const watch=!apple&&owner.endpoint.monitor===true?globalThis.RavenMonitor.project(raw,provider):undefined;
      if(!apple&&owner.endpoint.key.length>=8&&JSON.stringify({devices,watch}).includes(owner.endpoint.key))
        throw failure(502,'Invalid device data.');
      if(connect){
        owner.identity=identity;
        // Apple Home assignments only last until disconnect.
        owner.hub=apple?crypto.randomUUID():await digest([provider,address,port,hostname,identity||devices.map(d=>d.id).sort()]);
      }
      if(session!==owner||(!connect&&(Date.now()>=owner.until||owner.identity!==identity)))throw expired();
      touch(owner);
      return {devices,watch,provider,at:new Date().toISOString(),hub:owner.hub,...(connect?{token:owner.token}:{})};
    }catch(error){
      const code=Number(error.code||error.status);
      if(owner===session&&(connect||[401,403].includes(code)))forget();
      if(apple)throw appleFailure(code);
      if(code===401)throw expired();
      if(code===403)throw failure(403,'Hub denied access. Check the credential and permissions.');
      throw failure(502,'Unable to read the hub. Check local network access, HTTPS and the certificate.');
    }
  }
  async function share(data){
    if(session?.endpoint.provider==='apple')throw failure(403,'Apple Home readings stay on this device.');
    const {Filesystem,Share}=Capacitor.Plugins;
    const path='RAVEN-'+crypto.randomUUID()+'.json';
    const {uri}=await Filesystem.writeFile({path,directory:'CACHE',encoding:'utf8',data:JSON.stringify(data,null,2)});
    try{await Share.share({title:'RAVEN readings',files:[uri]})}
    finally{await Filesystem.deleteFile({path,directory:'CACHE'}).catch(()=>{})}
  }
  addEventListener('pagehide',forget);
  return {post,share,homeKit,homes,cancelHomes};
})();
