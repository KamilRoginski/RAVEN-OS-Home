'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {dispatch}=require('./runtime.cjs');
const path = require('node:path');
const fs = require('node:fs');
const {publicFiles, checkDirectory} = require('./prepare.cjs');
const {localRequest, weatherRequest, guides} = require('./main.cjs');
const root = path.join(__dirname,'public');

test('only a clean public tree and one installer icon can ship', () => {
  const files = new Map(publicFiles(root));
  checkDirectory(root,files);
  checkDirectory(path.join(__dirname,'build'),new Set(['icon.png']));
  assert.deepEqual(fs.readFileSync(path.join(__dirname,'build/icon.png')),
    fs.readFileSync(path.join(__dirname,'../icon.png')));
  assert.equal(files.get('server.cjs').toString(),fs.readFileSync(path.resolve(__dirname,'../../server.cjs'),'utf8'));
  assert(!files.has('home/personal.js'));
});

test('only weather, search and the exact IP city lookup can leave the desktop renderer', () => {
  const city='https://get.geojs.io/v1/ip/geo.json';
  assert(weatherRequest(city,'GET'));
  assert(!weatherRequest(city+'?ip=203.0.113.1','GET'));
  assert(!weatherRequest(city,'POST'));
  assert(weatherRequest('https://geocoding-api.open-meteo.com/v1/search?name=Rome','GET'));
  const url='https://api.open-meteo.com/v1/forecast';
  assert(weatherRequest(url,'GET'));
  assert(!weatherRequest(url,'POST'));
  for(const other of [url+'/extra',url.replace('https','http'),url.replace('.com/','.com.example/'),
      url.replace('api.', 'other@api.'),url.replace('forecast','search')])assert(!weatherRequest(other,'GET'));
});

test('untrusted destinations cannot open in the app or the system browser', () => {
  assert(localRequest('raven://app/home/#devices'));
  assert(localRequest('blob:raven://app/abc'));
  for (const url of ['file:///tmp/file','http://127.0.0.1:8792/office/',
      'raven://app@example.org/','https://my.homey.app/redirect']) {
    assert(!localRequest(url) && !guides.has(url));
  }
});

test('in-memory protocol serves only the application and preserves clean exports',async()=>{
  const route=require('./public/server.cjs');
  const read=async(url,headers={})=>{
    const response=await dispatch(new Request('raven://app'+url,{headers}),route);
    return {code:response.status,headers:Object.fromEntries(response.headers),bytes:Buffer.from(await response.arrayBuffer())};
  };
  assert.equal((await read('/home/',{origin:'https://example.org'})).code,403);
  assert.equal((await dispatch(new Request('raven://other/home/'),route)).status,403);
  assert.equal((await dispatch(new Request('raven://app/homey/read',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),route)).status,401);
  const auth={};
  const page=await read('/home/',auth);
  assert.equal(page.code,200);
  assert.match(page.headers['content-security-policy'],/script-src 'self'/);
  assert.match(page.bytes.toString(),/src="autolink\.js"/);
  const manifest=await read('/home/manifest.webmanifest',auth);
  assert.equal(manifest.code,200);
  for(const {src} of JSON.parse(manifest.bytes).icons){
    const icon=await read(new URL(src,'raven://app/home/').pathname,auth);
    assert.equal(icon.headers['content-type'],'image/png',src);
  }
  for(const [,name] of page.bytes.toString().matchAll(/(?:src|href)="([^"]+)"/g)) {
    if(!name.startsWith('#')) assert.equal((await read('/home/'+name,auth)).code,200,name);
  }
  for(const name of ['/office/','/home/personal.js','/agent-reports'])
    assert.equal((await read(name,auth)).code,404);
  const download=await read('/clean-copy',{...auth,'X-Raven-Copy':'download'});
  assert.equal(download.code,200);
  assert.equal(download.headers['content-type'],'application/zip');
  assert.equal(download.bytes.readUInt32LE(0),0x04034b50);
});
