'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {prepare,change}=require('./prepare.cjs');
const sharp=require('sharp');
const {version,ravenBuild}=require('./package.json');
if (!/^\d+\.\d+\.\d+$/.test(version)||!Number.isSafeInteger(ravenBuild)||ravenBuild<1)
  throw Error('Expected a three-part release version and a positive mobile build number.');
const target=process.argv[2];
process.chdir(__dirname);
const cap=(...args)=>execFileSync(process.execPath,['node_modules/@capacitor/cli/bin/capacitor',...args],{stdio:'inherit'});
const replace=(f,a,b)=>fs.writeFileSync(f,change(fs.readFileSync(f,'utf8'),a,b));
async function android(){
  const dir='android/app/src/main';
  const code=dir+'/java/app/ravenos/home/';
  for(const name of ['MainActivity.java','RavenHubPlugin.java'])fs.copyFileSync('native/'+name,code+name);
  replace('android/app/build.gradle','dependencies {',`dependencies {
    implementation 'com.squareup.okhttp3:okhttp:4.12.0'`);
  const gradle='android/app/build.gradle';
  const codeLine='versionCode '+ravenBuild,nameLine='versionName "'+version+'"';
  const source=fs.readFileSync(gradle,'utf8').replace(/versionCode\s+\d+/,codeLine).replace(/versionName\s+["'][^"']+["']/,nameLine);
  if(!source.includes(codeLine)||!source.includes(nameLine))throw Error('Check Android version configuration.');
  fs.writeFileSync(gradle,source);
  replace(dir+'/AndroidManifest.xml','android:allowBackup="true"','android:allowBackup="false" android:usesCleartextTraffic="false"');
  // Let the WebView resolve system camera handlers without direct access
  // to the camera, microphone, shared storage or installed app inventory.
  replace(dir+'/AndroidManifest.xml','</manifest>',`    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <queries>
        <intent><action android:name="android.media.action.IMAGE_CAPTURE" /></intent>
        <intent><action android:name="android.media.action.VIDEO_CAPTURE" /></intent>
    </queries>
</manifest>`);
  const res=dir+'/res/';
  for(const [density,size] of Object.entries({mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192})){
    const dst=res+'mipmap-'+density+'/';
    fs.mkdirSync(dst,{recursive:true});
    for (const suffix of ['','_round','_foreground'])
      await sharp('../icon.png').resize(suffix==='_foreground'?size*2.25:size).toFile(dst+'ic_launcher'+suffix+'.png');
  }
  // Use the same opaque artwork for adaptive and legacy launchers.
  for(const name of ['ic_launcher.xml','ic_launcher_round.xml']){
    const f=res+'mipmap-anydpi-v26/'+name;
    if(fs.existsSync(f))fs.writeFileSync(f,'<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@android:color/black"/><foreground android:drawable="@mipmap/ic_launcher_foreground"/></adaptive-icon>');
  }
  for(const item of fs.readdirSync(res,{withFileTypes:true,recursive:true})){
    if(item.isFile()&&item.name==='splash.png')await sharp('../icon.png').resize(360).extend({top:500,bottom:500,left:500,right:500,background:'#090e15'}).toFile(path.join(item.parentPath,item.name));
  }
}
async function ios(){
  const dir='ios/App/App/';
  fs.appendFileSync(dir+'AppDelegate.swift','\n'+fs.readFileSync('native/RavenBridgeViewController.swift','utf8'));
  const storyboard=dir+'Base.lproj/Main.storyboard';
  const old=fs.readFileSync(storyboard,'utf8');
  const view=old.replace(/customClass="CAPBridgeViewController"(?: customModule="[^"]*")?(?: customModuleProvider="[^"]*")?/,'customClass="RavenBridgeViewController" customModule="App" customModuleProvider="target"');
  if(old===view)throw Error('Check native bridge registration in Main.storyboard.');
  fs.writeFileSync(storyboard,view);
  replace(dir+'Info.plist','<key>CFBundleDisplayName</key>',`<key>NSLocalNetworkUsageDescription</key>
    <string>Read the meters and devices from the local hub you select.</string>
    <key>NSHomeKitUsageDescription</key>
    <string>Show temperatures, battery levels and on/off states from the Apple Home you choose on this device.</string>
    <key>NSCameraUsageDescription</key>
    <string>Use the camera when you choose to take an exterior photo or record a video for your 3D house draft.</string>
    <key>NSMicrophoneUsageDescription</key>
    <string>The camera may include audio when recording your house. RAVEN uses only the video frames for your 3D draft.</string>
    <key>NSLocationWhenInUseUsageDescription</key>
    <string>Use your approximate location to show current local weather when you choose Use my location.</string>
    <key>NSLocationDefaultAccuracyReduced</key>
    <true/>
    <key>CFBundleDisplayName</key>`);
  fs.writeFileSync(dir+'App.entitlements',`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>com.apple.developer.homekit</key>
    <true/>
</dict>
</plist>
`,{flag:'wx'});
  const project='ios/App/App.xcodeproj/project.pbxproj';
  const marketing='MARKETING_VERSION = '+version+';',build='CURRENT_PROJECT_VERSION = '+ravenBuild+';';
  const source=fs.readFileSync(project,'utf8')
    .replace(/MARKETING_VERSION = [^;]*;/g,marketing)
    .replace(/CURRENT_PROJECT_VERSION = [^;]*;/g,build)
    .replace(/^([ \t]*)INFOPLIST_FILE = [^;]*App\/Info\.plist"?;/gm,'$&\n$1CODE_SIGN_ENTITLEMENTS = App/App.entitlements;');
  if((source.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g)||[]).length<2)
    throw Error('Check HomeKit entitlements for Debug and Release in the Xcode app target.');
  if(!source.includes(marketing)||!source.includes(build))throw Error('Check iOS version configuration.');
  fs.writeFileSync(project,source);
  const assets=dir+'Assets.xcassets/';
  for(const folder of ['AppIcon.appiconset','Splash.imageset']){
    const place=assets+folder+'/';
    for(const entry of JSON.parse(fs.readFileSync(place+'Contents.json','utf8')).images){
      if(!entry.filename)continue;
      if(folder.startsWith('AppIcon'))fs.copyFileSync('../icon.png',place+entry.filename);
      else await sharp('../icon.png').resize(560).extend({top:1086,bottom:1086,left:1086,right:1086,background:'#090e15'}).toFile(place+entry.filename);
    }
  }
}
(async()=>{
  if(!['android','ios'].includes(target)||fs.existsSync(target))throw Error('Start from a fresh Android or iOS build directory.');
  prepare(path.resolve('../..'));
  cap('add',target);
  if(target==='android')await android();else await ios();
  cap('sync',target);
})().catch(err=>{console.error(err.message);process.exitCode=1});
