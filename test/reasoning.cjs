'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
require('../home/commands.js');
const {scope,quick,context}=require('../home/reasoning.js');
test('specific instructions and follow-ups use home tools; unrelated questions are general',()=>{
  const route=(q,previous)=>scope(q,'auto',previous,ravenCommand(q));
  for(const q of ['Who invented the battery?','Explain how a solar panel works','What time is it in Tokyo?','Write a poem about my house','Can you help me make dinner?','How do I charge a capacitor?','Why is the sky blue?','What is the speed of light?','Tell me about Mars','Plan a trip to New York','What is the population of Paris today?'])assert.equal(route(q,'home'),'general',q);
  for(const q of ['Home briefing','Show me energy','Set heating to 21','Check my backup runtime','Walk me through the house','Why was I buying power at noon?','What is my battery level?','What is the weather?','Is the front door locked?','Is my car charging?','Device health','How much solar am I producing?','Good night'])assert.equal(route(q),'home',q);
  assert.equal(route('What about yesterday?','home'),'home');
  assert.equal(route('What about yesterday?','general'),'general');
  assert.equal(scope('Turn off the lights','general',null,ravenCommand('Turn off the lights')),'general');
  assert.equal(scope('Einstein','home',null,{}),'home');
});
test('local math, clocks and compatible units without evaluating user code',()=>{
  for(const [text,expected] of [['12 + 6 * 5','42'],['(12 + 6) / 3','6'],['What is 18% of 245?','44.1'],['-4 x 8','-32'],['72 °F in °C','22.22222222 °C'],['Convert 5000 watts to kW','5 kW'],['1 mile in km','1.609344 km'],['Time in Tokyo','in Tokyo.']])assert.ok(quick(text)?.answer.endsWith(expected),text);
  for(const q of ['1 kg to m','2**4','3 + (1 * 2','9 * process.exit()','()=>1+1','99./2','3 / 2 x text'])assert.equal(quick(q),null);
  assert.match(quick('1/0').answer,/division by zero/);
});
test('conversation context retains whole pairs within service limits',()=>{
  const h=Array.from({length:14},(_,i)=>['turn '+i,'answer '+i]);
  const m=context(h,'new question');
  assert.equal(m.length,15);assert.deepEqual(m[0],{role:'user',content:'turn 7'});
  assert.equal(m.at(-1).content,'new question');
  assert.equal(context([['a','b'.repeat(4001)]],'hi').length,1);
  assert.equal(context([['a','b'],['a'.repeat(4000),'b'.repeat(4000)]],'c'.repeat(4000)).length,3);
});
