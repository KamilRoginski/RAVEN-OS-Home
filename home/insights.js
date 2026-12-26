'use strict';

const RavenInsights=(()=>{
  const minute=60000, hour=60*minute, currencies=['EUR','GBP','USD','CAD','AUD','CHF'];

  // Integrate pairs of adjacent readings, never a line across a missing value.
  // A file or sample scenario uses its own clock, as does the history graph.
  function summarize(samples,hours,liveNow=null) {
    const end=Date.parse(samples.at(-1)?.at), start=end-hours*hour;
    const stale=liveNow!==null && (liveNow-end>15*minute || end-liveNow>5*minute);
    const coverage={solar:0,siteLoad:0,gridNet:0};
    const totals={solar:0,siteLoad:0,bought:0,sold:0};
    let peak=null,gridIntervals=0;
    for(let i=0;i<samples.length;i++){
      const b=samples[i],t=Date.parse(b.at);
      if(!Number.isFinite(t)||t<start||b.stale)continue;
      const load=b.values?.siteLoad;
      if(Number.isFinite(load)&&load>=0&&(!peak||load>peak.watts))peak={watts:load,at:t};
      const a=samples[i-1];
      if(!a||a.stale)continue;
      const previous=Date.parse(a.at), gap=t-previous, duration=t-Math.max(previous,start);
      if(!(gap>0&&gap<=10*minute&&duration>0))continue;
      for(const key of ['solar','siteLoad','gridNet']){
        const from=a.values?.[key],to=b.values?.[key];
        if(!Number.isFinite(from)||!Number.isFinite(to))continue;
        if(key!=='gridNet'&&(from<0||to<0))continue;
        coverage[key]+=duration;
        const left=from+(to-from)*((gap-duration)/gap);
        const factor=duration/(2*hour*1000);
        if(key!=='gridNet'){
          totals[key]+=(left+to)*factor;
          continue;
        }
        gridIntervals++;
        // Split a sign change at the interpolated zero crossing. This counts
        // the import and export triangles separately at their own rates.
        if(left*to<0){
          const ratio=factor/Math.abs(to-left);
          totals.bought+=Math.max(left,to)**2*ratio;
          totals.sold+=Math.min(left,to)**2*ratio;
        }else if(left+to>=0)totals.bought+=(left+to)*factor;
        else totals.sold-=(left+to)*factor;
      }
    }
    return {end,stale,peak,coverage,gridIntervals,
      solar:coverage.solar?totals.solar:null, siteLoad:coverage.siteLoad?totals.siteLoad:null,
      bought:coverage.gridNet?totals.bought:null,sold:coverage.gridNet?totals.sold:null};
  }

  function valid(rates){
    return currencies.includes(rates?.currency)&&[rates.buy,rates.sell].every(x=>Number.isFinite(x)&&x>=0&&x<1e6);
  }
  function rate(text){
    const s=text.trim().replace(',','.');
    return /^(?:\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})$/.test(s)?Number(s):null;
  }
  function estimate(summary,rates){
    if(!valid(rates)||summary.stale||summary.gridIntervals<2||summary.coverage.gridNet<5*minute)return null;
    return summary.bought*rates.buy-summary.sold*rates.sell;
  }
  function duration(ms){
    if(ms<minute)return Math.floor(ms/1000)+'s';
    const h=Math.floor(ms/hour),m=Math.floor(ms/minute)%60;
    return [h&&h+'h',m&&m+'m'].filter(Boolean).join(' ');
  }
  function amount(v){
    if(v===null)return '—';
    return (v>0&&v<.001?'&lt;0.001':v.toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:3}))+' <span>kWh</span>';
  }
  function section(data,hours){
    const simulation=!imported&&(!state.household||hm.sample);
    const s=summarize(data.samples,hours,simulation||imported?null:Date.now());
    const tariffs=valid(state.tariff)?state.tariff:null;
    const cost=estimate(s,tariffs), grid=s.coverage.gridNet;
    const source=simulation?'Simulated':imported?'Imported':s.stale?'Last recorded':'Meter readings';
    const tile=(name,kwh,ms,color)=>`<div style="--ink:var(--${color})">
        <div class="eiLabel">${name}</div><div class="statVal">${amount(kwh)}</div>
        <small>${ms?duration(ms)+' covered':'No coverage'}</small></div>`;
    const net=s.bought-s.sold;
    const gridTotal=grid?`<span>Net grid <b>${Math.abs(net)<1e-9?'Balanced':amount(Math.abs(net))+(net>0?' in':' out')}</b></span>`:'';
    const peak=s.peak?`<span>Peak demand <b>${power(s.peak.watts)} kW</b> at ${stamp(s.peak.at)}</span>`:'';
    let summary='Enter your import and export rates to estimate electricity costs.';
    if(s.stale)summary='The meter feed is out of date. Cost estimates will resume with fresh readings.';
    else if(cost!==null){
      const money=new Intl.NumberFormat('en-GB',{style:'currency',currency:tariffs.currency});
      const fmt=v=>money.format(Math.abs(v));
      summary=`<strong>${simulation?'Simulated':'Estimated'} net ${cost<0?'credit':'cost'} &nbsp;${fmt(cost)}</strong>
        <small>${fmt(s.bought*tariffs.buy)} import cost less ${fmt(s.sold*tariffs.sell)} export credit over ${duration(grid)} of grid data. Fixed fees excluded.</small>`;
    }else if(tariffs)summary='A cost estimate needs at least two valid grid intervals covering five minutes or more.';
    return panel(heading('Energy insights',badge(source,simulation?'demo':''))+`
      <small>${hours}h ending ${dateFmt.format(s.end)} at ${stamp(s.end)}</small>
      <div class="eiTotals">
        ${tile('Solar generated',s.solar,s.coverage.solar,'gold')}
        ${tile('Home demand',s.siteLoad,s.coverage.siteLoad,'accent')}
        ${tile('Grid import',s.bought,grid,'violet')}
        ${tile('Grid export',s.sold,grid,'green')}
      </div>
      ${peak||gridTotal?`<div class="eiHighlights">${peak}${gridTotal}</div>`:''}
      <small>Totals use consecutive power readings up to 10 minutes apart. Gaps and missing readings are excluded.</small>
      <div class="eiCost"><div>${summary}</div>${action('tariff',tariffs?'Edit rates':'Set rates','secondary')}</div>`,'energyInsights');
  }

  function edit(){
    const rates=valid(state.tariff)?state.tariff:null;
    showModal('eiRates','Electricity rates',`
      <p>Enter the price you pay and the credit you receive per kWh. Use zero if you receive no export credit.</p>
      <form id="eiRates" autocomplete="off">
        <label>Currency<select name="currency">${currencies.map(code=>`<option ${rates?.currency===code?'selected':''}>${code}</option>`).join('')}</select></label>
        <label>Import price per kWh<input name="buy" inputmode="decimal" required maxlength="13" value="${rates?.buy??''}"></label>
        <label>Export credit per kWh<input name="sell" inputmode="decimal" required maxlength="13" value="${rates?.sell??''}"></label>
        <small>Rates stay in this browser profile. Estimates use flat rates and exclude fixed fees.</small>
        <div class="buttons"><button class="primary">Save rates</button>${rates?'<button type="button" class="secondary">Clear rates</button>':''}</div>
      </form>`);
    const form=document.getElementById('eiRates');
    function finish(){
      const saved=persist();
      closeModal();render();
      document.querySelector('[data-action="tariff"]')?.focus({preventScroll:true});
      toast(saved?(state.tariff?'Rates saved':'Rates cleared'):'Storage unavailable. Changes apply to this tab only.');
    }
    form.addEventListener('input',e=>e.target.setCustomValidity(''));
    form.querySelector('button.secondary')?.addEventListener('click',()=>{delete state.tariff;finish()});
    form.addEventListener('submit',e=>{
      e.preventDefault();
      const next={currency:form.elements.currency.value};
      for(const key of ['buy','sell']){
        const field=form.elements[key];
        next[key]=rate(field.value);
        if(next[key]===null){
          field.setCustomValidity('Enter a nonnegative amount with up to six digits on each side of the decimal separator.');
          field.reportValidity();return;
        }
      }
      if(valid(next)){state.tariff=next;finish()}
    });
  }
  return {section,edit,summarize,estimate,rate};
})();
if(typeof module!=='undefined')module.exports=RavenInsights;
