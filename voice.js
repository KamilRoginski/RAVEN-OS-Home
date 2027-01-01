'use strict';
globalThis.RavenVoice=(()=>{
  // Short utterances allow long replies to play on engines that cut off speech.
  function phrases(text){
    const words=String(text).replace(/```[\s\S]*?(?:```|$)/g,' The code is in the chat. ')
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi,'$1')
      .replace(/https?:\/\/\S+/gi,'link in chat').replace(/[*#`]+/g,'').trim().split(/\s+/);
    const parts=[];
    let line='';
    for(const word of words){
      if(line&&(line.length+word.length>155||(/[.!?]$/.test(line)&&line.length>70))){
        parts.push(line);line='';
      }
      line+=(line?' ':'')+word;
    }
    if(line)parts.push(line);
    return parts;
  }
  function create({onState=()=>{},onText=()=>{},lang='en-US'}={}){
    const Speech=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
    const synth=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance;
    const canListen=typeof Speech==='function';
    const canSpeak=typeof Utterance==='function'&&typeof synth?.speak==='function'&&typeof synth.cancel==='function';
    let mic=null,reply=null,timer=null,auto=false,closed=false;
    function halt(){
      // Invalidate ownership before abort/cancel, which may dispatch events synchronously.
      clearTimeout(timer);
      const current=mic,talking=reply;
      mic=reply=null;
      if(current)try{current.abort()}catch{}
      if(talking)try{synth.cancel()}catch{}
    }
    function finish(message=''){
      if(closed)return;
      auto=false;
      halt();
      onState('idle',message);
    }
    function begin(){
      if(closed||document.hidden)return finish();
      halt();
      if(!canListen)return finish('Voice input is unavailable here. You can still type.');
      try{
        const r=mic=new Speech();
        r.lang=lang;r.interimResults=false;r.continuous=false;
        r.onresult=event=>{
          if(mic!==r)return;
          const text=Array.from(event.results).filter(row=>row.isFinal!==false)
            .map(row=>row[0]?.transcript||'').join(' ').trim();
          if(!text)return;
          if(document.hidden)return finish();
          if(auto&&/^(?:raven[, ]+)?(?:stop listening|stop hands[ -]?free|end voice chat)[.!?]*$/i.test(text))
            return finish('Hands-free mode off.');
          halt();
          onState('idle',auto?'':'Review your words and press Send.');
          onText(text,auto);
        };
        r.onerror=event=>{
          if(mic!==r)return;
          const messages={
            'not-allowed':'Microphone access denied. Allow it in your browser or type here.',
            'service-not-allowed':'Speech recognition is disabled here. Type your question.',
            'audio-capture':'Microphone unavailable. Check your audio input or type here.',
            'network':'Speech service unavailable. Try again or type your question.',
            'no-speech':'No speech detected. Tap the microphone to try again.'
          };
          finish(messages[event.error]||'Voice input stopped. Try again or type here.');
        };
        r.onend=()=>{if(mic===r)finish('Listening stopped.')};
        r.start();
        if(mic===r){
          timer=setTimeout(()=>{if(mic===r)finish('Listening timed out.')},45000);
          onState('listening',auto?'Listening. Say “stop listening” to finish.':'Listening. Tap again to finish.');
        }
      }catch{finish('Unable to start listening. Check microphone permissions or type here.')}
    }
    function listen(){
      if(closed)return;
      if(auto&&mic)return finish('Hands-free mode off.');
      auto=false;
      if(!mic)return begin();
      // A second tap finishes dictation, whereas Stop discards it immediately.
      const r=mic;
      clearTimeout(timer);
      timer=setTimeout(()=>{if(mic===r)finish('Listening stopped.')},3500);
      try{r.stop()}catch{finish('Listening stopped.')}
    }
    function toggleHandsFree(){
      if(closed)return;
      if(auto)return finish('Hands-free mode off.');
      if(!canSpeak||!canListen)return finish('Hands-free mode needs voice input and spoken replies.');
      auto=true;
      begin();
    }
    function speak(text,enabled){
      if(closed)return;
      if(document.hidden)return finish();
      if(!enabled&&!auto){if(mic||reply)finish();return}
      halt();
      if(!canSpeak)return finish('Spoken replies are unavailable here.');
      const lines=phrases(text);
      if(!lines.length)return finish();
      let voice;
      try{
        const local=(synth.getVoices?.()||[]).filter(v=>v.localService);
        voice=local.find(v=>v.lang===lang)||local.find(v=>v.lang.split('-')[0]===lang.split('-')[0]);
      }catch{}
      function next(){
        if(closed||document.hidden)return finish();
        try{
          const u=reply=new Utterance(lines.shift());
          u.lang=lang;
          if(voice)u.voice=voice;
          u.onend=()=>{
            if(reply!==u)return;
            clearTimeout(timer);
            reply=null;
            if(lines.length)return next();
            if(!auto)return finish();
            onState('idle','Hands-free mode on.');
            // Avoid transcribing the speaker's audio tail as a follow-up.
            timer=setTimeout(()=>{if(auto)begin()},400);
          };
          u.onerror=()=>{if(reply===u)finish('Speech playback stopped. The reply is in the chat.')};
          timer=setTimeout(()=>{if(reply===u)finish('Speech playback timed out.')},45000);
          synth.speak(u);
          if(reply===u)onState('speaking','Speaking');
        }catch{finish('Spoken reply unavailable. Read the answer in the chat.')}
      }
      next();
    }
    function background(){if(mic||reply||auto)finish('Voice paused. Tap to start again.')}
    function visibility(){if(document.hidden)background()}
    document.addEventListener('visibilitychange',visibility);
    globalThis.addEventListener('pagehide',background);
    function destroy(){
      closed=true;auto=false;halt();
      document.removeEventListener('visibilitychange',visibility);
      globalThis.removeEventListener('pagehide',background);
    }
    return {canListen,canSpeak,get handsFree(){return auto},listen,toggleHandsFree,speak,stop:()=>finish(),destroy};
  }
  return {create};
})();
