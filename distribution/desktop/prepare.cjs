'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {snapshot} = require('../../release.cjs');
const checker = path.resolve(__dirname, '../../tools/share.cjs');
const inspect = fs.existsSync(checker) ? require(checker).inspect : undefined;

const permitted = new Set([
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
  'home/assets/raven.svg', 'home/assets/residence.png', 'home/assets/satellite.png',
  'home/assets/icon-192.png', 'home/assets/icon-512.png', 'home/manifest.webmanifest', 'home/sw.js',
  'home/app.js', 'home/commands.js', 'home/data.js', 'home/icons.js', 'home/index.html',
  'home/LICENSE', 'home/model.js', 'home/style.css', 'home/homey-ui.js', 'home/homey.css',
  'home/autolink.js', 'home/insights.js', 'home/insights.css', 'homey.cjs', 'server.cjs', 'release.cjs',
  'Start_RAVEN.cmd', 'Start_RAVEN.command', 'README.md', 'release.sha256',
  'test/connector.cjs', 'test/core.cjs', 'test/insights.cjs', 'test/autolink.cjs'
]);

function publicFiles(input) {
  const dir = fs.realpathSync(input);
  for (const name of ['office','feed','home/personal.js','home/personal.html','tools/share.cjs']) {
    if (fs.existsSync(path.join(dir,name))) throw Error('Expected the clean Home release, not a private project.');
  }
  const {entries, stamp} = snapshot(dir, inspect);
  if (fs.readFileSync(path.join(dir,'release.sha256'),'utf8') !== stamp)
    throw Error('The Home release checksum does not match.');
  if (entries.some(([name]) => !permitted.has(name))) throw Error('Review the new Home release paths.');
  return entries;
}

function checkDirectory(dir, names) {
  if (fs.lstatSync(dir).isSymbolicLink()) throw Error('Unexpected link in the desktop staging area.');
  for (const item of fs.readdirSync(dir, {recursive:true, withFileTypes:true})) {
    const name = path.relative(dir, path.join(item.parentPath,item.name)).split(path.sep).join('/');
    if (item.isDirectory()) continue;
    if (!item.isFile() || !names.has(name)) throw Error('Unexpected desktop build input: '+name);
  }
}

function prepare(input) {
  const files = publicFiles(input);
  const image = fs.readFileSync(path.resolve(__dirname,'../icon.png'));
  if (image.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
      image.readUInt32BE(16) !== 1024 || image.readUInt32BE(20) !== 1024)
    throw Error('Use a 1024 x 1024 PNG at distribution/icon.png.');
  // The builder converts build/icon.png to ICO or ICNS on the target OS.
  for (const [folder, entries] of [['public',files],['build',[['icon.png',image]]]]) {
    const dir = path.join(__dirname,folder);
    fs.mkdirSync(dir,{recursive:true});
    checkDirectory(dir,new Map(entries));
    for (const [name,bytes] of entries) {
      const file = path.join(dir,name);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,bytes);
    }
  }
  console.log('Prepared '+files.length+' verified public files for RAVEN OS Home.');
}

if (require.main === module) {
  if (process.argv.length !== 3) throw Error('Usage: node distribution/desktop/prepare.cjs <clean-home-directory>');
  prepare(process.argv[2]);
}
module.exports = {publicFiles,checkDirectory};
