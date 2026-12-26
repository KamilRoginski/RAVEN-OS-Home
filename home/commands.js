// Offline intent recognition only. No device I/O, network, or stored state.
(() => {
  const pages = {
    overview: /^(overview|home|house|property|orbit|dashboard|home overview|satellite|aerial|ubersicht|anwesen)$/,
    energy: /^(energy|power|solar|solar panels|energie|strom)$/,
    devices: /^(devices?|connections?|homey|meters?|gerate|zahler)$/,
    security: /^(security|perimeter|access|cameras?|sicherheit|kameras?)$/,
    climate: /^(climate|heating|thermostat|klima|heizung)$/,
    garage: /^(garage|vehicles?|cars?|fahrzeuge?)$/,
    automations: /^(automations?|routines?|scenes?|automatisierungen?|szenen?)$/,
    settings: /^(settings|preferences|configuration|einstellungen)$/,
    activity: /^(activity|activity log|events?|history|notifications?|logs?|verlauf|aktivitaten)$/
  };
  const topics = {
    identity: /\b(who are you|your name|what does raven|wer bist du|wie heisst du)\b/,
    help: /\b(help|commands|what can (i|you)|hilfe|befehle)\b/,
    time: /\b(time|date|what day|uhr|uhrzeit|datum)\b/,
    oil: /\b(oil|fuel|olstand|heizol|oltank)\b/,
    garage: /\b(garage|gate|car|ev|vehicle|wallbox|garagentor|auto)\b/,
    grid: /\b(grid|export\w*|import\w*|feed in|netz\w*|einspeis\w*)\b/,
    battery: /\b(battery|batteries|charge|charging|soc|batterie|speicher|akku)\b/,
    solar: /\b(solar\w*|panels?|pv|generation|generating|producing|photovoltaik)\b/,
    usage: /\b(usage|consum\w*|using|load|energy|power|electricity|verbrauch\w*|strom\w*)\b/,
    security: /\b(secure|safe|security|doors?|locks?|locked|unlocked|alarm|armed|disarmed|perimeter|cameras?|tur|haustur|sicher\w*)\b/,
    lights: /\b(lights?|lighting|licht\w*|beleuchtung)\b/,
    climate: /\b(temp|temperature\w*|thermostat|heat\w*|climate|humidity|warm|cold|hot|heizung|klima)\b/,
    briefing: /\b(brief\w*|report|status|summary|today|good morning|how is (the |my )?(home|house)|bericht|guten morgen)\b/
  };
  const switches = {
    lights: /^((all )?(outside |outdoor |exterior |garden |yard |driveway |porch |front )?(lights?|lighting)|aussenlicht|licht|gartenlicht|aussenbeleuchtung)$/,
    charging: /^((ev |car |vehicle )?(charging|charger)|wallbox|laden|ladestation)$/,
    heat: /^(heat|heating|heater|heating system|thermostat|heizung)$/,
    armed: /^(alarm|security|security system|alarm system|perimeter|alarmanlage)$/
  };
  const set = (key, value) => ({ type: 'set', key, value });
  const match = (entries, text) => Object.keys(entries).find(key => entries[key].test(text));

  globalThis.ravenCommand = input => {
    const unknown = { type: 'unknown' };
    if (typeof input !== 'string' || input.length > 500 || /[-–−]\s*\d/.test(input)) return unknown;
    const s = input.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
      .replace(/[’']/g, '').replace(/(\d),(\d)/g, '$1.$2').replace(/[,!:°–-]/g, ' ')
      .replace(/\s+/g, ' ').trim().replace(/[.?]+$/, '').trim()
      .replace(/^(?:(?:hey|hi|hello|ok|okay|hallo) )?raven(?: os)?\b */, '')
      .replace(/^(please|bitte) | (please|bitte)$/g, '');
    if (!s || /\b(dont|do not|not|never|cancel|except|unless|without|avoid|nicht|kein\w*|nie|abbrechen)\b/.test(s)) return unknown;
    // Mutations require one complete imperative. Questions and compound phrases cannot toggle anything.
    if (!input.includes('?') && !/\b(and|or|then|und|oder|dann)\b/.test(s)) {
      if (/^(lock|unlock)( (the |my )?(front |entry |main )?(doors?|house|home|front entrance))?$/.test(s))
        return set('locked', s.startsWith('lock'));
      if (/^(arm|disarm)( (the |my )?(security|alarm|security system|system|alarm system|house|home|perimeter))?$/.test(s))
        return set('armed', s.startsWith('arm'));
      if (/^(open|close|shut) (the |my )?(garage door|garage gate|gate)$/.test(s))
        return set('gate', s.startsWith('open'));
      if (/^(offne|schliesse) (das )?garagentor$/.test(s)) return set('gate', s.startsWith('offne'));
      if (/^(start|stop|pause|resume) charging( (the |my )?(car|ev))?$/.test(s))
        return set('charging', /^(start|resume)/.test(s));
      const sw = s.match(/^(?:turn |switch |set |schalte |mach )?(on |off )?(?:the |my |die |das )?(.+?)(?: (on|off|an|ein|aus))?$/);
      if (sw && !!sw[1] !== !!sw[3]) {
        const key = match(switches, sw[2]);
        if (key) return set(key, /^(on|an|ein)$/.test((sw[1] || sw[3]).trim()));
      }
      const target = s.match(/^(?:(?:set|change|adjust|stelle) )?(?:(?:the|my|die) )?(?:heat|heating|thermostat|temperature|temp|target|climate|heizung|temperatur) (?:to |at |auf )?(\d{2}(?:\.\d)?)(?: ?degrees?)?(?: ?(?:c|celsius|grad))?$/);
      if (target && +target[1] >= 12 && +target[1] <= 28) return set('target', +target[1]);
      if (target) return unknown;
      if (/^(good ?night|bedtime|gute nacht|prepare (the |my )?(house|home) for (the )?night)$/.test(s)) return { type: 'scene', scene: 'night' };
      if (/^(im home|i am home|im back|ich bin zuhause)$/.test(s)) return { type: 'scene', scene: 'home' };
      if (/^(im leaving|i am leaving|im away|ich gehe)$/.test(s)) return { type: 'scene', scene: 'away' };
      const scene = s.match(/^(?:(?:activate|enable|set|switch to|run|start) )?(?:the )?(home|away|night)(?: mode| scene)?$/);
      if (scene && s !== 'home') return { type: 'scene', scene: scene[1] };
    }
    const dest = s.replace(/^(show( me)?|open|view|go to|bring up|take me to|navigate to|display|offne|zeige?( mir)?) /, '')
      .replace(/^(the|my|das|die|den) /, '').replace(/ (from above|view|overview|page|panel|dashboard|tab|controls|anzeigen)$/, '');
    const page = match(pages, dest);
    if (page) return { type: 'page', page };
    const topic = match(topics, s);
    return topic ? { type: 'query', topic } : unknown;
  };
})();
