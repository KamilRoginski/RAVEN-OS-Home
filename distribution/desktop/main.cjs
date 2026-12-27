'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {randomUUID} = require('node:crypto');
const origin = 'http://127.0.0.1:8793';
const entry = origin + '/home/';
const title = 'RAVEN OS Home';

// Keep documentation in the default browser. Do not hand arbitrary renderer
// URLs, local paths or custom protocols to the operating system.
const guides = new Set([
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

function desktopServer(key, handle) {
  // Only this window's session receives the one-process request header.
  return http.createServer((req, res) => {
    if (req.headers['x-raven-desktop'] !== key) return res.writeHead(403).end();
    delete req.headers['x-raven-desktop'];
    handle(req, res);
  });
}

function start() {
  const {app, BrowserWindow, session, dialog, shell} = require('electron');
  app.enableSandbox();
  const profile = path.join(app.getPath('appData'), 'app.ravenos.home');
  fs.mkdirSync(profile, {recursive:true});
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  if (!app.requestSingleInstanceLock()) return app.quit();

  let win, server;
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    server?.close();
    server?.closeAllConnections();
  });
  app.whenReady().then(async () => {
    const key = randomUUID();
    const isolated = session.fromPartition('persist:raven-home');
    await isolated.setProxy({mode:'direct'});
    const trusted = (contents, permission) => permission === 'geolocation' &&
      win && !win.isDestroyed() && win.webContents === contents && contents.getURL().startsWith(entry);
    let locationApproved = false;
    isolated.setPermissionCheckHandler((contents, permission) => !!(locationApproved && trusted(contents, permission)));
    isolated.setPermissionRequestHandler((contents, permission, callback) => {
      if (!trusted(contents, permission)) return callback(false);
      if (locationApproved) return callback(true);
      dialog.showMessageBox(win, {
        type:'question', title:'Weather location', buttons:['Allow', 'Cancel'], defaultId:1, cancelId:1,
        message:'Use this computer’s location for weather?',
        detail:'RAVEN sends rounded coordinates to Open-Meteo. You can also search by town.'
      }).then(({response}) => {
        locationApproved = response === 0 && !!trusted(contents, permission);
        callback(locationApproved);
      }, () => callback(false));
    });
    isolated.webRequest.onBeforeRequest(({url,method}, callback) => callback({cancel:!localRequest(url) && !weatherRequest(url,method)}));
    isolated.webRequest.onBeforeSendHeaders(({url, requestHeaders}, callback) => {
      if (url.startsWith(origin + '/')) requestHeaders['X-Raven-Desktop'] = key;
      callback({requestHeaders});
    });

    // Never connect to a pre-existing process on the local port.
    server = desktopServer(key, require('./public/server.cjs'));
    await new Promise((resolve,reject) => {
      server.once('error', reject);
      server.listen(8793, '127.0.0.1', resolve);
    });
    win = new BrowserWindow({
      title, width:1380, height:920, minWidth:640, minHeight:530, show:false,
      backgroundColor:'#090e15', autoHideMenuBar:true,
      webPreferences:{
        session:isolated, sandbox:true, contextIsolation:true, nodeIntegration:false,
        webSecurity:true, webviewTag:false, devTools:!app.isPackaged
      }
    });
    const contents = win.webContents;
    for (const event of ['will-attach-webview','will-frame-navigate','will-navigate','will-redirect']) {
      contents.on(event, e => e.preventDefault());
    }
    contents.setWindowOpenHandler(({url}) => {
      if (guides.has(url)) shell.openExternal(url).catch(() => dialog.showErrorBox(title,'Unable to open the guide.'));
      if (url === entry + 'LICENSE') dialog.showMessageBox(win, {
        title:'MIT license', message:'Observatory data model',
        detail:fs.readFileSync(path.join(__dirname, 'public/home/LICENSE'), 'utf8')
      });
      return {action:'deny'};
    });
    await win.loadURL(entry);
    win.show();
  }).catch(err => {
    dialog.showErrorBox(title, err.code === 'EADDRINUSE'
      ? 'Port 8793 is in use. Close the other local Home server and reopen RAVEN OS Home.'
      : 'Unable to start the local dashboard. Check your installation and try again.');
    app.quit();
  });
}

if (process.versions.electron) start();
module.exports = {desktopServer, localRequest, weatherRequest, guides};
