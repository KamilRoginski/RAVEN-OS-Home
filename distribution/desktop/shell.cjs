'use strict';
const fs=require('node:fs'),path=require('node:path');
const {dispatch,origin}=require('./runtime.cjs');
const {localRequest,weatherRequest,guides}=require('./main.cjs');
const {app,protocol,BrowserWindow,session,dialog,shell,Tray,Menu,nativeImage,safeStorage}=require('electron');
const owner=require('./package.json').edition==='owner';
const title=owner?'RAVEN OS Personal':'RAVEN OS Home';
const root=path.join(__dirname,'public');
if(owner!==fs.existsSync(path.join(root,'home','personal.html')))throw Error('Incorrect desktop package.');
const page=owner?'/home/personal.html':'/home/index.html';
const entry=origin+page;
const id=owner?'app.ravenos.personal':'app.ravenos.home';
const smoke=process.argv.includes('--raven-smoke');
const profile=smoke?fs.mkdtempSync(path.join(app.getPath('temp'),'raven-test-')):path.join(app.getPath('appData'),id);
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.setAppUserModelId(id);
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{scheme:'raven',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
if(!app.requestSingleInstanceLock()){app.quit();return}
let win,tray,locationApproved=false;
const preferences=path.join(profile,'preferences.json');
let prefs={};
try{prefs=JSON.parse(fs.readFileSync(preferences,'utf8'))||{}}catch{}
function save(){fs.writeFileSync(preferences,JSON.stringify(prefs))}
const show=()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.show();win.focus()}};
app.on('second-instance',show);app.on('activate',show);
app.on('window-all-closed',()=>app.quit());
const homePage=()=>win.webContents.getURL().split('#')[0]===entry;
const message=message=>dialog.showMessageBox(win,{message,title});
const vault=path.join(profile,'Recovery');
async function snapshot(manual){
  try{
    if(!homePage()||!safeStorage.isEncryptionAvailable())throw Error();
    const json=await win.webContents.executeJavaScript("state.started&&state.household?RavenVault.backup(true).then(x=>JSON.stringify(x)):null");
    if(!json||json.length>40*1024*1024)throw Error();
    fs.mkdirSync(vault,{recursive:true});
    const dest=path.join(vault,Date.now()+'.bin');
    fs.writeFileSync(dest+'.tmp',safeStorage.encryptString(json),{flag:'wx'});
    fs.renameSync(dest+'.tmp',dest);
    for(const old of backups().slice(10))fs.unlinkSync(path.join(vault,old));
    if(manual)message('Saved an encrypted recovery copy for this computer. Use Settings for portable exports.');
  }catch{if(manual)message('Open a configured home first. Recovery requires OS encryption and available disk space.')}
}
function backups(){return fs.existsSync(vault)?fs.readdirSync(vault).filter(x=>/^\d{13}\.bin$/.test(x)).sort().reverse():[]}
async function restore(){
  show();
  if(!homePage())return message('Return to the dashboard first.');
  const items=backups();if(!items.length)return message('No desktop recovery copies yet.');
  try{
    const opts=items.map(f=>new Date(Number(f.slice(0,13))).toLocaleString());
    const {response}=await dialog.showMessageBox(win,{title,message:'Restore as a new profile',detail:'Reconnect hardware after restoring. Existing profiles are kept.',buttons:['Cancel',...opts],cancelId:0,defaultId:0});
    if(!response)return;
    const json=safeStorage.decryptString(fs.readFileSync(path.join(vault,items[response-1])));
    if(!homePage())return;
    await win.webContents.executeJavaScript('RavenVault.inspect(JSON.parse('+JSON.stringify(json)+')).then(RavenVault.install).then(id=>{setTimeout(()=>RavenSuite.switchHome(id),100);return true})');
  }catch{message('This recovery copy could not be opened. Try another date.')}
}
function menu(){
  const items=[{label:'Open '+title,click:show},{label:'Dashboard',click:()=>{show();win.loadURL(entry)}}];
  if(owner)items.push({label:'Live agent office',click:()=>{show();win.loadURL(origin+'/office/index.html')}},
    {label:'Choose project feed folder…',click:async()=>{
      const result=await dialog.showOpenDialog(win,{properties:['openDirectory'],title:'Select the RAVEN project feed folder'});
      if(result.canceled)return;
      const dir=result.filePaths[0];
      if(path.basename(dir)!=='feed')return message('Select the project folder named feed.');
      prefs.feed=dir;save();
    }});
  items.push({type:'separator'},{label:'Save encrypted recovery copy',click:()=>snapshot(true)},
    {label:'Restore a recovery copy…',click:restore},
    {label:'Daily recovery while open',type:'checkbox',checked:!!prefs.daily,click:i=>{prefs.daily=i.checked;save();if(i.checked)snapshot(true)}},
    {type:'separator'},{label:'Minimize to tray',type:'checkbox',checked:!!prefs.hide,click:i=>{prefs.hide=i.checked;save()}},
    {label:'Open at sign-in',type:'checkbox',enabled:app.isPackaged,checked:app.getLoginItemSettings().openAtLogin,
      click:i=>app.setLoginItemSettings({openAtLogin:i.checked})},
    {label:'Quit '+title,click:()=>app.quit()});
  return Menu.buildFromTemplate(items);
}
async function tick(){
  if(!win||win.isDestroyed()||!homePage())return;
  try{
    const watts=await win.webContents.executeJavaScript('!imported&&state.household&&hm.session&&!hm.sample&&!hm.error&&Date.now()-new Date(hm.at).getTime()<120000?hm.samples.at(-1)?.values.siteLoad:null');
    tray.setToolTip(Number.isFinite(watts)?title+' · '+Math.round(watts)+' W':title);
    if(prefs.daily&&Date.now()-Number(backups()[0]?.slice(0,13)||0)>86400000)await snapshot(false);
  }catch{}
}
app.whenReady().then(async()=>{
  const isolated=session.fromPartition('persist:dashboard');
  const route=require('./public/server.cjs');
  isolated.protocol.handle('raven',req=>dispatch(req,route,owner,prefs.feed));
  const trusted=(c,p)=>p==='geolocation'&&win&&!win.isDestroyed()&&c===win.webContents&&homePage();
  isolated.setPermissionCheckHandler((c,p)=>!!(locationApproved&&trusted(c,p)));
  isolated.setPermissionRequestHandler(async(c,p,answer,details)=>{
    if(p==='media'){
      const localCamera=()=>win&&!win.isDestroyed()&&c===win.webContents&&homePage()&&
        details.isMainFrame!==false&&details.requestingUrl?.split('#')[0]===entry&&
        details.mediaTypes?.length===1&&details.mediaTypes[0]==='video';
      if(!localCamera())return answer(false);
      try{
        const result=await dialog.showMessageBox(win,{message:'Show a camera view in RAVEN?',detail:'The live preview stays on this device. Closing Camera view stops the camera. No microphone will be used.',buttons:['Cancel','Allow video'],defaultId:0,cancelId:0});
        return answer(!!(result.response===1&&localCamera()));
      }catch{return answer(false)}
    }
    if(!trusted(c,p))return answer(false);
    if(!locationApproved)locationApproved=(await dialog.showMessageBox(win,{message:'Use your location for weather?',detail:'Rounded coordinates will be sent to Open-Meteo.',buttons:['Cancel','Allow'],cancelId:0})).response===1;
    answer(!!(trusted(c,p)&&locationApproved));
  });
  isolated.webRequest.onBeforeRequest(({url,method},cb)=>cb({cancel:!localRequest(url)&&!weatherRequest(url,method)}));
  const icon=nativeImage.createFromPath(path.join(root,'home/assets/icon-192.png'));
  win=new BrowserWindow({title,icon,width:1380,height:920,minWidth:640,minHeight:530,show:false,backgroundColor:'#090e15',autoHideMenuBar:true,
    webPreferences:{session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,devTools:!app.isPackaged}});
  const contents=win.webContents;
  const allowed=url=>[entry,...(owner?[origin+'/office/index.html',origin+'/home/index.html']:[])].includes(url.split('#')[0]);
  contents.on('will-navigate',(e,url)=>{if(!allowed(url))e.preventDefault()});
  contents.on('will-frame-navigate',e=>{if(!e.isMainFrame||!allowed(e.url))e.preventDefault()});
  for(const name of ['will-attach-webview','will-redirect'])contents.on(name,e=>e.preventDefault());
  contents.setWindowOpenHandler(({url})=>{
    if(guides.has(url))shell.openExternal(url).catch(()=>message('Unable to open the guide.'));
    if(url===origin+'/home/LICENSE')message(fs.readFileSync(path.join(root,'home/LICENSE'),'utf8'));
    return {action:'deny'};
  });
  if(smoke){
    let errors=0;
    contents.on('console-message',(e,detail)=>{if(detail?.level==='error'){errors++;console.error(String(detail.message).slice(0,150))}});
    setTimeout(()=>app.exit(8),45000).unref();
    await win.loadURL(entry);
    const check=await contents.executeJavaScript("(async()=>({title:document.title,content:document.body.innerText.trim().length,hosted:hmHosted,model:!!globalThis.RavenHome,secure:isSecureContext,privatePage:(await fetch('/home/personal.js')).status,bridge:(await fetch('/homey/read',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status}))()");
    console.log(JSON.stringify(check));
    if(!check.hosted||check.content<80||!check.secure||check.model!==owner||check.privatePage!==(owner?200:404)||check.bridge!==401)throw Error('Dashboard smoke test failed');
    if(owner){await win.loadURL(origin+'/office/index.html');if(!await contents.executeJavaScript("document.body.innerText.length>60"))throw Error('Office failed')}
    app.exit(0);return;
  }
  tray=new Tray(icon.resize({width:20,height:20}));
  tray.setToolTip(title);tray.on('click',show);
  const actions=menu();tray.setContextMenu(actions);
  Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'RAVEN',submenu:actions},{role:'editMenu'},{role:'viewMenu'}]));
  win.on('minimize',()=>{if(prefs.hide)win.hide()});
  await win.loadURL(entry);show();tick();setInterval(tick,30000).unref();
}).catch(e=>{if(!smoke)dialog.showErrorBox(title,'Unable to start RAVEN. Check your installation.');else console.error(e.message);app.exit(1)});
