'use strict';
// Local interpretation and bounded conversation context. No generated text reaches the action router.
globalThis.RavenReasoning=(()=>{
  function scope(text,mode,previous,intent){
    if(mode!=='auto')return mode;
    if(['page','set','scene'].includes(intent?.type))return 'home';
    const q=text.toLowerCase().trim().replace(/^(?:(?:hey|hi|hello|ok) )?raven(?: os)?[,! ]*/,'').replace(/[.!?]+$/,'');
    if(/^(?:hi|hey|hello|good (?:morning|evening)|how are you|who are you|what can you do|help|thanks|thank you)$/.test(q))return 'home';
    if(/^(?:(?:morning|evening) briefing|what needs service|health score|house health|service due|compare (?:energy|power|electricity) usage|what happened while i was away|time machine|virtual patrol|night view|power outage|backup power|solar surplus|check the perimeter|patrol|what did i miss)$/.test(q))return 'home';
    // Identify home questions by relationship and sentence structure, not by isolated words.
    if(/^(?:who (?:invented|made|discovered)|write|explain|tell me (?:a|about)|translate|compose|imagine|summarize|draft|compare the history|how (?:does|do) (?:a|an|the) .+ work)/.test(q))return 'general';
    const item=/\b(?:front door|doors?|locks?|lights?|cameras?|network|perimeter|rooms?|security|ev|heating|thermostat|oil|garage|car|device[s]?|sensors?|hub|garden|pergola|house|home|pet|dog|system|appliances?|panels?|solar|battery|power|inverter|grid|bills?|usage|electricity|energy|meters?|consumption|charging|production|backup|temperature|climate)\b/;
    const relationship=/\b(?:my|our|at home|at the house|here)\b/;
    const status=/\b(?:open|closed|locked|on|off|unlocked|charging|running|armed|ready|full|empty|generating|producing|importing|exporting|buying|selling|online|offline|available|level|status|now|today|yesterday|at noon)\b/;
    if(item.test(q)&&(relationship.test(q)||status.test(q)&&/^(?:is|are|what|how|am|did|when|check|why|which|show|was|were|do)\b/.test(q)))return 'home';
    if(/^(?:how much (?:solar|power|electricity|energy)|what (?:am i|are we) (?:generating|using|producing)|are (?:we (?:buying|selling|importing|exporting)|any devices)|am i (?:buying|selling|importing|exporting)|walk me through the house|how (?:do i|to) (?:pair|set up|connect) (?:a |an |my )?(?:hub|device|apple home|homey|matter)|connect hardware|give me (?:a |my )?(?:home )?(?:briefing|status)|what happened (?:at|while)|what(?:'s| is) (?:the |my )?(?:weather|forecast|time$|date$|temperature (?:inside|outside)|battery level|solar output)|is it (?:raining|snowing|cold|hot|sunny)|what(?:'s| is) (?:going on|happening) at home)/.test(q))return 'home';
    if(/^(?:home briefing|briefing|status|trip checklist|compare usage|recent activity|top consumers|device health|cost last hour|weather and patrol|weather|forecast|temperature|solar(?: output| generation)?|power|grid(?: import)?|battery(?: level| status)?|hello raven|time|date|lights|security|perimeter|guten morgen|good night|backup runtime|power usage|help|commands)$/.test(q))return 'home';
    if(previous==='home'&&/^(?:and |what about (?:yesterday|today|at|now|tomorrow|noon)|how about (?:yesterday|today|at|now|tomorrow|noon)|yesterday|why[ ?]*$|more$|tell me more$|show me (?:that|more)|then|now$|details|at |what else|how much was (it|that)|is it (on|off|locked|open))/.test(q))return 'home';
    if(/^(?:wer |wie |ist |was |sind |zeigt? |wieviel |gib |bitte |mein |meine )/.test(q)&&intent?.type==='query')return 'home';
    return 'general';
  }
  const format=n=>Number(n.toPrecision(10)).toLocaleString('en-US',{maximumFractionDigits:8});
  const measures={
    km:['length',1000],m:['length',1],mi:['length',1609.344],ft:['length',.3048],in:['length',.0254],cm:['length',.01],mm:['length',.001],yd:['length',.9144],
    lb:['mass',.45359237],kg:['mass',1],g:['mass',.001],oz:['mass',.028349523125],
    W:['power',1],kW:['power',1000],MW:['power',1e6],Wh:['energy',1],kWh:['energy',1000],MWh:['energy',1e6],
    L:['volume',1],mL:['volume',.001],gal:['volume',3.785411784],
    s:['time',1],min:['time',60],h:['time',3600],days:['time',86400],mph:['speed',.44704],'km/h':['speed',1/3.6],
    '°C':['temperature',1,0],'°F':['temperature',5/9,32]
  };
  const names={c:'°C',f:'°F',fahrenheit:'°F',celsius:'°C',mile:'mi',kilometer:'km',kilometre:'km',meter:'m',metre:'m',feet:'ft',foot:'ft',inches:'in',inch:'in',yard:'yd',pound:'lb',kilo:'kg',kilogram:'kg',gram:'g',ounce:'oz',watt:'W',kilowatt:'kW',liter:'L',litre:'L',gallon:'gal',second:'s',minute:'min',hour:'h',day:'days',kph:'km/h'};
  function unit(word){
    return Object.keys(measures).find(k=>k.toLowerCase()===word)||names[word]||names[word.replace(/s$/,'')];
  }
  // Recursive descent over a deliberately small arithmetic grammar.
  function arithmetic(input){
    let s=input.replace(/\btimes\b|×|x/g,'*').replace(/\bdivided by\b|÷/g,'/').replace(/\bplus\b/g,'+').replace(/\bminus\b/g,'-').replace(/%\s*(?:of|von)\s*/g,'/100*');
    if(s.length>160||!/\d/.test(s)||!/^[\d+\-*/().\s]+$/.test(s)||!/[+\-*/]/.test(s))return null;
    const tokens=s.match(/\d+(?:\.\d+)?|\.\d+|[+\-*/().]/g);
    let at=0;
    function atom(){
      const tok=tokens[at++];
      if(tok==='('){const n=sum();return tokens[at++]===')'?n:NaN}
      if(tok==='-'||tok==='+')return (tok==='-'?-1:1)*atom();
      return Number(tok);
    }
    function product(){
      let n=atom();
      while(['*','/'].includes(tokens[at]))n=tokens[at++]==='*'?n*atom():n/atom();
      return n;
    }
    function sum(){
      let n=product();
      while(['+','-'].includes(tokens[at]))n=tokens[at++]==='+'?n+product():n-product();
      return n;
    }
    const result=sum();
    if(at!==tokens.length||Number.isNaN(result))return null;
    return Number.isFinite(result)?format(result):'That has no finite result. Check for division by zero.';
  }
  function quick(text,now=new Date()){
    const q=text.toLowerCase().trim().replace(/^(?:hey )?raven[, ]+/,'').replace(/^(?:what(?:'s| is)|how much is|convert|calculate|compute|how many [a-z]+ in) /,'').replace(/[?=]+$/,'').trim();
    if(q.length>190)return null;
    const n=arithmetic(q);
    if(n!==null)return {answer:q+' = '+n,source:'Calculator'};
    const m=q.match(/^(-?\d{1,12}(?:\.\d+)?)\s*(?:degrees? )?([°a-z/]+)\s+(?:to|in|into|as)\s+(?:degrees? )?([°a-z/]+)$/);
    if(m){
      const a=unit(m[2]),b=unit(m[3]),from=measures[a],to=measures[b];
      if(from&&to&&from[0]===to[0]){
        const v=(Number(m[1])-(from[2]||0))*from[1]/to[1]+(to[2]||0);
        return {answer:format(+m[1])+' '+a+' = '+format(v)+' '+b+(a==='gal'||b==='gal'?' (US gallons)':''),source:'Unit converter'};
      }
    }
    const clock=q.match(/^(?:the time|time|what time is it|what time is) in (.+?)(?: right now| now)?$/);
    if(clock){
      const key=clock[1].replace(/ /g,'_'),zones=Intl.supportedValuesOf?.('timeZone')||[];
      const matches=zones.filter(z=>z.toLowerCase()===key||z.toLowerCase().endsWith('/'+key));
      const zone=key==='utc'?'UTC':matches.length===1?matches[0]:null;
      if(zone)return {answer:now.toLocaleString('en-US',{timeZone:zone,weekday:'long',hour:'numeric',minute:'2-digit',timeZoneName:'short'})+' in '+zone.split('/').pop().replace(/_/g,' ')+'.',source:'World clock'};
    }
    return null;
  }
  function context(history,prompt){
    let total=prompt.length;
    const messages=[{role:'user',content:prompt}];
    for(const pair of history.slice(-7).reverse()){
      if(pair.some(s=>s.length>4000)|| (total+=pair[0].length+pair[1].length)>12000)break;
      messages.unshift({role:'user',content:pair[0]},{role:'assistant',content:pair[1]});
    }
    return messages;
  }
  return {scope,quick,context};
})();
if(typeof module!=='undefined')module.exports=globalThis.RavenReasoning;
