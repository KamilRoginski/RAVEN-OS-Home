# RAVEN OS Home 3.2 preview

## Release guide

- **3.2 Render and voice** — Faster local conversation, opt-in wake phrase and more natural property rendering. The photo draft stays an estimate.

## Ask RAVEN

Open **Ask RAVEN** with Ctrl+K or ⌘K. Try “Home briefing”, “Why was I buying power at noon?”, “What about yesterday?”, “72 °F in °C” or “Time in Tokyo”. Auto routes home requests to local tools. Home restricts the conversation to the dashboard. General lets you explore other questions with a connected language model, such as “Explain why the Moon has phases” followed by “Now explain it to a six-year-old”.

- **Voice**. Tap the microphone to dictate and review. For a spoken conversation, enable Hands-free. Say “stop listening”, press Stop, or close the dialog. Availability depends on browser support and permission. Browser speech services may process audio or spoken text online. Type with Read aloud off for text-only use.
- **On this device**. Choose AI settings to see available engines. If the browser offers a model, you can download it here. With the desktop app or local server, start [Ollama](https://ollama.com/download) on this computer and choose Refresh. Select an installed text model or confirm the optional Gemma 3 1B download. A local installation with RAVEN Mini can also answer short questions. Model weights and runtimes are excluded from shared packages.
- **Optional OpenAI**. Set OPENAI_API_KEY in the process environment before launching the desktop app or local server. OPENAI_MODEL can override the default. Choose OpenAI under AI settings and use General. This sends your text and up to seven previous exchanges with that engine to the provider and can incur API fees. Never paste secrets into chat or put them in the project. Changing engines clears model context. Cloud selection lasts for this dialog only.
- **Privacy**. The app keeps this conversation in memory. New chat and closing the dialog clear it. Dashboard records stay out of general chat unless you include them in your own words. Provider handling of submitted prompts is separate. Model replies are text only, have no access to live web sources and cannot operate hardware. Check important answers independently. Household connections remain read-only. Demo controls are simulated.

The hosted preview has no desktop AI bridge. It supports browser AI where available, along with the built-in local tools.

## Home studio

Open **Home studio** from the sidebar after setting up a home or choosing the demo. In the mobile layout, open the menu first. The **Home studio** link in a tool returns to the list. Use **Ask RAVEN** or Ctrl+K to ask about a reading. Try “Why was I buying power at noon?” and then “What about yesterday?” The assistant can jump to the cited sample in Time Machine. It uses local queries and household records. A short optional summary requires an available on-device language model.

The tools use the current home, its local photo draft or selected photo. A sample property is labelled when an image is unavailable. A generated draft is an approximation. Tabletop house places a movable preview over the camera image. It uses screen coordinates and short-range visual tracking, without room-scale calibration. A secure browser context with camera permission is required for live video. Close the tool to release the camera.

Studio drawings, pet journals, vehicle notes and scenarios live on this device under the current home. They are outside the portable backup. Use separate operating system accounts for separate households. No scene changes equipment. Do not rely on a tour, prediction, diagram or simulation to confirm physical conditions.

- **2.1** Home studio opens from the sidebar. Time Machine plays back meter history on the movable model, draft or photo. Weather and enabled sensor changes are session-only. Enable Meter archive for longer power history. Gaps are marked.

- **2.2** In Living Agents, follow a guide to a reading on your model. The illustrated guide explains available data. It does not represent a remote worker.

- **2.3** X-ray view lets you draw utility paths on your model or photo. All routes are schematic. Verify every location with the original plans and an appropriate professional.

- **2.4** Camera view overlays a manually selected device in a live camera view or on a chosen photo. Pin it to a visible point. Allow camera access only when needed. This is a visual aid, without object recognition.

- **2.5** Blackout simulator estimates runtime from capacity, charge and selected loads. It never switches equipment. A home battery may require separate backup hardware.

- **2.6** Weather & patrol uses the selected location or an explicitly marked preview. The patrol tours model views and reports compatible sensor states. Keep dedicated alarms and check locks yourself.

- **2.7** Renovation studio lets you preview solar, shade and paving with dimensions and planning estimates. Saved proposals stay in the local home profile.

- **2.8** Vehicle intelligence combines charger readings when available with your own trip and charging assumptions. It does not control vehicles or fetch manufacturer telemetry.

- **2.9** Predictive care reviews recorded values and flags changes for investigation. It cannot diagnose faults or replace qualified maintenance.

- **3.0** Ask RAVEN can follow up on a home question and open the relevant tool. Pet care tracks local routines. No automatic feeding, surveillance or equipment commands.

## What changed since 1.2

| Preview | How to try it |
| --- | --- |
| 1.3 | Install the Windows or Mac desktop app to use the dashboard without a web server. The tray menu offers startup at sign-in, minimizing to the tray and encrypted recovery on this computer. |
| 1.4 | In Energy, enable Meter archive to retain up to 31 days of supported readings per home. Replay includes dates and gaps. Closing the app stops collection. |
| 1.5 | In Devices, review new or unavailable items and confirm suggested rooms. You can remember the hub address. Re-enter your key after restarting. |
| 1.6 | In Settings, choose 3D quality and scans. Import an existing compatible PLY point cloud or Gaussian scan locally. The photo editor provides perspective correction. The photo draft estimates the structure and does not produce a scan. |
| 1.7 | Review forecasts against recorded production, battery range, estimated costs, vehicle charging scenarios, floor readings and fuel logs. Estimates require enough input data. |
| 1.8 | Open Home care for property records, local document attachments, reminders and routine simulation. Ask for a morning briefing or home health check. Optional language summaries require a supported model already on the device. |
| 1.9 | Opt into read-only contact, motion, presence and water sensor states when connecting a supported hub. Open Home monitor to see changes, a wall display and a travel checklist. |
| 2.0 | Review Setup and diagnostics in Settings. Inspect the anonymous checklist before you decide whether to share a report. |

## Data and access

Desktop, website and mobile installs use separate storage. Use Settings to create an encrypted backup in the original app and restore it in a new profile. Recovery copies include supported profile fields, saved photos and drafts. Live hub credentials, documents, meter archives, activity and installer-supplied assets stay behind. Desktop recovery retains up to ten copies protected by the current OS account, across the edition. Deleting a profile does not erase recovery files. Keep the passphrase for separately exported files safe.

Home monitor can miss events between readings and while a device sleeps. Use dedicated alarms for safety. No RAVEN routine changes live equipment. Each household on a shared device should have a separate OS account.

For a direct read-only session, open Settings and Live sharing on both devices. Choose Guest or Family, share the encrypted invitation privately and provide the code separately. The second device replies and the host approves. Keep both windows open. The session ends when either window closes or after 15 minutes. The peer can see network addresses and may copy the readings. This requires local discovery or a compatible private network. There is no public relay. If pairing fails, use the encrypted family view file. No camera, microphone, hub details or Apple Home readings are shared.

These are unsigned test builds. Hardware pairing depends on the provider. Keep your original install and backup during testing.

## Design your house

Choose **Design from photos** on the welcome screen or **Settings → Design your house**. Stand directly opposite the front door and fit the whole building in the frame, from the ground to the roof. Use daylight and avoid people, number plates and private interiors.

1. Choose one front photo or up to four JPEG, PNG or WebP images, up to 20 MB each. Convert HEIC to JPEG if necessary. Label each side from the perspective of someone facing the front door.
2. Select **Build 3D draft** for a set. A single photo opens the editor directly. Check the edges of each wall, move or swap photos, and adjust the crop and roof. Missing walls remain plain.
3. Enter known measurements in metres. Verify width, depth, wall height and roof rise. The automatic estimate uses visible edges and a starting width of 10 m. It cannot infer absolute scale, obscured walls or a complex footprint from these pictures. The design supports one main building and an optional attached garage.
4. Choose **Save local design**. Drag to orbit, pinch to zoom or select **Walk**. Choose **Edit design** to correct it or replace a side.

For video, expand **Use a video instead**. Record one wall at a time or walk around the house in front, right, back, left order, pausing for each side. The limit is four minutes and 400 MB. Check which frames were selected before saving. Camera options depend on the device and browser.

Photo and video processing runs on the device. RAVEN stores a resized copy of **each selected full image**, including the portions beyond the crop. Original GPS tags and video audio are discarded. Each home has separate storage. On a shared computer, use separate browser profiles for privacy. When making an encrypted backup, leave **Include saved photos and 3D design** unchecked if you want to exclude these images.

**Settings → Family and guest views** creates an encrypted, dated summary of selected readings. Verify the preview before sharing the file. The recipient can use **Open a family view** and a separately provided passphrase. Summaries contain no home pictures, hub credentials or device controls. They do not update after export and cannot be revoked once copied.


**Energy → Open planner** combines your own solar array settings with the selected weather location. Enter capacity in kWp, tilt and true compass bearing for each roof, review the loss assumption and choose the forecast button. This makes an Open-Meteo request for each configured roof and estimates tomorrow's output and a high-generation charging window. Actual shading, battery use, tariffs and charger availability can change the best time. You can also record heating oil and service dates.

**Ask RAVEN** understands local questions such as “Top consumers”, “Compare usage”, “Device health”, “Trip checklist” and “Cost last hour”. Readings keep their source labels. This assistant uses local rules and sends no equipment commands to connected homes.

In the hosted public web app, Settings offers update status and recovery. Once two complete versions have been downloaded, you can switch between those saved versions without clearing your profile.

**Backup and restore** in Settings makes an encrypted .raven file. Keep its passphrase separately. Restore previews the home name and opens a new profile, leaving other homes unchanged. Reconnect hardware and confirm device assignments afterward. App storage is local to this browser and browser profile. Clearing it can remove your homes. The public website can cache its interface for offline use. Browser backups work on HTTPS or localhost.

In **Settings → Make it yours**, switch between homes or add a new home. Switching disconnects your hub in this tab. The homes are separate local profiles. They do not authenticate people on a shared device. Choose **Arrange overview** to drag or move the cards with arrow buttons, hide cards or give them a full row.

## Connect a home

Choose **Connect hardware** on the welcome screen or in the sidebar. If you already have a compatible local hub, select it. On a local server you can look for a nearby hub on your network. Review the suggested address before connecting. Manual entry remains available. Use a read-only access key where your hub supports one. The hosted demo has no local bridge.

If you only know the manufacturer, select **Find my brand**. Follow the pairing instructions in the provider app, then sync your hub. The Matter photo checker on supported browsers recognizes the code format locally. It cannot commission a device. Native iOS can connect to Apple Home with permission. Other platform guides describe connections through compatible hubs. RAVEN never needs a manufacturer's account password.

On the overview, the lightning button shows the direction of your grid connection and the current power. Select it for a diagram of the measured paths. Gold traces show solar generation, blue shows imports, violet shows exports and cyan shows home use. The diagram adapts to missing readings. File readings stay still and overdue readings stop moving. Set reduced motion on your device to keep only the direction arrows. The dashboard never treats battery percentage as power.

Create a local home dashboard with your own property photos, devices and energy charts. RAVEN reads compatible measurements from Homey Pro or Home Assistant. Each household runs a separate copy. No RAVEN account or subscription is required.

On GitHub, use **Code → Download ZIP** for the current version. Extract the folder before opening the dashboard. For updates, stop the old server and start the new copy. Keep the same browser profile and local address to reuse settings and photos. The dashboard never installs updates automatically.

**Windows startup** — Right-click the ZIP in File Explorer, choose **Extract All**, then **Extract**. In the new folder, open the folder containing `server.cjs` and double-click `Start_RAVEN.cmd`. Keep that window open. If you see a temporary path ending in `server.cjs` and a missing module error, Windows likely opened just the launcher from the archive. Extract the entire ZIP and run the launcher from the extracted copy.

**Share the original ZIP.** Each recipient should extract a fresh copy and enter their own details on their own computer. Keep API keys, browser profiles, personal photos and exported readings private.

You can also run the local server, then choose **Settings → Download clean copy**. RAVEN compares the bundled files with the original release checksum and rebuilds the ZIP on this computer. Extra files are never included. If a required file has changed, use your original ZIP. This check helps prevent accidental sharing of edited source files. It does not authenticate the publisher.

## Try it without equipment

For a quick check, choose **Connect hardware → Try sample meters**. Six fields should be filled automatically. Choose **Save and view dashboard**. Solar should read **3.84 kW** and the battery should show **74%**. These are sample values. End the preview in Devices before connecting real equipment.

On iPhone or Android, open the live web app in Safari or Chrome and choose **Add to Home Screen** from Share or the browser menu. Open the dashboard online once before trying the offline view. The web preview supports sample meters and local photos. For real readings, use the local computer app or a native build on your home network. Each installation keeps its own settings.

1. Extract the ZIP. Open `home/index.html` in a current Chrome or Edge browser.
2. Enter a home name, choose **Set up my home**, then **Try sample meters**. Review the assignments and choose **Save and view dashboard**.
3. Explore **Overview**, **Energy** and **Devices**. Use **End preview** to clear the sample readings. You can also select **Explore the demo** at first launch to try simulated switches, scenes and security features.

For an actual connection, start with the local server below. File mode and the server have separate browser storage. Use server mode from the beginning if you want to keep the same household setup when you add a hub.

## Weather for a place you choose

**Check network IP** asks [GeoJS](https://www.geojs.io/) to show your public IP and estimate your city. Your provider or VPN may be in a different town. Choose **Use this city for weather** and **Save location** to adopt the estimate, or select a search result instead. RAVEN does not save the IP address.

During setup or in **Settings → Residence**, type a city or postal code and choose the matching town and region. On **Overview**, select the location under the home name to search again. **Use my location** requests a single reading from your device. Check the preview and save. Tap the temperature for conditions, humidity, wind, the estimate time and a manual refresh. RAVEN refreshes conditions about every 15 minutes while visible. Search still works when device permission is denied. A plain saved label does not request weather.

Search text goes to [Open-Meteo](https://open-meteo.com/) as you type. Weather requests use coordinates rounded to two decimal places. Search by town instead of entering a street address. Weather requires internet access and stays separate from sensor readings. Open the location selector and choose **Remove weather** to clear the saved selection. Places come from [GeoNames](https://www.geonames.org/). Weather data is provided by Open-Meteo under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [free API](https://open-meteo.com/en/terms) is for noncommercial use. Arrange a commercial service before monetizing the app.

## Power lines on your photo

Choose **Settings → Property views → Choose photo**. Set the solar, grid, home and battery markers and place **Junction** where the electrical feeds meet. Each image keeps its own positions. Choose **Done**. On Overview, tap the bolt in the lower right of the photo for the legend, positioning and visibility controls.

Gold runs from solar to the junction. Blue shows grid imports, violet points back toward the grid during exports and cyan shows home consumption. Pulse speed increases with measured power. A battery percentage alone cannot show whether the battery is charging. Missing or zero readings do not animate. Historical imports and reduced-motion mode use static arrows. **Sample flow** uses simulated power. The photo itself is a still image.

## Direct Apple Home in the native iOS build

With an installed, signed iOS build, end the sample preview or disconnect the current hub. Choose **Connect hardware → Apple Home → Choose an Apple home**. Approve access in iOS, select a home and tap **Connect Apple Home**. Supported devices show switch states, temperature and accessory batteries. This read-only connection does not require re-pairing or a hub credential. Apple Home readings and assignments stay in memory and are excluded from exports. Disconnect to clear them. For solar and whole-house watts, switch to a hub with energy meters.

The website, home-screen web app, Android and desktop builds use the compatible hub route below. This ZIP contains the browser and local server edition only.

## Connect hardware

Start the local server using steps 1–3 below for either hub. Choose **Connect hardware** on the welcome screen or dashboard. Pick your hub if it already lists your devices. You can connect one hub at a time. RAVEN reads measurements and supported on/off states. Device controls, scenes, camera feeds, third-party accounts and automations do not transfer.

| What you have | How to connect |
| --- | --- |
| Homey Pro | Select **Homey Pro**, then follow the key setup below. |
| Home Assistant | Select **Home Assistant** and follow the token setup below. |
| New Matter accessory | Add it to the [Homey](https://support.homey.app/hc/en-us/articles/12934291420060) or [Home Assistant](https://www.home-assistant.io/integrations/matter/) app first. Thread devices require a compatible border router. |
| Apple Home | Share compatible Matter accessories with the hub. Check the [HomeKit Device guide](https://www.home-assistant.io/integrations/homekit_controller/) for other accessories. |
| Google Home | Use [Matter sharing](https://support.google.com/googlehome/answer/13127223?hl=en) or a [supported Nest integration](https://www.home-assistant.io/integrations/nest/). |
| Amazon Alexa | On a compatible Matter device use **Other Assistants and Apps** in Alexa to generate a temporary code. For supported Echo models, check [Alexa Devices](https://www.home-assistant.io/integrations/alexa_devices/). |

Use temporary pairing codes in the hub app. Never paste them or third-party account passwords into RAVEN. After pairing, return to **Devices** and refresh. Only the readings your hub exposes in a supported format appear. A device with only proprietary cloud support may be unavailable.

## Start the server and connect Homey Pro

1. Install [Node.js](https://nodejs.org/) version 22.2 or later. No additional packages are required.
2. On Windows, double-click `Start_RAVEN.cmd`. On macOS, you can also run `sh Start_RAVEN.command` in the extracted folder. On macOS or Linux, open a terminal in the extracted RAVEN-OS folder and run `node server.cjs`. Leave that window open.
3. Visit [your local dashboard](http://127.0.0.1:8793/home/). Enter a home name and optionally select a town for weather. Set your computer's time zone for local charts and clocks. Select **Connect hardware**. For Home Assistant, skip to the next section.
4. Pair your hardware in Homey first. This connector targets the local API on Homey Pro (Early 2023 and 2026) and Homey Pro mini. Check the [Homey API key guide](https://support.homey.app/hc/en-us/articles/8178797067292-Create-and-use-API-Keys-on-Homey-Pro) for model and firmware requirements. A cloud-only account or a Bridge alone cannot provide the local endpoint used here.
5. On the same network, open the [Homey Web App](https://my.homey.app/) and go to **Settings → API Keys → New API Key**. Use a dedicated key with read access to Devices only. Decline any browser prompt to save it.
6. In RAVEN, open **Devices**. Enter the hub’s private IPv4 address and API key. Choose **Connect Homey Pro**. RAVEN only requests the device list over verified HTTPS. It never issues commands to equipment.
7. Check the detected readings against your hub. RAVEN adds compatible devices and automatically matches unambiguous English and German meter names. Choose **Assign meters** to resolve conflicts or reverse a sign. Leave a field blank to remove a match. Your changes stay in this browser.

## Connect Home Assistant

1. Make sure your sensors are visible in Home Assistant. Use a dedicated account with the least access you can grant. In the account profile, open **Security** and create a [long-lived access token](https://www.home-assistant.io/docs/authentication/#managing-account-access). Keep it secret. It can grant more permissions than RAVEN uses.
2. Select **Connect hardware → Home Assistant**. Enter the private IPv4 address and HTTPS port (8123 or 443). If the certificate identifies the server by name, also enter the matching hostname. The certificate must be trusted by Node.js. Do not expose a new port to the internet.
3. If both services run on the same computer, you can instead use 127.0.0.1 on port 8123 with HTTP. Unencrypted connections to other computers are disabled.
4. Enter the token and connect. RAVEN requests [entity states](https://developers.home-assistant.io/docs/api/rest/) from the server and automatically maps supported readings. Check the choices in **Assign meters**. To switch hubs, disconnect the current one first.

## Assign meters

| Dashboard field | Choose |
| --- | --- |
| Solar generation | Instantaneous output of the inverter, positive while generating |
| Site consumption | Whole-home demand including any garage consumption |
| Grid exchange | Signed net grid power, positive for import and negative for export |
| Battery charge | State of charge of the home battery in percent |
| Garage consumption | Power draw of the garage circuit or designated device |
| Hot water and outdoor temperature | Temperature sensors in °C or °F |
| Compressor frequency | Frequency in Hz, if available |

Use **Reverse sign** only for a device reporting power in the opposite direction. A cumulative energy total in kWh cannot fill a live power tile. RAVEN lists compatible power, energy, voltage, current, temperature, battery and on/off readings on **Devices**. Support depends on what each hub and sensor exposes. The dashboard does not guess whole-home use, add overlapping circuits, or change inverter or charging settings.

## Customize and check your data

Open **Energy** and choose a time range to see observed generation and consumption, peak demand and grid imports and exports. Add your own rates for a cost estimate over the observed intervals. No price is assumed. The estimate excludes fixed charges and gaps in the readings. The rates stay with your local profile.

- Open **Settings → Property views** to upload a JPG, PNG or WebP of up to 12 MB per view. Select a marker, tap its new position and choose **Done**. The supplied aerial and satellite views are sample illustrations. Neither view is a live camera or satellite feed.
- Open **Ask RAVEN** or press **Ctrl+K**. Try “Give me a briefing”, “Show devices” or “How much solar?” Typed questions use local rules. Optional speech features may use your browser’s online speech services.
- Live readings from either hub refresh about every 30 seconds while the dashboard is visible. **Devices** lists sensor update times when provided. Power readings with timestamps older than 15 minutes are hidden. Unknown timestamps are marked. Blank, incompatible or unavailable readings show a dash. Check the device's own app before relying on a value.
- The chart holds up to 24 hours of observations since connection. Import PRMGR Observatory v1 JSON in **Energy** for a temporary file view. Use **Close import** to return to your dashboard. Export files contain private measurements. Store them separately from the app.
- **Disconnect**, closing or refreshing the tab, a connection failure or a change to meter assignments clears chart history. Re-enter the key after a reload. The profile and device assignments remain in the browser. If the hub provides no stable identifier, adding or removing devices can require reassignment.

## Privacy and troubleshooting

The local server listens on this computer only. It has no internet-facing login. Do not expose port 8793 through a router, remote tunnel or public web host. Use separate operating system or browser profiles on shared computers. Anyone using the same browser profile can see its saved settings and photos.

This edition uses port 8793 so that browsers keep it separate from earlier installations. Profiles and photos from an older local server stay at its original address. Open the older app there if you need to review that profile. Set up this edition separately.

RAVEN keeps the hub key or access token in local server memory and an opaque session token in the active tab. Disconnect before leaving the computer. The server expires sessions after 30 minutes of inactivity. Press **Ctrl+C** in the terminal to stop the server and drop its sessions. Revoke the credential in your hub if needed.

For a fresh start, close other RAVEN tabs and choose **Settings → Remove local profile**. This clears that browser’s RAVEN home data. Separately downloaded files and keys or tokens issued by a hub remain under your control.

If the hub is unreachable, check its current IP, the local network, firmware, certificate and key permissions. Allow the next check to retry or choose **Refresh**. Do not disable HTTPS checks. This release was tested with simulated device responses. Physical hub validation is still pending.

## Source and attribution

The included code runs without a build step. Run `node --test test/core.cjs test/connector.cjs test/insights.cjs test/flow.cjs test/weather.cjs test/autolink.cjs` to check the data model, command parser, energy calculations and local connector. The reading model in `home/model.js` is from [PRMGR Observatory Starter](https://github.com/prmgr-org/prmgr-observatory-starter). Its MIT license is included in `home/LICENSE`. RAVEN OS is an independent project.
