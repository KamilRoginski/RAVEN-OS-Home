'use strict';

const {createHash}=require('node:crypto');
const {crc32}=require('node:zlib');
const fs=require('node:fs');
const path=require('node:path');

// These are the only inputs for a shared copy. Nothing from browser storage,
// server sessions, user uploads, exports or auxiliary folders is collected.
const names=[
  'home/continuity.js','test/continuity.cjs',
  'home/connectivity.js','test/connectivity.cjs',
  'home/visuals.js','home/visuals.css','test/visuals.cjs',
  'home/powerlab.js','home/powerlab.css','test/powerlab.cjs',
  'home/caretaker.js','test/caretaker.cjs',
  'home/monitor.js','home/monitor.css','test/monitor.cjs','home/access.js','home/access.css','test/access.cjs',
  'home/readiness.js','home/readiness.css','test/readiness.cjs',
  'home/studio.js','home/studio.css','home/replay.js','home/replay.css','test/replay.cjs',
  'home/guide.js','home/guide.css','test/guide.cjs',
  'home/utilities.js','test/utilities.cjs',
  'home/lens.js','home/lens.css','test/lens.cjs',
  'home/blackout.js','home/blackout.css','test/blackout.cjs',
  'home/climate.js','home/climate.css','test/climate.cjs',
  'home/renovate.js','home/renovate.css','test/renovate.cjs',
  'home/vehicles.js','home/vehicles.css','test/vehicles.cjs',
  'home/maintenance.js','home/maintenance.css','test/maintenance.cjs',
  'home/companion.js','home/companion.css','test/companion.cjs','home/intelligence.js','home/intelligence.css','test/intelligence.cjs',
  'home/reasoning.js','home/assistant.js','home/voice.js','home/core.js','home/conversation.js','home/conversation.css','brain.cjs','localai.cjs','test/voice.cjs','test/brain.cjs','test/reasoning.cjs',
  'home/optics.js','test/optics.cjs','test/speed.cjs',
  'test/setup.cjs',
  'home/suite.js','home/suite.css','test/suite.cjs',
  'home/vault.js','home/updates.js','test/vault.cjs','test/updates.cjs',
  'home/planner.js','home/advisor.js','home/planner.css','test/planner.cjs','test/advisor.cjs',
  'home/capture.js','home/capture.css','test/capture.cjs',
  'home/family.js','test/family.cjs',
  'home/flow.js','home/flow.css','test/flow.cjs','home/weather.js','home/weather.css','test/weather.cjs',
  'home/assets/icon-192.png','home/assets/icon-512.png','home/manifest.webmanifest','home/sw.js',
  'home/autolink.js','test/autolink.cjs',
  'home/assets/raven.svg','home/assets/residence.png','home/assets/satellite.png',
  'home/app.js','home/commands.js','home/data.js','home/icons.js','home/index.html',
  'home/LICENSE','home/model.js','home/style.css','home/homey-ui.js','home/homey.css',
  'home/insights.js','home/insights.css','test/insights.cjs','Start_RAVEN.command','homey.cjs','server.cjs','release.cjs','Start_RAVEN.cmd','README.md',
  'test/connector.cjs','test/core.cjs'
];

function snapshot(root,inspect){
  root=fs.realpathSync(root);
  const sourceTree=fs.existsSync(path.join(root,'tools','share.cjs'));
  const hash=createHash('sha256');
  const entries=names.map(name=>{
    const source=sourceTree&&name==='README.md'?'SHARE.md':name;
    const file=path.join(root,source);
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.size>16*1024*1024||fs.realpathSync(file)!==file)throw Error('Invalid release input '+source);
    const bytes=fs.readFileSync(file);
    inspect?.(source,bytes);
    hash.update(name+'\0'+bytes.length+'\0').update(bytes);
    return [name,bytes];
  });
  const stamp=hash.digest('hex')+'\n';
  entries.push(['release.sha256',Buffer.from(stamp)]);
  return {entries,stamp};
}

// Build a deterministic, uncompressed ZIP from the same verified bytes, using
// fixed metadata. This avoids including disk paths, owners or local timestamps.
function archive(entries){
  const files=[],index=[];
  let offset=0;
  for(const [name,bytes] of entries){
    const entry=Buffer.from('RAVEN-OS/'+name);
    const header=Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50,0);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(33,12); // January 1, 1980
    header.writeUInt32LE(crc32(bytes),14);
    header.writeUInt32LE(bytes.length,18);
    header.writeUInt32LE(bytes.length,22);
    header.writeUInt16LE(entry.length,26);
    files.push(header,entry,bytes);
    const directory=Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50,0);
    directory.writeUInt16LE(20,4);
    header.copy(directory,6,4,30);
    directory.writeUInt32LE(offset,42);
    index.push(directory,entry);
    offset+=header.length+entry.length+bytes.length;
  }
  const directory=Buffer.concat(index);
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(entries.length,8);
  end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(directory.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...files,directory,end]);
}
function cleanCopy(root){
  const {entries,stamp}=snapshot(root);
  const expected=fs.readFileSync(path.join(root,'release.sha256'),'utf8').trim();
  if(stamp.trim()!==expected)throw Error('Release contents have changed.');
  return archive(entries);
}
module.exports={snapshot,archive,cleanCopy};
