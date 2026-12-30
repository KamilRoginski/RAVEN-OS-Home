'use strict';

// The browser sends a local API key once. Only an opaque, short-lived handle
// goes back to the caller. No persistent store or shared "current home".
const http = require('node:http');
const https = require('node:https');
const { isIPv4 } = require('node:net');
const dgram = require('node:dgram');
const { networkInterfaces } = require('node:os');
const { randomBytes, createHash } = require('node:crypto');
const IDLE_MS = 30 * 60 * 1000;
const MAX_BODY = 8192;
const MAX_DEVICES_BODY = 16 * 1024 * 1024;

class BridgeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function privateAddress(address) {
  if (typeof address !== 'string' || !isIPv4(address)) return false;
  const [a,b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

// One-shot DNS-SD queries on the default LAN (RFC 6762 §§5.1 and 6.7).
// Ask only for the two hub services. Never follow addresses, URLs or TXT
// values from a packet. The sender is a suggestion, not an authenticated hub.
const serviceNames = {homey:'_homey._tcp.local', assistant:'_home-assistant._tcp.local'};
function discoveryPacket(provider, id) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id);
  header.writeUInt16BE(1,4);
  const labels = serviceNames[provider].split('.').flatMap(l=>[l.length,...Buffer.from(l)]);
  return Buffer.concat([header,Buffer.from([...labels,0,0,12,0,1])]);
}
function announcedHub(bytes, provider, id) {
  if(bytes.length<12 || bytes.length>9000 || bytes.readUInt16BE()!==id ||
     (bytes.readUInt16BE(2)&0xf80f)!==0x8000)return false;
  const questions=bytes.readUInt16BE(4),answers=bytes.readUInt16BE(6);
  if(questions>8 || answers>64)return false;
  // mDNS labels may be compressed. Only backward references are allowed,
  // with independent bounds for the original record and expanded name.
  function name(at,limit=bytes.length) {
    let end=0,total=0;
    const labels=[];
    for(let i=0;i<64&&at<limit;i++){
      const n=bytes[at++];
      if(!n)return {labels,end:end||at};
      if((n&192)===192 && at<limit){
        const pointer=(n&63)*256+bytes[at++];
        if(pointer<12||pointer>=at-2)return null;
        if(!end)end=at;
        limit=at-2;at=pointer;continue;
      }
      if(n>63||at+n>limit||(total+=n+1)>255)return null;
      labels.push(bytes.toString('utf8',at,at+n).toLowerCase());at+=n;
    }
    return null;
  }
  const target=serviceNames[provider].split('.');
  const matches=labels=>labels.length===target.length&&target.every((v,i)=>labels[i]===v);
  let at=12;
  for(let i=0;i<questions;i++){
    const q=name(at);
    if(!q||q.end+4>bytes.length)return false;
    at=q.end+4;
  }
  for(let i=0;i<answers;i++){
    const owner=name(at);
    if(!owner||owner.end+10>bytes.length)return false;
    at=owner.end;
    const end=at+10+bytes.readUInt16BE(at+8);
    if(end>bytes.length)return false;
    if(matches(owner.labels)&&bytes.readUInt16BE(at)===12&&
       (bytes.readUInt16BE(at+2)&0x7fff)===1&&bytes.readUInt32BE(at+4)>0){
      const instance=name(at+10,end);
      if(instance?.end===end&&instance.labels[0]&&matches(instance.labels.slice(1)))return true;
    }
    at=end;
  }
  return false;
}
function localSource(ip,interfaces) {
  if(!privateAddress(ip))return false;
  const n=s=>s.split('.').reduce((a,b)=>(a<<8)|Number(b),0);
  return interfaces.some(i=>i.family==='IPv4'&&!i.internal&&privateAddress(i.address)&&
    isIPv4(i.netmask)&&n(i.netmask)!==0&&((n(ip)^n(i.address))&n(i.netmask))===0);
}
function discoverHub(provider) {
  return new Promise((resolve,reject)=>{
    const id=randomBytes(2).readUInt16BE();
    const query=discoveryPacket(provider,id);
    const interfaces=Object.values(networkInterfaces()).flat();
    const socket=dgram.createSocket('udp4'),found=new Set();
    let finished=false,packets=0;
    const timer=setTimeout(()=>finish(),2200);
    function finish(err){
      if(finished)return;
      finished=true;clearTimeout(timer);
      try{socket.close()}catch{}
      if(err)reject(new BridgeError(503,'Local discovery is unavailable. Enter the address from your hub settings.'));
      else resolve([...found].sort());
    }
    socket.on('error',finish);
    socket.on('message',(bytes,sender)=>{
      if(finished||sender.port!==5353||++packets>128||!localSource(sender.address,interfaces))return;
      if(announcedHub(bytes,provider,id))found.add(sender.address);
      if(found.size>=12)finish();
    });
    try{
      socket.bind(0,()=>{
        if(finished)return;
        try{
          socket.setMulticastTTL(1);
          socket.send(query,5353,'224.0.0.251',err=>{if(err)finish(err)});
        }catch(e){finish(e)}
      });
    }catch(e){finish(e)}
  });
}

// Homey documents a certificate for <dashed-ip>.homey.homeylocal.com.
// Connect straight to the validated IP with this TLS name and Host. There
// is no DNS lookup, user-provided path, fallback to HTTP or redirect follow.
// https://support.homey.app/hc/en-us/articles/8178797067292
function getDevices(address, key) {
  const name = address.replaceAll('.', '-') + '.homey.homeylocal.com';
  return readHub(https, 'Homey', {
    hostname: address, port: 443, servername: name, rejectUnauthorized: true,
    path: '/api/manager/devices/device/',
    headers: { Host: name, Accept: 'application/json', Authorization: 'Bearer ' + key }
  });
}

// https://developers.home-assistant.io/docs/api/rest/
// The optional DNS name is used only for the certificate and Host header.
// The socket always connects directly to the validated IPv4 address.
function assistantEndpoint({address, port=8123, hostname=''}) {
  const loopback = address === '127.0.0.1';
  if (!loopback && !privateAddress(address))
    throw new BridgeError(400,'Enter a private IPv4 address or 127.0.0.1 for Home Assistant on this computer.');
  if (port !== 8123 && (loopback || port !== 443))
    throw new BridgeError(400,'Use port 8123, or port 443 for a local HTTPS proxy.');
  if (typeof hostname !== 'string' || (hostname && (
      loopback || hostname.length > 253 || !/\.[a-z][a-z0-9-]*$/i.test(hostname) ||
      hostname.split('.').some(part=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))))
    throw new BridgeError(400,'Enter just the certificate hostname for a LAN connection. Leave it blank on this computer.');
  return {address, port, hostname:hostname.toLowerCase(), loopback};
}

function getStates({address, port, hostname, loopback}, key) {
  const Host = (hostname || address) + (port === 443 ? '' : ':' + port);
  return readHub(loopback ? http : https, 'Home Assistant', {
    hostname:address, port, path:'/api/states',
    ...(loopback ? {} : {rejectUnauthorized:true, servername:hostname}),
    headers:{Host, Accept:'application/json', Authorization:'Bearer ' + key}
  });
}

function readHub(transport, hub, options) {
  return new Promise((resolve, reject) => {
    const request = transport.request({...options, method:'GET', agent:false}, response => {
      response.on('error', reject);
      if (response.statusCode !== 200) {
        const denied = [401,403].includes(response.statusCode);
        reject(new BridgeError(denied ? 403 : 502, denied
          ? hub+' denied access. Check your credential and read permissions.'
          : hub+' did not return the device list. Check your connection settings.'));
        response.destroy();
        return;
      }
      const parts = [];
      let total = 0;
      response.on('data', chunk => {
        total += chunk.length;
        if (total > MAX_DEVICES_BODY) {
          reject(new BridgeError(502, 'The '+hub+' device list exceeds 16 MB.'));
          response.destroy();
        } else parts.push(chunk);
      });
      response.on('end', () => {
        try {
          const devices = JSON.parse(Buffer.concat(parts).toString('utf8'));
          resolve({ devices, identity: hub==='Homey' ? response.headers['x-homey-id'] : undefined });
        } catch {
          reject(new BridgeError(502, hub+' returned an invalid device list.'));
        }
      });
    });
    const timer = setTimeout(() => {
      reject(new BridgeError(504, hub+' did not respond in 10 seconds. Check the local network.'));
      request.destroy();
    }, 10000);
    request.on('close', () => clearTimeout(timer));
    request.on('error', reject);
    request.end();
  });
}

const knownUnits = new Map(Object.entries({
  measure_power:'W', meter_power:'kWh', measure_battery:'%', measure_current:'A',
  measure_voltage:'V', measure_frequency:'Hz', measure_temperature:'°C',
  measure_power_factor:'', onoff:''
}));
const electricalUnits = new Set([
  'W', 'kW', 'MW', 'mW', 'Wh', 'kWh', 'MWh', 'VA', 'kVA', 'var', 'VAr', 'kVAr',
  'A', 'mA', 'V', 'mV', 'Hz', '°C', '°F'
]);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function label(value, fallback) {
  if (record(value)) value = value.en || Object.values(value).find(v => typeof v === 'string');
  return typeof value === 'string' && value.trim() ? value.trim().slice(0,160) : fallback;
}
function timestamp(value) {
  if (typeof value !== 'string' && !Number.isFinite(value)) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
function normalize(devices) {
  if (!record(devices)) throw new BridgeError(502, 'Expected a Homey device dictionary.');
  const result = [];
  for (const [key,d] of Object.entries(devices)) {
    if (!record(d) || !record(d.capabilitiesObj)) continue;
    const id = label(d.id,key);
    const available = d.available !== false && d.ready !== false;
    const capabilities = [];
    for (const [code,c] of Object.entries(d.capabilitiesObj)) {
      if (!record(c) || !code || code.length > 180) continue;
      const type = code.split('.')[0];
      const units = label(c.units, knownUnits.get(type) ?? '');
      const battery = units === '%' && /battery|charge|(^|[_.])soc([_.]|$)/i.test(code);
      if (!knownUnits.has(type) && !electricalUnits.has(units) && !battery) continue;
      const valid = type === 'onoff' ? typeof c.value === 'boolean' : Number.isFinite(c.value);
      capabilities.push({
        id: code, title: label(c.title, code), units,
        value: available && valid ? c.value : null, lastUpdated: timestamp(c.lastUpdated)
      });
    }
    if (capabilities.length) result.push({
      id, name: label(d.name, id), class: label(d.class,'other'), available, capabilities
    });
  }
  return result;
}

// GET /api/states also contains locations, people, cameras, calendars and
// arbitrary third-party attributes. Project only supported readings, never a
// complete entity or its raw attributes, onto the existing meter schema.
const sensorTypes = [
  ['power',       'measure_power',       'Power',       ['mW','W','kW','MW']],
  ['energy',      'meter_power',         'Energy',      ['mWh','Wh','kWh','MWh','GWh']],
  ['voltage',     'measure_voltage',     'Voltage',     ['mV','V','kV']],
  ['current',     'measure_current',     'Current',     ['μA','mA','A']],
  ['frequency',   'measure_frequency',   'Frequency',   ['mHz','Hz','kHz','MHz','GHz']],
  ['temperature', 'measure_temperature', 'Temperature', ['°C','°F']],
  ['battery',     'measure_battery',     'Battery',     ['%']]
];
function assistantDevices(states) {
  if (!Array.isArray(states)) throw new BridgeError(502,'Expected a Home Assistant state list.');
  const devices = [];
  for (const item of states) {
    if (!record(item) || typeof item.entity_id !== 'string' || typeof item.state !== 'string') continue;
    const id = item.entity_id;
    if (!/^(sensor|switch|light|fan|binary_sensor)\.[a-z0-9_]{1,244}$/.test(id)) continue;
    const domain = id.split('.')[0];
    const attributes = record(item.attributes) ? item.attributes : {};
    const kind = attributes.device_class;
    let code = 'onoff', title = 'State', units = '', value = null;
    if (domain === 'sensor') {
      units = attributes.unit_of_measurement;
      const type = sensorTypes.find(([name,,,allowed])=>allowed.includes(units) &&
        (!kind || kind===name || (name==='energy' && kind==='energy_storage')));
      if (!type) continue;
      if (units==='%' && kind!=='battery' && !/[._](battery|soc|state_of_charge)(_|$)/.test(id)) continue;
      [,code,title] = type;
      const s = item.state.trim();
      if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) && Number.isFinite(Number(s)))
        value = Number(s);
      if (units==='%' && (value<0 || value>100)) value = null;
    } else {
      if (domain==='binary_sensor' && !['power','plug','running','battery_charging'].includes(kind)) continue;
      if (item.state==='on' || item.state==='off') value = item.state==='on';
    }
    const lastUpdated = timestamp(item.last_reported) || timestamp(item.last_updated) || timestamp(item.last_changed);
    const name = typeof attributes.friendly_name==='string' ? label(attributes.friendly_name,id) : id;
    devices.push({id, name, class:domain, available:value!==null,
      capabilities:[{id:code, title, units, value, lastUpdated}]});
  }
  return devices;
}

async function parseBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new BridgeError(415, 'Use a JSON request.');
  const tooLarge = new BridgeError(413, 'Request body too large.');
  if (Number(req.headers['content-length']) > MAX_BODY) throw tooLarge;
  const parts = [];
  let bytes = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > MAX_BODY) throw tooLarge;
    parts.push(Buffer.from(chunk));
  }
  if (!bytes) return {};
  let value;
  try { value = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch {}
  if (!record(value)) throw new BridgeError(400,'Expected a JSON object.');
  return value;
}

function createBridge({ host = '127.0.0.1:8792', fetchDevices = getDevices, now = Date.now, discover=discoverHub } = {}) {
  const sessions = new Map();
  const lastDiscovery=new Map();
  function forget(session) {
    clearTimeout(session.timer);
    sessions.delete(session.token);
    session.key = '';
  }
  function touch(session) {
    clearTimeout(session.timer);
    session.expiry = now() + IDLE_MS;
    session.timer = setTimeout(() => forget(session), IDLE_MS);
    session.timer.unref();
  }
  return async function homey(req, res) {
    const send = (status, data) => {
      res.writeHead(status, {
        'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin'
      });
      res.end(JSON.stringify(data));
    };
    const expired = new BridgeError(401, 'Session ended. Reconnect your hub.');
    let session;
    try {
      if (req.method !== 'POST') throw new BridgeError(405, 'Use POST.');
      if (req.headers.host !== host || req.headers.origin !== 'http://' + host)
        throw new BridgeError(403, 'Open RAVEN on this computer at http://' + host + '/home/.');
      if (!['/homey/connect','/homey/read','/homey/disconnect','/homey/discover'].includes(req.url))
        throw new BridgeError(404,'Unknown hub operation.');
      const body = await parseBody(req);
      if(req.url==='/homey/discover'){
        const {provider}=body;
        if(req.headers['x-raven-session']||Object.keys(body).length!==1||
          typeof provider!=='string'||!Object.hasOwn(serviceNames,provider))
          throw new BridgeError(400,'Choose a supported hub to find nearby.');
        if(now()-(lastDiscovery.get(provider)??-Infinity)<5000)
          throw new BridgeError(429,'Wait five seconds before looking again.');
        lastDiscovery.set(provider,now());
        try{
          const addresses=await discover(provider);
          return send(200,{provider,addresses:[...new Set(addresses.filter(privateAddress))].slice(0,12)});
        }catch{
          throw new BridgeError(503,'Discovery unavailable. Enter the hub address from its network settings.');
        }
      }
      const connecting = req.url === '/homey/connect';
      if (connecting) {
        const provider = body.provider === undefined ? 'homey' : body.provider;
        if (!['homey','assistant'].includes(provider)) throw new BridgeError(400,'Unknown hub provider.');
        const endpoint = provider==='assistant' ? assistantEndpoint(body) : null;
        if (!endpoint && !privateAddress(body.address))
          throw new BridgeError(400, 'Enter the private IPv4 address of your Homey Pro, e.g. 192.168.1.20.');
        if (typeof body.key !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(body.key))
          throw new BridgeError(400,'Enter a valid API key or token without spaces.');
        if (sessions.size >= 32) throw new BridgeError(429,'Too many sessions. Disconnect an unused session.');
        session = {provider, monitor:body.monitor===true, endpoint, address:body.address, key:body.key, token:randomBytes(32).toString('hex')};
      } else {
        session = sessions.get(req.headers['x-raven-session']);
        if (!session) throw expired;
        if (session.expiry <= now() || req.url === '/homey/disconnect') {
          forget(session);
          if (req.url === '/homey/disconnect') return send(200, {ok:true});
          throw expired;
        }
      }
      const raw = session.endpoint ? await getStates(session.endpoint,session.key)
        : await fetchDevices(session.address, session.key);
      const {devices:dict, identity} = session.endpoint || fetchDevices===getDevices ? raw : {devices:raw};
      const devices = session.endpoint ? assistantDevices(dict) : normalize(dict);
      const watch=session.monitor?require('./home/monitor.js').project(dict,session.provider):undefined;
      if (session.key.length>=8 && JSON.stringify({devices,watch}).includes(session.key))
        throw new BridgeError(502,'Unexpected credentials in the upstream device list.');
      const identityHash = typeof identity === 'string' && identity
        ? createHash('sha256').update('homey:' + identity).digest('hex') : null;
      if (connecting) {
        // Keep the fallback stable within this session even if devices change.
        const fallback = session.endpoint
          ? ['assistant',session.endpoint,devices.map(d=>d.id).sort()]
          : ['devices',Object.keys(dict).sort()];
        session.hub = identityHash || createHash('sha256').update(JSON.stringify(fallback)).digest('hex');
        session.identityHash = identityHash;
        sessions.set(session.token, session);
      } else if (!sessions.has(session.token) || session.expiry <= now() ||
          (session.identityHash && session.identityHash !== identityHash)) {
        forget(session);
        throw expired;
      }
      touch(session);
      send(200, { ...(connecting ? {token:session.token} : {}), provider:session.provider, hub:session.hub,
        at:new Date(now()).toISOString(), devices,watch });
    } catch (err) {
      // Never echo upstream response bodies, request headers or exception text.
      if (err instanceof BridgeError) {
        if (session && err.status === 403) forget(session);
        return send(err.status,{error:err.message});
      }
      send(502,{error:session?.endpoint
        ? 'Unable to reach Home Assistant. Check the IP, port and trusted LAN certificate.'
        : 'Unable to reach Homey over HTTPS. Verify the IP, network and Homey certificate.'});
    }
  };
}
module.exports = {createBridge, discoveryPacket, announcedHub, localSource};
