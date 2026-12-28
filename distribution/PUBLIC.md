# RAVEN OS Home test builds

These builds start with an empty household. Choose **Design from photos** to create your own editable 3D draft. Check the wall labels, crop and dimensions before saving. Photos are processed locally. Choose **Explore the demo** to try sample meters, or **Connect hardware** to set up a supported hub. The app reads your chosen devices. It does not operate switches or locks on your behalf.

## Find a build

Open **Actions → RAVEN Home test builds**, pick a successful run for the commit you want, and select the artifact for your platform. GitHub requires sign-in for these downloads. Extract the entire ZIP into a new directory before opening anything. Each run keeps its artifacts for seven days.

| Target | Contents | Test environment |
| --- | --- | --- |
| Windows | x64 installer | Windows x64 |
| macOS | Universal disk image | Apple silicon and Intel Macs |
| Android | Debug APK | Android test device or emulator |
| iOS Simulator | ZIP containing App.app | Simulator on a Mac with Xcode |

These previews have no store release signatures or macOS notarization. If your system blocks a build, use the browser version. The simulator app cannot be installed on an iPhone. Use a Mac, an Apple development team and a provisioning profile with HomeKit enabled for phone testing.

## Build from source

Use the full source checkout for each build. Platform tools are separate from the portable dashboard ZIP. Start each platform in a fresh checkout. Use Node.js 24 and run the following checks from the checkout root.

```sh
node distribution/desktop/prepare.cjs .
node --test distribution/desktop/test.cjs distribution/mobile/test.cjs
```

For Windows or macOS, continue on the target operating system.

```sh
npm install --prefix distribution/desktop
npm --prefix distribution/desktop run dist
```

The output is in `distribution/desktop/dist`. A separate Windows launcher can start the portable web dashboard with a locally installed copy of Node.js. Extract a complete portable dashboard ZIP, then use Windows PowerShell from the source checkout to run `& .\distribution\windows\build.ps1 -OutputDirectory <extracted-app-directory>`. The resulting launcher belongs beside `server.cjs`.

For Android, install JDK 21 and Android SDK 36. Run `npm install` and `npm run android` in `distribution/mobile`. Open the generated Android project in Android Studio and run it on a test device. Each CI build uses a temporary debug key. Keep a consistent key for local upgrades to preserve test data.

For iOS, use a Mac with Xcode 26 or newer. Run `npm install` and `npm run ios` in `distribution/mobile`. Open `ios/App/App.xcodeproj`, select the App scheme, choose a simulator and run. To test on a phone, set a unique app identifier and configure development signing. When testing HomeKit, check authorization denied, multiple homes, reading a supported accessory, disconnect and permission revocation.

The workflow checks the release checksum and runs web, mobile adapter and desktop tests before packaging. Test on real hardware before depending on meter readings. Check grid direction during import and export, confirm weather permissions and compare readings with your hub. Keep exported measurements on trusted devices.
