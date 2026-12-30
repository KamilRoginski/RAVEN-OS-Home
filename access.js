'use strict';
// A single direct data channel. No route accepts commands, camera, microphone,
// full profiles, house geometry, hub keys or photos. A new invite is needed each time.
globalThis.RavenAccess=(()=>{
  const roles={guest:['sun','outside'],family:['sun','outside','storage','grid']};
  const labels={sun:'Solar',outside:'Outside',storage:'Battery',grid:'Grid'};
  const names={guest:'Guest',family:'Family'};
  const maxAge=5*60*1000,limit=15*60*1000;
  let running;
  function packet(snapshot,role){
    if(!snapshot||!['recorded','sample'].includes(snapshot.source)||!Object.hasOwn(roles,role))return null;
    if(snapshot.source==='recorded'&&Math.abs(Date.now()-snapshot.at)>90000)return null;
    try{return RavenFamily.prepare(snapshot,'Viewer',role,roles[role])}catch{return null}
  }
  function parse(text,role){
    if(typeof text!=='string'||text.length>1500)throw Error('Invalid reading.');
    const data=RavenFamily.validate(JSON.parse(text));
    if(data.role!==role||!Object.hasOwn(roles,role)||data.for!=='Viewer'||data.source==='file'||
      data.source==='recorded'&&Math.abs(Date.now()-data.at)>90000)throw Error('Outdated or unexpected readings.');
    return data;
  }
  const bytes=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
  async function encode(desc,pin,role,session){
    return bytes(await RavenVault.seal({type:desc.type,sdp:desc.sdp,role,session,created:Date.now()},pin));
  }
  async function decode(text,pin,type,session){
    if(typeof text!=='string'||!text.trim()||text.length>36000||!/^[a-f0-9]{32}$/.test(pin))throw Error();
    const d=await RavenVault.unseal(Uint8Array.from(atob(text.trim()),c=>c.charCodeAt(0)),pin);
    if(!d||d.type!==type||!Number.isFinite(d.created)||Math.abs(Date.now()-d.created)>maxAge||
      !Object.hasOwn(roles,d.role)||!/^[a-f0-9]{32}$/.test(d.session)||session&&session!==d.session||
      typeof d.sdp!=='string'||d.sdp.length>22000||!/^m=application /m.test(d.sdp)||/^m=(?!application )/m.test(d.sdp))throw Error();
    return d;
  }
  function secret(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')}
  function stop(){
    const s=running;if(!s)return;running=null;
    clearTimeout(s.deadline);clearInterval(s.timer);
    s.channel?.close();s.pc?.close();s.pin='';s.session='';
    s.box.replaceChildren();s.status.textContent='Session ended. No further updates will be shared.';
  }
  function alive(s){return running===s&&modal.open&&s.box.isConnected}
  const btn=(name,label,cls='secondary')=>'<button type="button" class="'+cls+'" data-link="'+name+'">'+label+'</button>';
  function bind(s,id,fn){
    const button=s.box.querySelector('[data-link="'+id+'"]');
    button.onclick=async()=>{
      button.disabled=true;
      try{await fn()}catch{if(running===s){stop();s.status.textContent='Unable to pair. Check both devices, network and code, then reopen Live sharing.'}}
      finally{button.disabled=false}
    };
  }
  function display(s,d){
    const values={sun:v=>v?'Generating':'Idle',outside:v=>v+' °C',storage:v=>v+'%',grid:v=>['Exporting','Balanced','Importing'][v+1]};
    s.box.replaceChildren();
    s.status.textContent=(d.source==='sample'?'Sample meters':'Live readings')+' · '+names[s.role]+' · '+new Date(d.at).toLocaleTimeString();
    for(const [k,v] of Object.entries(d.fields)){
      const row=document.createElement('p');row.textContent=labels[k]+' · '+values[k](v);s.box.append(row);
    }
  }
  function attach(s,ch){
    if(ch.label!=='readings'||s.channel){ch.close();return}
    s.channel=ch;
    ch.onopen=()=>{
      if(!alive(s))return;
      s.box.replaceChildren();s.status.textContent='Connected. Waiting for fresh readings…';
      clearTimeout(s.deadline);s.deadline=setTimeout(stop,limit);
      s.started=Date.now();
      if(s.host){
        const send=()=>{
          if(!alive(s)||Date.now()-s.started>=limit||ch.readyState!=='open'||s.owner!==hm||hm.hub!==s.hub)return stop();
          const d=packet(RavenFamily.current(),s.role);
          if(!d||d.source!==s.source||ch.bufferedAmount>10000)return stop();
          ch.send(JSON.stringify(d));display(s,d);s.status.textContent='Sharing · '+s.status.textContent;
        };
        s.timer=setInterval(send,5000);send();
      }else{
        s.latest=Date.now();s.timer=setInterval(()=>{if(!alive(s)||Date.now()-s.latest>20000||Date.now()-s.started>=limit)stop()},5000);
      }
    };
    ch.onmessage=e=>{
      if(!alive(s))return;
      if(s.host)return stop();
      try{display(s,parse(e.data,s.role));s.latest=Date.now()}catch{stop()}
    };
    ch.onclose=ch.onerror=()=>{if(running===s)stop()};
  }
  async function describe(s,desc){
    const pc=s.pc;await pc.setLocalDescription(desc);
    if(pc.iceGatheringState!=='complete')await new Promise((ok,no)=>{
      const timer=setTimeout(()=>no(Error()),15000);
      pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete'){clearTimeout(timer);ok()}};
      if(pc.iceGatheringState==='complete'){clearTimeout(timer);ok()}
    });
    return encode(pc.localDescription,s.pin,s.role,s.session);
  }
  function output(s,token){
    s.box.querySelector('[data-token]').value=token;
    bind(s,'copy',async()=>{
      const el=s.box.querySelector('[data-token]');el.select();
      try{await navigator.clipboard.writeText(el.value);s.status.textContent='Copied. Only send this to the intended viewer or host.'}
      catch{s.status.textContent='Copy the selected text and share it privately.'}
    });
  }
  function failPair(s){
    if(running!==s)return;
    stop();
    s.status.textContent='Could not reach the other device. Try a network that permits local device discovery or share an encrypted summary.';
    s.box.innerHTML=btn('fallback','Use encrypted summary');
    s.box.querySelector('[data-link=fallback]').onclick=()=>s.host?RavenFamily.open():RavenFamily.read();
  }
  function connect(s){
    s.pc=new RTCPeerConnection({iceServers:[]});
    s.pc.onconnectionstatechange=()=>{if(running===s&&s.pc.connectionState==='failed')failPair(s)};
    s.deadline=setTimeout(()=>failPair(s),maxAge);
  }
  const out='<textarea data-token readonly aria-label="Pairing message"></textarea>'+btn('copy','Copy message');
  const input='<label>Message from the other device<textarea data-peer maxlength="36000"></textarea></label>';
  function open(){
    stop();
    showModal('suiteDialog','Live sharing','<div class="liveAccess"><p>Share selected readings with one person for up to 15 minutes. Keep both windows open on the same network or a compatible private VPN. Pairing can reveal network addresses to the other device.</p>'+
      '<p role="status"></p><section></section>'+btn('end','End session','link')+'</div>');
    const box=modal.querySelector('.liveAccess section'),status=modal.querySelector('[role=status]');
    if(!globalThis.RTCPeerConnection||!crypto.subtle){status.textContent='Direct sharing is unavailable here. Use an encrypted family view.';modal.querySelector('[data-link=end]').remove();return}
    const s=running={box,status};
    modal.addEventListener('close',()=>{if(running===s)stop()},{once:true});
    modal.querySelector('[data-link=end]').onclick=()=>{stop();closeModal()};
    box.innerHTML='<label>Share as<select><option value="guest">Guest · solar status and temperature</option><option value="family">Family · also battery and grid direction</option></select></label>'+
      '<div class="buttons">'+btn('host','Create invitation','primary')+btn('join','Join a session')+'</div>';
    bind(s,'host',async()=>{
      s.role=box.querySelector('select').value;
      const d=packet(RavenFamily.current(),s.role);
      if(!d){status.textContent='Connect a hub with an available reading or use sample meters first.';return}
      s.host=true;s.owner=hm;s.hub=hm.hub;s.source=d.source;s.pin=secret();s.session=secret();
      connect(s);attach(s,s.pc.createDataChannel('readings'));
      status.textContent='Preparing a one-time invitation…';
      const text=await describe(s,await s.pc.createOffer());if(!alive(s))return;
      status.textContent='Send the invitation privately. Give the code separately to the person you trust. Both expire in five minutes.';
      box.innerHTML=out+'<label>Separate code<input readonly data-code></label>'+input+btn('approve','Start sharing','primary');
      box.querySelector('[data-code]').value=s.pin;output(s,text);
      bind(s,'approve',async()=>{
        const answer=await decode(box.querySelector('[data-peer]').value,s.pin,'answer',s.session);
        if(answer.role!==s.role||!alive(s))throw Error();
        box.replaceChildren();status.textContent='Connecting…';clearTimeout(s.deadline);s.deadline=setTimeout(()=>failPair(s),22000);
        await s.pc.setRemoteDescription(answer);
      });
    });
    bind(s,'join',async()=>{
      box.innerHTML=input+'<label>Separate code<input type="password" maxlength="32" autocomplete="off"></label>'+btn('answer','Create reply','primary');
      bind(s,'answer',async()=>{
        s.pin=box.querySelector('input').value.trim();
        const d=await decode(box.querySelector('[data-peer]').value,s.pin,'offer');
        if(!alive(s))return;
        s.role=d.role;s.session=d.session;connect(s);s.pc.ondatachannel=e=>attach(s,e.channel);
        await s.pc.setRemoteDescription(d);
        const text=await describe(s,await s.pc.createAnswer());if(!alive(s))return;
        status.textContent='Send this reply back to the host. They must approve before you can see readings.';
        box.innerHTML=out;output(s,text);
      });
    });
  }
  if(typeof window!=='undefined')window.addEventListener?.('pagehide',stop);
  if(typeof module!=='undefined'&&module.exports)module.exports={encode,decode,packet,parse};
  return {open,stop};
})();
