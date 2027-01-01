'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../home/voice.js'),'utf8');

function setup(supported=true){
  const document=new EventTarget(),page=new EventTarget(),timers=new Set();
  const mics=[],spoken=[],states=[],texts=[];
  const env={document,addEventListener:page.addEventListener.bind(page),
    removeEventListener:page.removeEventListener.bind(page),
    setTimeout(fn){timers.add(fn);return fn},clearTimeout(fn){timers.delete(fn)}};
  if(supported)Object.assign(env,{
    webkitSpeechRecognition:class {
      start(){mics.push(this)}
      abort(){this.aborted=true;this.onend()}
      stop(){this.stopped=true}
      result(transcript){this.onresult({results:[[{transcript}]]})}
    },
    SpeechSynthesisUtterance:class {constructor(text){this.text=text}},
    speechSynthesis:{
      speak(u){spoken.push(u)},
      cancel(){spoken.at(-1).canceled=true;spoken.at(-1).onerror()},
      getVoices(){return [{lang:'en-US',localService:false},{lang:'en-US',localService:true}]}
    }
  });
  vm.runInNewContext(source,env);
  const voice=env.RavenVoice.create({
    onState:(phase,message)=>states.push([phase,message]),
    onText:(text,auto)=>texts.push([text,auto])
  });
  function tick(){for(const fn of [...timers]){timers.delete(fn);fn()}}
  function hide(){document.hidden=true;document.dispatchEvent(new Event('visibilitychange'))}
  return {voice,mics,spoken,states,texts,tick,hide,page,timers};
}

test('one shot dictation is silent until requested and always returns an editable draft',()=>{
  const {voice,mics,texts,states,tick}=setup();
  assert.equal(mics.length,0);
  voice.listen();
  assert.equal(states.at(-1)[0],'listening');
  voice.listen();
  assert.equal(mics[0].stopped,true);
  mics[0].result('  What is gravity? ');
  mics[0].result('duplicate');
  assert.deepEqual(texts,[['What is gravity?',false]]);
  voice.speak('A force.',false);
  tick();
  assert.equal(mics.length,1);
  assert.equal(states.at(-1)[0],'idle');
});
test('hands-free waits for every spoken chunk before listening again and accepts a voice stop',()=>{
  const {voice,mics,spoken,texts,tick}=setup();
  voice.toggleHandsFree();
  mics[0].result('How do birds fly?');
  assert.deepEqual(texts,[['How do birds fly?',true]]);
  assert.equal(mics[0].aborted,true);
  voice.speak('Wings create lift. '.repeat(15),false);
  assert.equal(spoken[0].voice.localService,true);
  for(let i=0;i<spoken.length;i++){
    assert.equal(mics.length,1);
    spoken[i].onend();
  }
  assert.ok(spoken.length>1);
  tick();
  assert.equal(mics.length,2);
  mics[1].result('Raven, stop listening.');
  assert.equal(voice.handsFree,false);
  assert.equal(texts.length,1);
});
test('cancel, hide, page exit and destroy invalidate callbacks even between turns',()=>{
  for(const action of ['cancel','hide','exit','destroy']){
    const {voice,mics,spoken,texts,tick,hide,page,timers}=setup();
    const cancel={cancel:voice.stop,hide,exit:()=>page.dispatchEvent(new Event('pagehide')),destroy:voice.destroy}[action];
    voice.toggleHandsFree();
    mics[0].result('Hi');
    voice.speak('Hello.',true);
    if(action==='hide')spoken[0].onend();
    cancel();
    if(action!=='hide')assert.equal(spoken[0].canceled,true);
    spoken[0].onend();mics[0].result('too late');
    assert.equal(timers.size,0);
    tick();
    assert.equal(voice.handsFree,false);
    assert.equal(texts.length,1);
    assert.equal(mics.length,1);
  }
});
test('tapping the mic interrupts speech, cancel discards the next result',()=>{
  const {voice,mics,spoken,texts,states}=setup();
  voice.speak('Good morning',true);
  voice.listen();
  assert.equal(spoken[0].canceled,true);
  spoken[0].onend();
  assert.equal(states.at(-1)[0],'listening');
  voice.stop();
  mics[0].result('discard');
  assert.equal(texts.length,0);
});
test('unsupported, denied, silent or interrupted sessions never retry automatically',()=>{
  const unsupported=setup(false);
  unsupported.voice.toggleHandsFree();
  unsupported.voice.listen();
  unsupported.voice.speak('Test',true);
  assert.equal(unsupported.voice.canListen||unsupported.voice.canSpeak||unsupported.voice.handsFree,false);
  for(const failure of ['not-allowed','timeout','speech-error']){
    const {voice,mics,states,spoken,tick}=setup();
    voice.toggleHandsFree();
    if(failure==='not-allowed'){
      mics[0].onerror({error:failure});
      assert.match(states.at(-1)[1],/denied/);
    }
    if(failure==='speech-error'){
      mics[0].result('Hello');
      voice.speak('Hi',true);
      spoken[0].onerror();
    }
    tick();
    assert.equal(voice.handsFree,false);
    assert.equal(mics.length,1);
    assert.equal(states.at(-1)[0],'idle');
  }
});
