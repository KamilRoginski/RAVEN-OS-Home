'use strict';
globalThis.RavenConversation=(()=>{
  let current=null;
  const engine=globalThis.RavenAssistant;
  const language=globalThis.RavenReasoning;
  const button=(key,title,attrs='')=>'<button type="button" data-rc="'+key+'" '+attrs+'>'+title+'</button>';
  function open(){
    if(current?.el.isConnected&&modal.open){current.focus();return}
    document.body.classList.remove('menu');
    RavenAdvisor.reset();RavenIntelligence.reset();
    const hour=new Date().getHours();
    const greeting=hour<5?'Still up?':hour<12?'Good morning.':hour<18?'Good afternoon.':'Good evening.';
    showModal('assistant','Ask RAVEN','<div class="rc" data-phase="idle">'+
      '<div class="rcBar"><div class="rcScope" role="group" aria-label="Answer from">'+
      ['Auto','Home','General'].map(s=>button(s.toLowerCase(),s,'aria-pressed="'+(s==='Auto')+'"')).join('')+'</div>'+
      button('engine','Checking AI…','class="rcEngine" aria-label="AI settings" aria-expanded="false"')+'</div>'+
      '<div class="rcSettings" hidden></div>'+
      '<div class="rcHero"><canvas aria-hidden="true"></canvas><h3>'+greeting+' What’s on your mind?</h3>'+
      '<p></p><div class="prompts"></div></div>'+
      '<div id="chat" role="log" aria-label="Conversation" aria-live="polite"></div>'+
      '<div class="rcFoot"><div id="speechStatus" role="status"><span></span>'+button('stop','Stop','hidden')+'</div>'+
      '<form id="command"><input id="query" aria-label="Ask a question" maxlength="4000" autocomplete="off" required>'+
      button('mic',icon('mic',19),'class="iconBtn" aria-label="Dictate message" title="Dictate message"')+
      '<button class="iconBtn primary" aria-label="Submit command" type="submit">'+icon('send',19)+'</button></form>'+
      '<div class="rcActions">'+button('wake','Hey RAVEN','title="Listen on this device for Hey RAVEN while chat is open"')+
      button('hands','Hands-free')+button('speak','Read aloud')+button('new','New chat')+'</div>'+
      '<small></small></div></div>');
    const el=modal.querySelector('.rc'),find=s=>el.querySelector(s),key=s=>find('[data-rc="'+s+'"]');
    const chat=find('#chat'),query=find('#query'),hint=find('.rcHero p'),status=find('#speechStatus span'),settings=find('.rcSettings');
    const orb=RavenCore.mount(find('canvas'));
    const lifetime=new AbortController();
    let choice=null,info=null,busy=null,setup=null,history=[],previous=null,mode='auto',phase='idle',live=true,checking=0;
    let partial=null,discovering;
    const valid=()=>live&&el.isConnected&&modal.open;
    const focus=()=>{if(valid()&&settings.hidden)query.focus({preventScroll:true})};
    function paint(message=''){
      if(!valid())return;
      const active=busy?'thinking':phase;
      el.dataset.phase=active;orb.phase(active);
      key('stop').hidden=active==='idle'&&!voice.handsFree&&!voice.checking;
      key('mic').disabled=!!busy||!voice.canListen;
      key('hands').disabled=!voice.canSpeak||!voice.canListen||!!busy;
      const cloud=choice?.provider==='openai'&&mode==='general';
      key('wake').disabled=!!busy||cloud;
      key('wake').textContent=voice.canInstall?'Install voice':'Hey RAVEN';
      key('wake').setAttribute('aria-pressed',String(voice.wake));
      key('speak').disabled=!voice.canSpeak;
      key('mic').setAttribute('aria-pressed',String(phase==='listening'));
      key('hands').setAttribute('aria-pressed',String(voice.handsFree&&!voice.wake));
      key('speak').setAttribute('aria-pressed',String(!!state.spoken));
      find('[type="submit"]').disabled=!!busy;
      el.dataset.cloud=String(cloud);
      const source=state.household?'Read only':'Simulation';
      status.textContent=message||(busy?'Thinking…':mode==='home'?'Home · '+source:cloud?'Cloud · Sends your general chat to OpenAI':choice?.provider==='openai'?'Cloud paused · Switch to General to use it':choice?'Ready · '+choice.name:'Local tools ready · Choose AI settings for more');
      find('.rcFoot small').textContent=voice.wake?'Local listening · Stops after five idle minutes or when you leave chat.':
        (voice.canListen?'Voice may use browser speech services. ':'Type to chat. ')+(cloud?'API costs may apply.':'Chat clears on close.');
    }
    const voice=RavenVoice.create({
      onState(s,message){phase=s;paint(message)},
      onText(text,auto){
        if(!valid()||busy||!settings.hidden)return;
        query.value=text;
        if(auto)submit(text,true);else focus();
      }
    });
    function prompts(){
      const general=mode==='general';
      const list=previous==='general'&&mode!=='home'?['Give me an example','Explain it simply','Go deeper','Make a checklist']:
        previous==='home'&&!general?['Compare usage','Device health','Weather and patrol','Home briefing']:
        general?['18% of 245','72 °F in °C','Time in Tokyo','Explain a black hole']:
        mode==='home'?['Home briefing','Compare usage','Device health','Check my backup runtime']:
        ['Home briefing','Check my backup runtime','Time in Tokyo','Explain a black hole'];
      find('.prompts').innerHTML=list.map((s,i)=>button('example',s,'data-example="'+i+'"')).join('');
      query.placeholder=mode==='home'?'Ask about your home…':general?'Ask anything…':'Ask about anything…';
      hint.textContent=mode==='home'?'Use your local readings and home tools.':choice?
        (general?'Ask a question, then build on the answer.':'From a quick home check to a big idea.'):
        'Home, math and world clocks are ready. Connect AI for open questions.';
      key('engine').textContent=!settings.hidden?'Back to chat':!info?'Checking AI…':choice?.name||'Set up AI';
      key('engine').title=settings.hidden?'AI settings':'Back to chat';
      key('engine').setAttribute('aria-label',key('engine').title);
      key('engine').setAttribute('aria-expanded',String(!settings.hidden));
      for(const s of ['auto','home','general'])key(s).setAttribute('aria-pressed',String(mode===s));
      paint();
    }
    function reset(){
      stop();engine.release();history=[];previous=null;chat.replaceChildren();query.value='';
      el.classList.remove('hasChat');
      RavenAdvisor.reset();RavenIntelligence.reset();
      prompts();focus();
    }
    function configure(message=''){
      const models=info?.engines||[];
      const downloadable=['downloadable','downloading'].includes(info?.builtIn);
      settings.innerHTML='<h3>Choose your intelligence</h3>'+
        '<p>Home answers use local tools. General chat remembers up to seven recent exchanges until you close it or start over.</p>'+
        (models.length?'<label>Answer engine<select aria-label="Answer engine"><option value="">Local tools only</option>'+
          models.map((m,i)=>'<option value="'+i+'" '+(m===choice?'selected':'')+'>'+esc(m.name)+'</option>').join('')+'</select></label>':'')+
        (models.some(m=>m.provider==='openai')?'<p>Choosing OpenAI enables cloud requests in General mode for this session. The text you send and recent general turns go to OpenAI. API charges may apply. Home results stay out of chat requests.</p>':'')+
        (models.some(m=>m.provider==='local')?'<p>RAVEN Mini loads locally while you type. It releases memory when you close this chat. Short questions work best.</p>':'')+
        '<p>Hey RAVEN listens for the wake phrase while chat is open. It requires on-device English recognition and pauses when the page is hidden. Say “stop listening” or press Stop to turn it off.</p>'+
        (downloadable?'<h3>Browser AI</h3><p>Download your browser’s language model for English chat on this device. This can take several gigabytes.</p>'+button('install','Download browser AI','class="secondary"'):'')+
        (info?.server?.ollama?
          (!info.server.models.includes(info.server.pullModel)?'<h3>Ollama</h3><p>Install Gemma 3 1B on this computer through Ollama. The download is about 810 MB.</p>'+button('pull','Download Gemma 3','class="secondary"'):''):
          '<h3>Local AI with Ollama</h3><p>'+(engine.supported()?'Start Ollama on this computer, then select Refresh.':'Use RAVEN on a desktop or its local server to connect to Ollama.')+' <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">Get Ollama</a></p>')+
        (!info?.server?.openai&&engine.supported()?'<p>For optional cloud chat, set OPENAI_API_KEY in the environment where you launch RAVEN and restart it. Never paste a key into chat.</p>':'')+
        '<p>AI can make mistakes and has no live web access. It can’t control devices. Voice may use browser speech services.</p>'+
        '<p role="status">'+esc(message)+'</p>'+button('refresh','Refresh','class="secondary"')+button('engine','Back to chat','class="secondary"');
      const select=find('select');
      if(select)select.onchange=()=>{
        engine.release();choice=models[select.value]||null;history=[];previous=null;
        if(choice?.provider==='openai')mode='general';
        prompts();
        find('.rcSettings [role=status]').textContent=choice?choice.name+' selected.':'Using local tools only.';
      };
    }
    function toggleSettings(){
      if(setup){setup.abort();setup=null}
      stop();settings.hidden=!settings.hidden;
      el.classList.toggle('configuring',!settings.hidden);
      if(!settings.hidden){configure();settings.scrollTop=0}else{focus();if(mode!=='home')engine.warm(choice)}
      prompts();
    }
    async function discover(force=false){
      const epoch=++checking;
      const data=await engine.discover(lifetime.signal);
      if(!valid()||epoch!==checking)return;
      const prev=choice;
      choice=data.engines.find(m=>prev&&m.provider===prev.provider&&m.model===prev.model)||
        ((!info||force)?data.engines.find(m=>m.provider!=='openai'):null)||null;
      if(prev?.provider!==choice?.provider||prev?.model!==choice?.model)history=[];
      info=data;
      if(settings.hidden&&mode!=='home')engine.warm(choice);
      prompts();
      if(!settings.hidden)configure(choice?'Ready · '+choice.name:'Choose a model or use local tools.');
    }
    async function install(browser){
      if(setup)return;
      const task=setup=new AbortController();
      const p=find('.rcSettings [role=status]');
      p.textContent='Downloading the model…';p.scrollIntoView({block:'nearest'});
      for(const b of settings.querySelectorAll('button:not([data-rc=engine]),select'))b.disabled=true;
      try{
        if(browser)await engine.install(task.signal,n=>p.textContent='Downloading · '+n+'%');
        else await engine.pull(info.server.pullModel,task.signal);
        if(!task.signal.aborted)await discover(true);
      }catch(e){if(!task.signal.aborted)configure(browser?'Browser AI could not start. Check model support and free space.':e.message)}
      finally{if(setup===task)setup=null}
    }
    function stop(){
      if(busy){
        busy.abort();busy=null;
        partial?.remove();partial=null;
        if(!query.value)query.value=busyText;
        if(chat.lastElementChild?.classList.contains('myMsg'))chat.lastElementChild.remove();
        el.classList.toggle('hasChat',!!chat.children.length);
      }
      voice.stop();phase='idle';paint();
    }
    let busyText='';
    function stream(request,source,delta){
      if(!valid()||busy!==request||request.signal.aborted||!delta)return;
      const follow=!partial||chat.scrollHeight-chat.scrollTop-chat.clientHeight<48;
      if(!partial){
        partial=document.createElement('div');partial.className='reply rcStreaming';
        partial.setAttribute('aria-hidden','true');
        const content=document.createElement('div'),label=document.createElement('div');
        content.className='rcText';label.className='rcSource';label.textContent=source;
        partial.append(content,label);chat.append(partial);
        status.textContent='Responding…';
      }
      partial.firstChild.append(delta);
      if(follow)chat.scrollTop=chat.scrollHeight;
    }
    function add(text,source,{tools=false,retry='',setupLink=false}={}){
      const box=document.createElement('div');box.className='reply';
      const content=document.createElement('div');content.className='rcText';content.textContent=text;
      const label=document.createElement('div');label.className='rcSource';label.textContent=source;
      box.append(content,label);chat.append(box);
      if(tools)RavenIntelligence.offer(chat);
      const buttons=document.createElement('div');buttons.className='rcTools';
      buttons.innerHTML=button('copy','Copy')+(retry?button('retry','Try again'):'')+(setupLink?button('engine','AI settings'):'');
      buttons.querySelector('[data-rc=copy]').onclick=async e=>{
        const target=e.currentTarget;
        try{await navigator.clipboard.writeText(text);target.textContent='Copied'}
        catch{getSelection().selectAllChildren(content);target.textContent='Selected'}
      };
      if(retry)buttons.querySelector('[data-rc=retry]').onclick=()=>{query.value=retry;focus()};
      box.append(buttons);chat.scrollTop=chat.scrollHeight;
      if(box.offsetHeight>chat.clientHeight)chat.scrollTop+=box.getBoundingClientRect().top-chat.getBoundingClientRect().top;
    }
    async function submit(raw,auto=false){
      const text=raw.trim();
      if(!valid()||!settings.hidden||busy||!text)return;
      if(!auto)voice.stop();
      if(text.length>4000){voice.stop();paint('Shorten your message to 4,000 characters.');return}
      const interceptReply=(answer,source='RAVEN')=>{
        if(!valid()||typeof answer!=='string')return;
        const msg=document.createElement('div');msg.className='myMsg';msg.textContent=text;chat.append(msg);
        el.classList.add('hasChat');query.value='';previous='home';prompts();
        add(answer,source);voice.speak(answer,!!state.spoken);
      };
      if(globalThis.RavenNext?.intercept?.(text,mode,auto,interceptReply))return;
      const item=document.createElement('div');item.className='myMsg';item.textContent=text;chat.append(item);
      el.classList.add('hasChat');query.value='';chat.scrollTop=chat.scrollHeight;
      const intent=ravenCommand(text),target=language.scope(text,mode,previous,intent);
      const quick=mode==='home'?null:language.quick(text);
      const request=busy=new AbortController();busyText=text;paint();
      let result,source,tools=false,reason='',setupLink=false;
      try{
        if(quick){result=quick.answer;source=quick.source;previous='quick'}
        else if(target==='home'){
          const local=homeReply(text,intent);
          if(!valid())return;
          result=local.reply;tools=local.offer;source=local.source;previous='home';
        }else{
          if(!info)await (discovering??=discover());
          if(!valid()||request.signal.aborted)return;
          if(!choice||choice.provider==='openai'&&mode!=='general'){
            reason=choice?'Switch to General to send a question to OpenAI. Auto keeps your text on this device.':'I need a language model for that. Open AI settings to connect one, then try your question again.';
            setupLink=true;
          }else{
            source=choice.name;
            const turns=language.context(history,text);
            const prompted=choice.provider==='openai'?turns:(globalThis.RavenMemory?.context?.(turns)??turns);
            result=await engine.reply(choice,prompted,request.signal,delta=>stream(request,source,delta));
            if(!valid()||request.signal.aborted)return;
            if(typeof result!=='string'||!result.trim())throw Error();
            result=result.trim();history.push([text,result]);history=history.slice(-7);previous='general';
          }
        }
      }catch(error){
        if(request.signal.aborted||!valid())return;
        reason=error instanceof Error&&error.name==='Error'&&error.message?error.message:'I couldn’t get an answer. Try a shorter prompt or check AI settings.';
        setupLink=target==='general';
      }finally{if(busy===request){busy=null;partial?.remove();partial=null}}
      if(!valid()||request.signal.aborted)return;
      paint();
      if(reason){voice.stop();add(reason,'RAVEN',{retry:text,setupLink})}
      else{prompts();add(result,source,{tools});voice.speak(result,!!state.spoken)}
      if(!auto)focus();
    }
    el.addEventListener('click',e=>{
      const b=e.target.closest('button[data-rc]');if(!b)return;
      const id=b.dataset.rc;
      if(['auto','general','home'].includes(id)){
        stop();mode=id;
        if(id==='home')engine.release();else engine.warm(choice);
        prompts();focus();return;
      }
      if(id==='engine')toggleSettings();
      if(id==='new')reset();
      if(id==='example')submit(b.textContent);
      if(id==='wake')voice.toggleWake();
      if(id==='hands')voice.toggleHandsFree();
      if(id==='mic')voice.listen();
      if(id==='speak'){voice.stop();state.spoken=!state.spoken;persist();paint()}
      if(id==='stop'){stop();focus()}
      if(id==='refresh')discover(true);
      if(id==='install'||id==='pull')install(id==='install');
    });
    query.addEventListener('input',()=>{
      if(phase!=='idle'||voice.handsFree||voice.checking)voice.stop();
      if(!busy&&mode!=='home')engine.warm(choice);
    });
    const self=current={el,focus,submit};
    RavenStudio.lifetime(el,()=>{
      live=false;busy?.abort();setup?.abort();lifetime.abort();history=[];
      engine.release();voice.destroy();orb.destroy();
      if(current===self)current=null;
    });
    prompts();focus();discovering=discover();
    globalThis.RavenNext?.bind?.(el,submit);
  }
  return {open,send:text=>current?.submit(text)};
})();
