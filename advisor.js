'use strict';
// A local read-only layer for the existing command parser. Context contains
// only source references and selected IDs. Clear it when a conversation ends.
globalThis.RavenAdvisor=(()=>{
  let context=null;
  const reset=()=>{context=null};
  const hour=3600000,valid=Number.isFinite;
  const words=s=>String(s??'').normalize('NFKD').replace(/\p{Mark}/gu,'').toLowerCase().replace(/ß/g,'ss')
    .replace(/[’']/g,'').replace(/[^\p{Letter}\p{Number}]+/gu,' ').trim();
  const clean=s=>String(s??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,70);
  const format=(n,d=2)=>Number(n.toFixed(d)).toLocaleString('en-GB',{maximumFractionDigits:d});
  const watts=w=>Math.abs(w)>=1000?format(w/1000,3)+' kW':format(w,1)+' W';
  const time=t=>new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  const list=a=>a.slice(0,4).join(', ')+(a.length>4?' and '+(a.length-4)+' more':'');
  const units={mW:.001,W:1,kW:1000,MW:1000000};
  const battery=c=>c.units==='%'&&/\b(battery|batterie|charge|soc|akku)\b/.test(words(c.id+' '+c.title));
  const recent=()=>{
    const ms=Date.parse(hm.at);
    return valid(ms)&&Date.now()-ms<=90000&&ms-Date.now()<=300000;
  };
  function source(){
    const file=!!imported,demo=!file&&(!state.household||hm.sample);
    const disconnected=!file&&!demo&&(!hm.session||!!hm.error);
    const stale=!file&&!demo&&!disconnected&&!recent();
    const prefix=file?'Imported readings. ':demo?'Sample home. ':disconnected?'Hub disconnected. ':stale?'Hub readings are out of date. ':'';
    return {file,demo,disconnected,stale,prefix};
  }
  function issue(d,c,now){
    if(d.available===false||c.available===false)return 'offline';
    if(c.stale||c.lastUpdated&&(!valid(Date.parse(c.lastUpdated))||hmStale(c,now)))return 'outdated';
    if(typeof c.value!=='boolean'&&!valid(c.value))return 'unavailable';
    if(battery(c)&&(c.value<0||c.value>100))return 'unavailable';
    return '';
  }
  function describe(d,now){
    const value=c=>{
      const problem=issue(d,c,now);
      if(problem)return problem;
      const reading=typeof c.value==='boolean'?(c.value?'on':'off'):format(c.value,3)+' '+clean(c.units);
      return reading.trim()+(c.lastUpdated?'':' (time unknown)');
    };
    return clean(d.name)+(d.available===false?' is offline':d.capabilities.length?
      ' · '+d.capabilities.slice(0,3).map(c=>clean(c.title||c.id)+' '+value(c)).join(', '):' has no readings');
  }
  function inventory(src){
    if(src.file||src.disconnected||src.stale||!state.household)return [];
    const rooms=hmRooms();
    return hm.devices.map(d=>({...d,room:rooms.get(d.id)||hmRoomSuggestion(d)||'Other devices'}));
  }
  function match(q,devices){
    const contains=s=>s&&(' '+q+' ').includes(' '+s+' ');
    const exact=devices.filter(d=>contains(words(d.name)));
    if(exact.length){
      const size=exact.reduce((longest,d)=>Math.max(longest,words(d.name).length),0);
      return exact.filter(d=>words(d.name).length===size);
    }
    return devices.filter(d=>contains(words(d.room)));
  }
  function checks(devices,now,kind){
    const found=[];
    let missing=0,monitored=0;
    for(const d of devices){
      const name=clean(d.name);
      if(kind==='battery'){
        for(const c of d.capabilities.filter(battery)){
          if(issue(d,c,now)||!valid(c.value)||!c.lastUpdated||now-Date.parse(c.lastUpdated)>24*hour){missing++;continue}
          monitored++;
          if(c.value<=15)found.push(name+' '+format(c.value)+'%');
        }
      }else if(d.available===false)found.push(name+' offline');
      else{
        const issues=new Set(d.capabilities.map(c=>issue(d,c,now)||(!c.lastUpdated?'time unknown':'')).filter(Boolean));
        if(issues.size)found.push(name+' ('+[...issues].join(', ')+')');
      }
    }
    if(kind==='battery'){
      const note=missing?' '+missing+' battery readings unavailable or older than a day.':'';
      return (found.length?'At or below 15% — '+list(found)+'.':monitored?'No battery at or below 15% among '+monitored+' checked.':'No recent battery readings to check.')+note;
    }
    return found.length?'Check '+list(found)+'.':'No offline devices or missing updates flagged among '+devices.length+' listed.';
  }
  function consumers(devices,now){
    const excluded=new Set(['solar','siteLoad','gridNet','batterySOC'].map(k=>hm.bindings[k]?.id).filter(Boolean));
    const seen=new Set(),aliases=new Set(),loads=[];
    let collapsed=false;
    for(const d of devices){
      if(seen.has(d.id))continue;
      seen.add(d.id);
      const candidates=d.capabilities.filter(c=>{
        if(!Object.hasOwn(units,c.units)||!valid(c.value)||c.value<=0||!c.lastUpdated||issue(d,c,now)||excluded.has(hmKey(d,c)))return false;
        const label=words([d.name,d.class,c.title,c.id].join(' '));
        if(/\b(solar|inverter|generation|grid|export|import|supply|pv|battery|storage|net|netz|photovoltaik|site|building|house|household|whole|total|phase|l[123]|all|forecast|limit|average|rated|peak)\b/.test(label))return false;
        return /\b(plug|socket|outlet|switch|appliance|charger|oven|kettle|dryer|washer|dishwasher|freezer|fridge|pump|computer|lamp|tv|heater|boiler|fan|light|wallbox|steckdose)\b/.test(label);
      });
      // Multiple power channels can be phases, totals or aliases.
      if(candidates.length!==1)continue;
      const c=candidates[0];
      const w=c.value*units[c.units],alias=JSON.stringify([words(d.name),w]);
      if(aliases.has(alias)){collapsed=true;continue}
      aliases.add(alias);
      loads.push({name:clean(d.name),w});
    }
    loads.sort((a,b)=>b.w-a.w);
    return loads.length?'Highest individual readings — '+loads.slice(0,4).map(l=>l.name+' '+watts(l.w)).join(', ')+
      '. Only identified appliance meters are ranked. They can overlap, so I did not add them.'+(collapsed?' Matching names and readings are shown once.':''):
      'No individual appliance has a recent, unambiguous positive power reading. Connect metered plugs or appliances to compare them.';
  }
  function deviceAnswer(q,src){
    const devices=inventory(src),now=hm.sample?Date.parse(hm.at):Date.now();
    const top=/\b(top|highest|largest|biggest|most|everything|each device|appliances?)\b/.test(q)&&
      /\b(usage|users?|using|draw|drawing|consum\w*|watts?|electricity|power|energy|loads?)\b/.test(q);
    const health=/\b(offline|outdated|stale|not responding|disconnected|unavailable|device health|missing updates)\b/.test(q);
    const low=/\b(batteries|battery|akku)\b/.test(q)&&/\b(low|replace|replacement|below|weak|dying|dead)\b/.test(q);
    const names=match(q,devices);
    let selected=names;
    if(!names.length&&context&&/^(and |are (any of )?(they|them)|what about |how about |is it |which of (them|these)|those |their )/.test(q))
      selected=devices.filter(d=>context.ids.includes(d.id));
    if(!top&&!health&&!low&&!selected.length)return null;
    if(!devices.length){
      if(src.file)return 'Imported files contain meter history, without a device inventory. Close the file to check connected devices.';
      if(src.stale)return src.prefix+'Refresh Devices to check current readings.';
      return src.prefix+'Connect a hub or try sample meters in Devices to check individual equipment.';
    }
    const group=selected.length?selected:devices;
    context={home:state,connection:hm,hub:hm.hub,file:imported,sample:hm.sample,samples:hm.samples,session:hm.session,ids:group.map(d=>d.id)};
    if(top)return src.prefix+consumers(group,now);
    if(health||low)return src.prefix+checks(group,now,low?'battery':'health');
    const more=group.length>3?' '+(group.length-3)+' more in Devices.':'';
    return src.prefix+group.slice(0,3).map(d=>describe(d,now)).join('. ')+'.'+more;
  }
  function energy(q,src){
    const bill=/\b(costs?|prices?|bill|tariff|spent|spend|credit|paid)\b/.test(q);
    const change=/\b(compare|comparison|higher|lower|increase|increased|dropped|more|less|difference|changed)\b/.test(q);
    const period=/\b(hour|hours|last day|24h|6h|1h)\b/.test(q);
    if(!bill&&(!change&&!period||!/\b(power|consumption|demand|usage|energy|electricity|solar|generation|grid)\b/.test(q)))return null;
    if(src.disconnected||src.stale)return src.prefix+'Check Devices or open an imported meter file first.';
    if(/\b(months?|years?|weeks?|today|yesterday|tomorrow|morning|evening|minutes?|days|tonight)\b/.test(q)||
       /\b(?!1\b|6\b|24\b|1h\b|6h\b|24h\b)\d+ ?h(?:ours?)?\b/.test(q))
      return 'I can check rolling periods of 1, 6 or 24 hours ending at the last reading. Try “Compare usage over the last hour”.';
    const hours=/\b(24 ?h(?:ours)?|last day)\b/.test(q)?24:/\b6 ?h(?:ours)?\b/.test(q)?6:period||change?1:24;
    const samples=readings().samples;
    if(!samples.length)return src.prefix+'I need meter history before I can compare readings.';
    const current=RavenInsights.summarize(samples,hours,src.file||src.demo?null:Date.now());
    if(current.stale||!valid(current.end))return 'The last meter reading is out of date. Refresh Devices before comparing energy or cost.';
    const at=time(current.end);
    const metric=bill?'gridNet':/\bsolar\b/.test(q)?'solar':/\bgrid\b/.test(q)?'gridNet':'siteLoad';
    const amount=metric==='gridNet'?'bought':metric;
    const what=bill?'Net electricity':metric==='gridNet'?'Grid imports':metric==='solar'?'Solar generation':'Household use';
    const price=s=>RavenInsights.estimate(s,state.tariff);
    const covered=current.coverage[metric],minutes=Math.round(covered/60000);
    const value=bill?price(current):current[amount];
    if(bill&&!state.tariff)return src.prefix+'Set import and export rates in Energy to estimate a net cost. Fixed fees are excluded.';
    if(value===null)return src.prefix+(bill?'I need valid rates and at least two grid intervals across five minutes.':'No usable '+what.toLowerCase()+' intervals in this window.');
    const show=v=>bill?state.tariff.currency+' '+Math.abs(v).toFixed(2)+(v<0?' credit':' cost'):format(v,3)+' kWh';
    let answer=src.prefix+what+' · '+show(value)+' for '+minutes+' of '+hours*60+' minutes ending '+at+'.';
    if(change){
      const combined=RavenInsights.summarize(samples,hours*2);
      if(combined.coverage[metric]!==hours*2*hour)return answer+' I need two full consecutive periods to compare without gaps.';
      const previous=bill?price({...combined,bought:combined.bought-current.bought,sold:combined.sold-current.sold,
        gridIntervals:combined.gridIntervals-current.gridIntervals,coverage:{gridNet:hours*hour}}):combined[amount]-value;
      if(previous===null)return answer+' The previous period has too few readings to compare.';
      const delta=value-previous;
      answer+=' Previous '+hours+'h · '+show(previous)+'.';
      if(!bill&&previous>0)answer+=Math.abs(delta/previous)<.005?' Nearly unchanged.':' '+format(Math.abs(delta/previous)*100,1)+'% '+(delta>0?'higher.':'lower.');
      if(/\bwhy\b/.test(q))answer+=' The readings alone cannot identify a cause.';
    }
    return answer+(bill?' Estimate using saved rates, excluding fixed fees.':'');
  }
  function activity(src){
    if(src.file)return 'Imported meter files have no activity log. I can compare usage instead.';
    const events=(Array.isArray(state.log)?state.log:[]).filter(l=>l&&typeof l.title==='string'&&valid(l.at)&&l.at<=Date.now()&&l.at>0)
      .sort((a,b)=>b.at-a.at).slice(0,3);
    return src.prefix+(events.length?'Latest local entries — '+events.map(e=>time(e.at)+' '+clean(e.title)).join('. ')+'.':
      'No local activity entries available.')+' This log does not track absences or every change in a hub.';
  }
  function answer(text){
    if(typeof text!=='string'||text.length>500)return null;
    const q=words(text).replace(/^(?:hey )?raven(?: os)? /,'');
    if(!q)return null;
    if(context&&(context.home!==state||context.connection!==hm||context.hub!==hm.hub||context.file!==imported||context.samples!==hm.samples||
       context.sample!==hm.sample||context.session!==hm.session||hm.error))reset();
    if(/\b(trip|vacation|holiday|travel|going away|before i leave)\b/.test(q)){
      reset();
      const src=source(),devices=inventory(src);
      const note=devices.length&&!src.demo?checks(devices,Date.now(),'health')+' '+checks(devices,Date.now(),'battery'):'Verify your equipment in its own app before leaving.';
      return 'Before leaving, check doors, windows, alarms, heating, water and chargers. '+note+' I made no changes.';
    }
    const intent=globalThis.ravenCommand?.(text);
    if(['page','set','scene'].includes(intent?.type))return null;
    if(/^(turn|switch|activate|open|close|start|stop|set|unlock|lock|arm|disarm|remove|delete|run)\b/.test(q))return null;
    if(/\b(connect|pair|add|set up|setup)\b/.test(q)&&/\b(hardware|hub|device|devices|homey|apple home|home assistant|matter|accessory)\b/.test(q)){
      reset();
      if(/\bmatter\b/.test(q))return 'Open Connect hardware and choose Matter. Use your hub app to pair the accessory or share its existing connection. Keep setup codes in that app, then sync your hub here.';
      if(/\bapple home\b/.test(q)&&hmDirectApple)return 'Open Connect hardware and choose Apple Home. Allow access in iOS, then select the home to read.';
      if(hm.session&&!hm.error)return 'Your hub is connected. Pair new devices in its app, then open Devices and select Refresh. If a reading is missing, check Assign meters.';
      return 'Open Connect hardware and select your hub. '+(hmHosted&&!globalThis.RavenNative?
        'Use Find nearby or enter its address. Confirm it against your hub settings before entering a credential. ':
        'Follow the instructions for your platform. ')+'Choose Find my brand if you need help. Never paste passwords or access keys in this chat.';
    }
    if(/\b(forecast|prediction|predict|planner|maintenance|when (should|can) i charge|charging window|oil level)\b/.test(q)){
      reset();
      const plan=globalThis.RavenPlanner?.summary?.();
      return typeof plan==='string'&&plan.trim()?plan:'No planning estimate available. Check the planner inputs first.';
    }
    const src=source();
    if(/\b(what happened|recent activity|latest events|last events|activity summary|while i was away)\b/.test(q)){
      reset();return activity(src);
    }
    const result=energy(q,src);
    if(result){reset();return result}
    const response=deviceAnswer(q,src);
    if(response===null)reset();
    return response;
  }
  function prompts(){
    if(state.household&&!imported&&!hm.sample&&!hm.session)return ['Home briefing','Connect hardware','Show devices','Trip checklist','Help'];
    if(!state.household&&!imported)return ['Home briefing','Compare usage','Show me energy','Recent activity','Help'];
    return ['Home briefing',imported?'Compare usage':'Top consumers',state.household&&!imported?'Device health':'Show me energy',
      'Cost last hour',state.household?'Trip checklist':'Recent activity','Help'];
  }
  return Object.freeze({answer,prompts,reset});
})();

