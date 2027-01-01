'use strict';
const {origin}=require('./runtime.cjs');
// Keep documentation in the default browser. Do not hand arbitrary renderer
// URLs, local paths or custom protocols to the operating system.
const guides = new Set([
  'https://ollama.com/download',
  'https://open-meteo.com/', 'https://www.geonames.org/',
  'https://my.homey.app/',
  'https://support.homey.app/hc/en-us/articles/8178797067292',
  'https://support.homey.app/hc/en-us/articles/12934291420060',
  'https://support.google.com/googlehome/answer/13127223?hl=en',
  'https://www.home-assistant.io/docs/authentication/#managing-account-access',
  'https://www.home-assistant.io/integrations/matter/',
  'https://www.home-assistant.io/integrations/matter/#sharing-a-device-from-another-platform-with-home-assistant',
  'https://www.home-assistant.io/integrations/homekit_controller/',
  'https://www.home-assistant.io/integrations/nest/',
  'https://www.home-assistant.io/integrations/sma/',
  'https://www.home-assistant.io/integrations/tesla_fleet/',
  'https://www.home-assistant.io/integrations/nuki/',
  'https://www.home-assistant.io/integrations/shelly/',
  'https://www.home-assistant.io/integrations/hue/',
  'https://www.home-assistant.io/integrations/tradfri/',
  'https://www.home-assistant.io/integrations/alexa_devices/'
]);

function localRequest(url) {
  return url.startsWith(origin + '/') || url.startsWith('blob:' + origin + '/') || url.startsWith('data:image/');
}
function weatherRequest(url, method) {
  if (method !== 'GET') return false;
  try {
    const u = new URL(url);
    return !u.username && !u.password &&
      ((u.origin==='https://geocoding-api.open-meteo.com' && u.pathname==='/v1/search') ||
       (u.origin==='https://api.open-meteo.com' && u.pathname==='/v1/forecast') ||
       u.href==='https://get.geojs.io/v1/ip/geo.json');
  } catch { return false; }
}

module.exports={localRequest,weatherRequest,guides};
