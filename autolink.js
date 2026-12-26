(function (root) {
  'use strict';

  // Match labels, never an appliance's current wattage, the order in which
  // entities arrived, or the sign of a single instantaneous reading.
  const watts = {mW:0.001,W:1,kW:1000,MW:1000000};
  const words = value => String(value ?? '')
    .replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2').replace(/([a-z])([A-Z])/g,'$1 $2')
    .toLowerCase().replace(/ß/g,'ss').normalize('NFKD').replace(/\p{Mark}/gu,'')
    .replace(/[^a-z0-9]+/g,' ').trim();

  function usable(c, now) {
    if (!c || !c.id || !Number.isFinite(c.value) || c.available===false || c.stale===true) return false;
    if (c.lastUpdated != null) {
      const age = now - (typeof c.lastUpdated==='number' ? c.lastUpdated : Date.parse(c.lastUpdated));
      if (!Number.isFinite(age) || age < -300000 || age > 900000) return false;
    }
    return true;
  }

  function compatible(key, unit, c) {
    let value = c.value;
    if (unit==='W' && Object.hasOwn(watts,c.units)) value *= watts[c.units];
    else if (unit==='°C' && c.units==='°F') value = (value-32)*5/9;
    else if (unit!==c.units) return false;
    if (Math.abs(value)>1e9) return false;
    if (key==='batterySOC') return value>=0 && value<=100;
    return value>=0 || ['gridNet','hotWater','outdoor'].includes(key);
  }

  const phase = /\b(l[123]|phase ?[123abc]|[123] phase|string ?\d+|mppt ?\d+)\b/;
  const direction = /\b(import(?:ed)?|export(?:ed)?|feed in|einspeis\w*|bezug\w*|netzbezug\w*|netzeinspeis\w*|strombezug\w*)\b/;
  const appliance = /\b(door\w*|gate|opener|tor|garagentor\w*|tur\w*|tuer\w*|lock|camera|kamera|bell|klingel|alarm|phone|mobile|tablet|watch|remote|thermostat|window|fenster|motion|bewegung\w*|smoke|rauchmelder|ev|wallbox|charger|charging|vehicle|car|auto|fahrrad|bike|light|lamp|washing|washer|dryer|oven|fridge|dishwasher|pump|fan|tv|computer)\b/;
  const outlet = /\b(plug|socket|outlet|steckdose|switch|schalter)\b/;
  const battery = /\b(battery|batterie|akku|speicher|stromspeicher|heimspeicher|batteriespeicher|storage|soc|ladezustand|batterieladung)\b/;
  const solar = /\b(pv|solar|solarstrom|solaranlage|solarleistung|photovoltaic[s]?|photovoltaik|fotovoltaik|pvleistung|pvanlage|pverzeugung)\b/;
  const grid = /\b(grid|netz|netzleistung|netzsaldo|netzaustausch|netzanschluss|netzzahler|netzzaehler|bidirectional|zweirichtungs\w*)\b/;
  const garage = /\b(garage (?:smart |total |electricity |energy )?(?:power|consumption|demand|load|meter|circuit|outlet|socket|plug|strom|leistung|verbrauch|steckdose)|garagenverbrauch|garagenstrom|garagensteckdose)\b/;
  const house = /\b((?:whole |total )?(?:home|house|household|site|building|haus|gebaude|gebaeude) (?:electricity |energy |power |total )?(?:consumption|demand|load|usage|verbrauch|bedarf)|whole (?:home|house|site|building)|(?:home|house|site) (?:energy |power )?(?:monitor|meter) total (?:demand|consumption|load)|hausverbrauch|hausstrom(?:verbrauch)?|hausbedarf|gesamtverbrauch|gesamtleistung haus|gebae?udeverbrauch)\b/;
  const storage = /\b((?:home|house|solar|pv|stationary|household|storage|inverter) battery|battery storage|(?:home|energy|solar|pv) storage|(?:haus|heim|solar|pv|strom|energie|batterie)speicher|heimbatterie|hausbatterie|speicher ladezustand|speicher soc)\b/;
  const outdoor = /\b(outdoor(?:s)?|outside|exterior|aussen(?:temperatur|luft(?:temperatur)?|fue?hler|sensor)?|aussentemp|garten(?:temperatur)?)\b/;
  const water = /\b(hot water|dhw|domestic water|warmwasser(?:temperatur|speicher|fue?hler)?|brauchwasser(?:temperatur)?|trinkwarmwasser\w*)\b/;

  function candidates(d,c) {
    // Home Assistant includes semantic entity names. Homey device IDs are opaque.
    const entity = typeof d.id==='string' && d.id.startsWith('sensor.') ? d.id.slice(7) : '';
    const text = words([d.name,c.title,c.id,entity].join(' '));
    if (/\b(target|set ?point|limit|forecast|prediction|maximum|minimum|peak|average|rated|capacity|yesterday|daily|monthly|lifetime|soll\w*|ziel\w*|prognose|mittelwert|nennleistung)\b/.test(text)) return [];
    if (Object.hasOwn(watts,c.units)) {
      if (phase.test(text) || direction.test(text) || appliance.test(text) || battery.test(text) ||
          /^meter_power([._]|$)/.test(c.id) ||
          /\b(cumulative|total yield|today|energy total|ertrag|zahlerstand|zaehlerstand)\b/.test(text)) return [];
      const keys = [];
      const production = solar.test(text) || /\b(?:roof inverter|wechselrichter) (?:generation|erzeugung|produktion)\b/.test(text);
      if (production && !outlet.test(text)) keys.push('solar');
      if (house.test(text) && !outlet.test(text)) keys.push('siteLoad');
      if ((garage.test(text) || words(d.name)==='garage' && words(c.id)==='measure power') &&
          !production && !grid.test(text)) keys.push('garage');
      if (!outlet.test(text) && /\b(net grid|grid net|grid exchange|grid balance|signed grid|bidirectional (?:grid )?(?:meter|power)|netzleistung|netzsaldo|netzaustausch|netz (?:leistung|saldo|austausch)|zweirichtungszae?hler)\b/.test(text)) keys.push('gridNet');
      return keys;
    }
    if (c.units==='%') {
      if (appliance.test(text) || outlet.test(text) ||
          /\b(health|soh|humidity|reserve|moisture|feuchte|wirkungsgrad|efficiency|degradation)\b/.test(text)) return [];
      if (storage.test(text) && battery.test(text)) return ['batterySOC'];
    } else if (c.units==='°C' || c.units==='°F') {
      if (/\b(indoor|room|inside|supply|return|flow|vorlauf\w*|rucklauf\w*|ruecklauf\w*|innen\w*|feels like|dew point)\b/.test(text)) return [];
      return [water.test(text) && 'hotWater',outdoor.test(text) && 'outdoor'].filter(Boolean);
    } else if (c.units==='Hz' && /\b(compressor|verdichter(?:frequenz)?|kompressor(?:frequenz)?)\b/.test(text) &&
               !grid.test(text) && !/\b(fan|mains|lufter|luefter|netzfrequenz)\b/.test(text)) {
      return ['compressor'];
    }
    return [];
  }

  // Use the scenario clock for the fixed demo, wall time for live feeds.
  function hmAutoMatch(devices, metrics, now=Date.now()) {
    const possible = new Map(), conflicts = new Set();
    for (const d of Array.isArray(devices) ? devices : []) {
      if (!d?.id || d.available===false || d.ready===false || !Array.isArray(d.capabilities)) continue;
      for (const c of d.capabilities) {
        if (!usable(c,now)) continue;
        const keys = candidates(d,c);
        for (const key of keys) {
          if (!Object.hasOwn(metrics,key) || !compatible(key,metrics[key].unit,c)) continue;
          if (keys.length>1 || possible.has(key)) conflicts.add(key);
          possible.set(key,JSON.stringify([d.id,c.id]));
        }
      }
    }
    const bindings = {}, ambiguous = [];
    for (const key of Object.keys(metrics)) {
      if (conflicts.has(key)) ambiguous.push(key);
      else if (possible.has(key)) bindings[key] = {id:possible.get(key),reverse:false};
    }
    return {bindings,ambiguous};
  }
  root.hmAutoMatch = hmAutoMatch;
  if (typeof module!=='undefined' && module.exports) module.exports = {hmAutoMatch};
})(globalThis);
