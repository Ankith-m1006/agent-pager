# Even Hub SDK + simulator research (24 Nov 2026)

Network note: from this laptop, hub.evenrealities.com, dorahacks.io and github.com refused
direct fetches (ECONNREFUSED), so the facts below come from (a) the npm packages themselves
(READMEs and `.d.ts` type files, read locally after install) and (b) search-result snippets of the
official docs. Anything marked UNVERIFIED should be checked in a browser.

## Packages (exact, from npm on 24 Nov)

| Package | Version | Role |
|---|---|---|
| `@evenrealities/even_hub_sdk` | 0.0.16 | The SDK the WebView page imports. Needs Even App >= 2.2.10, Node ^20 or >=22. |
| `@evenrealities/evenhub-simulator` | 0.9.5 (2026-09-01) | Desktop simulator (Rust/Tauri + LVGL). Native binary per OS via optional deps; Windows = `@evenrealities/sim-win32-x64`. |
| `@evenrealities/evenhub-cli` | 0.2.0 | `evenhub init / pack / qr / login / create / upload`. Not installed yet (only needed to sideload on real glasses or package `.ehpk`). |

We install the simulator as a devDependency (not global): `npx evenhub-simulator <url>`.
Node here: v24.13.1 (fine).

Sources: https://www.npmjs.com/package/@evenrealities/even_hub_sdk ,
https://www.npmjs.com/package/@evenrealities/evenhub-simulator ,
https://www.npmjs.com/package/@evenrealities/evenhub-cli ,
docs overview https://hub.evenrealities.com/docs/get-started/overview ,
quickstart https://hub.evenrealities.com/docs/get-started/quickstart/ ,
simulator https://hub.evenrealities.com/docs/reference/simulator

## How the app talks to the G2

- The app is a normal web page (HTML/TS). The Even App on the phone loads it in a WebView and
  injects `window.flutter_inappwebview.callHandler`. The SDK wraps that: `const bridge = await waitForEvenAppBridge()`.
- In a plain browser the bridge is missing ("Flutter handler not available"). The simulator injects its own.
- The page itself is what the phone shows; the glasses show only the "containers" you send.

### Display API (glasses UI)
- Canvas 576 x 288, origin top-left, 4-bit greyscale rendered green.
- First call `createStartUpPageContainer({containerTotalNum, textObject, listObject, imageObject, menuObject})`
  (once), then `rebuildPageContainer(...)` for whole-screen changes and
  `textContainerUpgrade({containerID, containerName, content, textColor?})` for in-place text updates
  (we use it for the countdown).
- In TypeScript the SDK wants class instances: `new CreateStartUpPageContainer({...})`,
  `new RebuildPageContainer({...})`, `new TextContainerUpgrade({...})`, `new TextContainerProperty({...})`.
- `createStartUpPageContainer` returns `StartUpPageCreateResult` (0 = success).
- Limits: 1 to 12 containers; max 8 text containers; exactly ONE container may have `isEventCapture: 1`;
  `zOrderIndex` must be set on all containers or none, unique values.
- Text: `content` string, `textColor` 0..4 brightness (default 4). Simulator caps a text container at
  999 bytes; docs snippets say about 1000 chars on create/rebuild, 2000 on upgrade, and that 400-500
  chars fill a full screen (UNVERIFIED exact numbers). Overflow scrolls only if that container captures events.
- List containers: up to 20 items, 63 bytes per item (simulator 0.7.3). Image containers: width 20..288,
  height 20..144, then `updateImageRawData` (Gray8/Gray4, SDK LZ4-compresses).
- Context menu (`menuObject.menuItems`, max 10, itemID non-zero, name <= 32 UTF-8 bytes) arrives as
  `event.menuItemClickEvent.itemID`.
- `shutDownPageContainer(0)` exits.
- Font: ASCII looks clean in the simulator; unknown glyphs render as placeholders (firmware behaviour), so keep cards ASCII.

### Input (glasses touchpads + R1 ring)
- One listener: `bridge.onEvenHubEvent(e => ...)`. `e.textEvent` / `e.listEvent` / `e.sysEvent` / `e.audioEvent` / `e.menuItemClickEvent`.
- `OsEventTypeList`: CLICK_EVENT=0, SCROLL_TOP_EVENT=1, SCROLL_BOTTOM_EVENT=2, DOUBLE_CLICK_EVENT=3,
  FOREGROUND_ENTER=4, FOREGROUND_EXIT=5, ABNORMAL_EXIT=6, SYSTEM_EXIT=7, IMU_DATA_REPORT=8,
  LONG_PRESS_EVENT=9, LONG_PRESS_RELEASE_EVENT=10.
- `sysEvent.eventSource`: 1 = right temple, 2 = R1 ring, 3 = left temple (simulator always sends 1).
- CLICK is value 0, which protobuf can omit, so treat "event object with no eventType" as a click (we do).
- Observed in the simulator today: a tap arrives as `sysEvent` CLICK_EVENT; a double tap arrives as a
  single DOUBLE_CLICK_EVENT (no click before it). We still wait 350 ms after a tap before approving,
  in case real hardware sends click-then-double.
- Docs snippet: G2 temples and R1 share the gesture set: press, double press, swipe up/down, long press + release.
  Source: https://hub.evenrealities.com/docs/guides/input-events

### Mic (for the spoken fix)
- `await bridge.audioControl(true, AudioInputSource.Glasses)` (or `.Phone`); must create the start-up page first.
- Frames arrive as `e.audioEvent.audioPcm` (Uint8Array): 16 kHz, signed 16-bit little-endian, mono,
  100 ms per event (3200 bytes). Also `speakerRole` (Self/Other/Unknown) from the app's algorithm.
- The simulator feeds the laptop's default mic (`--list-audio-input-devices`, `--aid <id>` to pick one).
- The SDK has NO speech-to-text. Bring your own (see STT below).
- No speaker, no camera on the glasses (phone camera APIs exist but we do not need them).

### Other SDK bits
- `getUserInfo`, `getDeviceInfo`, `onDeviceStatusChanged` (battery), `setLocalStorage/getLocalStorage`,
  `onLaunchSource` ('appMenu' | 'glassesMenu'), IMU (`imuControl`), phone location, album/camera.
- Simulator does not emit status events; user/device are hard-coded.

## Simulator on Windows (works, verified)
- `npx evenhub-simulator "http://127.0.0.1:5173/?bridge=http://127.0.0.1:8787" --automation-port 9898`
- Automation HTTP API (v0.7.0+), used for our proof screenshots and scripted taps:
  - `GET /api/ping` -> `pong`
  - `GET /api/screenshot/glasses` -> 576x288 PNG of the glasses
  - `GET /api/screenshot/webview` -> PNG of the phone-side page
  - `GET /api/console?since_id=N` / `DELETE /api/console`
  - `POST /api/input {"action":"click"|"double_click"|"up"|"down"|"long_press"|"long_press_release"|"context_menu"}`
- Config file default: `%APPDATA%` (print with `--print-config-path`). `--glow` adds the visual glow (not in screenshots).
- RAM: the simulator process sat around 28 MB plus a WebView2 process; Vite dev server is the bigger cost.

## Real glasses / packaging (for later, if Ankith gets hardware or wants an `.ehpk`)
- `npm i -D @evenrealities/evenhub-cli`, then `npx evenhub qr --url http://<laptop-LAN-IP>:5173` and scan
  it in the Even App's developer mode to sideload the dev server.
- `evenhub init` writes `app.json`; `evenhub pack app.json ./dist -o out.ehpk` builds the package.
- `evenhub login` (interactive, needs an Even Hub developer account) is only needed for create/upload/beta testers.
- Icon rule: 24x24 PNG, only transparent or #F4F4F4 pixels, in 2x2 blocks.

## Hackathon (DoraHacks "Heads Up") - from our notes, page itself UNVERIFIED today
- Page: https://dorahacks.io/hackathon/even-realities/detail (could not load from this laptop).
- Submit by 30 Nov 01:29 IST (29 Nov 23:59 Dubai) as a BUIDL on DoraHacks: repo link + demo video.
- Judged first on "read and write": one thing that matters, acted on in seconds.
- Track 4 (AI Assistants & Work: Claude, ChatGPT, OpenRouter, Notion, Google Workspace) + Best Telegram integration ($1,000).
  One cash prize per project.
- Simulator is allowed (no glasses needed).
- TO CHECK in a browser: whether the repo must be public at submission (we keep it private until the
  last day), demo video length limit, whether BUIDL needs a team/profile, any required tags.

## Speech-to-text options for the spoken fix (no new spending)
1. Gemini API (free tier) with audio input: send the 16 kHz PCM wrapped as WAV, ask for a transcript.
   A `GEMINI_API_KEY` name exists in two older project `.env` files on this laptop (values not read).
2. OpenAI `gpt-4o-mini-transcribe` / `whisper-1`: an `OPENAI_API_KEY` name exists in two older `.env`
   files (values not read). Costs cents per minute; only if a key with credit is already there.
3. Offline fallback for the demo: preset fixes in a glasses list ("use the dev database",
   "run the tests first", "stop and ask me") picked with swipe + tap. Zero cost and works with no network;
   it also keeps the "act in seconds" promise if STT is slow.
Plan: STT runs in the bridge (key never reaches the WebView). The app streams PCM frames to
`POST /api/audio/:id` while the user holds, then the bridge transcribes on release.
