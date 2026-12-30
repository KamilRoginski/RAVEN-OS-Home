'use strict';
// Exercise a real packaged window after Windows builds. Local developer
// builds can run the same check manually using npm run smoke.
if(process.platform==='win32'){
  const path=require('node:path'),{spawnSync}=require('node:child_process');
  const app=path.join(__dirname,'dist','win-unpacked',require('./package.json').productName+'.exe');
  const result=spawnSync(app,['--raven-smoke'],{timeout:80000,windowsHide:true,stdio:'inherit'});
  if(result.error||result.status!==0)throw Error('Packaged desktop launch failed: '+(result.error?.message||result.status));
  console.log('Verified the packaged dashboard, isolated profile and hardware bridge.');
}
