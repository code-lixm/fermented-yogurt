# Refactor plan: Hub & Spoke (core, entries, endpoints)

Draft, branch `refactor/hub-and-spoke` (cut from `fermented-yogurt`, which carries the brand rename and the
storage layer P1 in the working tree).

The app today is an Electron program that does everything: it records, transcribes, writes notes, answers
questions, serves the MCP socket, talks to the phone, and shows a UI in a Chromium window. The plan splits
that into three kinds of thing:

| Kind | What it is | Examples |
|---|---|---|
| **Core** (the hub) | A headless service: recording orchestration, ASR, notes, Ask, the meeting database, sync, provider routing, live state | `fermented-yogurt-core` (Node) |
| **Entry** (the spokes) | A thin client: UI plus the protocol. No model runtime, no Chromium, no Node | Mac menu bar app, iPhone app, Watch app, Tauri shell for Windows/Linux/Android |
| **Endpoint** (where the files land) | Storage the core writes to. Rebuildable | a local folder on the Mac, a Docker container with a volume, an S3 bucket, a WebDAV server |

The topology:

```
   Mac menu bar app ─┐
   iPhone app  ──────┼──► Core (hub)  ──► Endpoint (local folder | Docker | S3 | WebDAV)
   Watch app   ──────┤     HTTP + WS        the meeting database lives here
   Win/Linux/Android ─┘
```

The hub already exists in a shape: `app/src/main/mcp/socket.ts` serves JSON lines over a Unix socket (a named
pipe on Windows) that only the local user may open. The hub surface is the same idea with HTTP and WebSocket
so another machine can reach it.

## 1. What must stay true

These are the rules the phases below may not break. If a change breaks one, the change is wrong.

1. **The device database is the truth.** An endpoint holds a mirror that can be rebuilt by publishing again.
   It never becomes the only copy. (The same rule `app/src/main/autoExport.ts` already follows: files are the
   user's copy and are never deleted.)
2. **No entry point ships a model runtime, Chromium or Node.** An entry is UI plus protocol.
3. **An entry can record while the hub is away.** The phone already queues audio and resumes after a cut
   (`ios/FermentedYogurtKit` WavUpload tests: chunks, resume, retry). Every new entry keeps that.
4. **Nothing goes online unless the user turned it on.** The default for every provider capability is local.
5. **One protocol, many clients.** The records the phone sync already uses (`app/src/main/companion/records.ts`,
   `recordOf`) stay the same shape on the wire, so the desktop, the phone and the hub merge the same way.

## 2. Target layout

```
packages/core/              new pnpm package @fermented-yogurt/core, pure Node, never imports electron
  api/                      the hub API: HTTP routes + WebSocket
  live/                     the LiveState bus and its subscribers
  storage/                  the StorageSink family (moved from app/src/main/storage)
  provider/                 local and online model providers
  library/ notes/ asr/      the parts of app/src/main that need no electron
  recording/                the recording orchestration, with the platform helpers behind it
platform/                   the electron adapter: window, tray, menu, notifications, updater, widget
  electron/                 what app/src/main keeps of its electron-specific parts
entries/
  mac/                      a SwiftUI shell for the macOS core (phase 5)
  tauri/                    a Tauri v2 shell for Windows, Linux and Android (phase 6)
ios/                        unchanged in shape: FermentedYogurtKit is the shared core, FermentedYogurt the app
```

`app/src/main` today is 23,195 lines across 164 files, and **137 of those files never import electron**. That
is the measure of how much of it is already core.

## 3. The four contracts

### 3.1 The core API (HTTP + WebSocket)

Bound to 127.0.0.1 by default, and to the LAN only after the user pairs a device. Access uses a one-time token
handed out at startup (the permission model of the MCP socket), not a login.

| Method | Path | What it does |
|---|---|---|
| GET | `/api/v1/state` | the current LiveState |
| WS | `/api/v1/live` | LiveState changes, pushed as they happen |
| GET | `/api/v1/meetings` | the meeting list (paged, cursor) |
| GET | `/api/v1/meetings/:id` | one meeting with its notes and transcript |
| GET | `/api/v1/search?q=` | search over the local library |
| POST | `/api/v1/record` | start recording; `DELETE /api/v1/record` stops it |
| POST | `/api/v1/ask` | ask a question over the meetings (streams the answer) |
| POST | `/api/v1/meetings/:id/notes` | write the notes |
| GET | `/api/v1/endpoints` | the configured endpoints |
| POST | `/api/v1/endpoints/:id/publish` | publish meetings to an endpoint |
| GET | `/api/v1/providers` | the configured providers and their capabilities |

The WebSocket is the only part that must be fast; everything else is a plain request/response.

### 3.2 LiveState (the live island)

One shape, broadcast by the core, rendered by each entry:

```
LiveState = {
  kind: 'idle' | 'recording' | 'transcribing' | 'summarizing' | 'meeting',
  meetingId?, title?, elapsedMs?, level?, partialText?, battery?,
  source: 'mac' | 'phone' | 'watch',
  canStop?, canAsk?
}
```

The Mac renders it in a native overlay (today it is a transparent Chromium window, `app/src/main/widget.ts`).
The phone renders it as an ActivityKit Live Activity (new: there is no ActivityKit code in the app today), so
the Mac can drive the phone's live island. The Watch shows a complication.

ActivityKit allows about one update per second, so the level bars are drawn on the device from the last state;
the core pushes state changes, not samples.

### 3.3 The endpoint (StorageSink)

Already written in phase 1 (`app/src/main/storage/types.ts`): `put`, `get`, `head`, `remove`, `list` over site
paths under `fermented-yogurt/`. Three sinks exist: a local folder, S3 (SigV4 written by hand, no AWS SDK) and
WebDAV.

What is missing is the product around it: a picker, credentials in the keychain, a connection test, and the
publish loop.

### 3.4 The provider

`app/src/main/engine.ts` already defines `export interface Engine` (line 51) with `chat`, `embed` and the
model lifecycle, and `UtilityEngine` implements it with node-llama-cpp. That is the seam. A provider adds a
place, a key and a model name:

```
Provider = {
  id, label,
  capabilities: { chat?, transcribe?, embed?, tts? },
  baseUrl?, apiKey?, model?
}
```

| Capability | Local today | Online candidate |
|---|---|---|
| chat / Ask | `engine.ts` (`UtilityEngine`, node-llama-cpp) | any OpenAI-compatible endpoint |
| notes | `notes/enhance.ts` (457 lines) | the same, with a prompt |
| transcribe | `asr/pipeline.ts` → whisper-server, parakeet-server, Apple Speech | a hosted ASR |
| embed | `library/embedder.ts` → `engine.embed` | a hosted embedding model |
| speak | `voices/sherpa.ts` | a hosted TTS |

**Privacy default**: text (chat, notes) may leave the machine when the user picks an online provider for it.
Audio and embeddings stay local unless the user turns them on one by one.

## 4. The phases

Each phase ends with something that works on its own.

### P1.5 The endpoint picker

*Goal*: a user can add a storage site and publish to it from the app.*

- New: `app/src/main/storage/sites.ts` (the list of endpoints, credentials in the system keychain),
  `app/src/main/storage/endpointIpc.ts` (the IPC), the settings screen for endpoints.
- The `StorageSink` family is unchanged; the picker only builds and keeps them.
- Connection test per sink kind: local writes and reads a probe file, S3 lists the bucket, WebDAV does a
  `PROPFIND` on the root.
- *Done when*: a user can add an S3 or WebDAV site, see it listed, and see a green or red connection test.
- *Risk*: low. Nothing else changes.

### P2 The sync engine

*Goal*: two devices on one site see each other's changes.*

- New: `app/src/main/storage/sync.ts` (the pull/push loop), `app/src/main/storage/merge.ts` (the merge rules
  of `docs/protocol.md`).
- Reuse `recordOf` from `app/src/main/companion/records.ts` and the conflict handling of `applyOp` there: the
  notes conflict keeps both texts (the loser's text goes under a `## From <device>` heading).
- The device writes its own log directory (`fermented-yogurt/logs/<deviceId>/NNNNNN.json`) and never writes
  another device's; that is what makes the site free of write conflicts.
- The publish loop writes the meeting files (`packMeeting`, `packAudio` in `storage/pack.ts`).
- *Done when*: a meeting made on the desktop shows up on a second device that points at the same site, with
  its audio, and an edit made on the second one comes back.
- *Risk*: medium. The merge rules are the delicate part; keep them in one file with tests for each rule.

### P3 The providers

*Goal*: the user can pick where each capability runs.*

- New: `app/src/main/provider/` (`types.ts`, `local.ts`, `openai.ts` and one more), the settings screen.
- `engine.ts` keeps its `Engine` interface; the provider is chosen per capability at call time.
- The privacy switches per capability, defaulting to local.
- *Done when*: the user can point the Ask feature at a local model or at an online one, and the app says which
  is in use.
- *Risk*: medium. The main risk is sending audio to a server by accident; the capability switches are the
  guard, and they are tested.

### P4 The core is split out of Electron

*Goal*: the core runs without a browser.*

- New: `packages/core` (a pnpm package, pure Node, `electron` is not a dependency).
  Move in: `storage/`, `provider/`, `library/`, `notes/`, `asr/`, `engine.ts`, `store.ts`, `companion/`
  (the Noise session and the sync protocol), `mcp/` (the socket server).
  Keep in `app/src/main`: the window, the tray, the menu, the notifications, the updater, the widget.
- The core starts first in the Electron main process and serves the hub API on 127.0.0.1 with a one-time token.
  The renderer keeps talking to `window.fermentedYogurt`; that bridge now forwards to the core in-process, and
  later to it over the API.
- The core is bundled as one file (esbuild) and run as a sidecar by the Tauri shell and as a helper by the Mac
  shell, the way `resources/bin/fermented-yogurt-mac` works today.
- *Done when*: `fermented-yogurt-core` starts on its own, serves the API, records a meeting, answers a
  question and writes to the database, with no Electron in the process.
- *Risk*: high, and the largest one. It is why the core must not import electron: the rule is checked by a
  test that greps the package for the import.

### P5 The live island and the native shells

*Goal*: the live island stops being a browser window, and the phone gets one.*

- Mac: a SwiftUI shell (`entries/mac`) that talks to the core over the API and draws the overlay natively.
  The React screens stay for now; the migration is one screen at a time, starting with the overlay.
- iPhone: a widget extension target for ActivityKit (new target in `ios/project.yml`, regenerate with
  `xcodegen --spec ios/project.yml`), fed by the core's WebSocket.
- Watch: the recording front end (microphone, level, battery) that hands the audio to the phone.
- *Done when*: recording on the Mac shows in the phone's live island, and the Mac's overlay is a native view.
- *Risk*: medium. The watchOS limits (no long recordings in the background) shape the design.

### P6 One shell for Windows, Linux and Android, and the Docker hub

*Goal*: the same core ships to the other platforms, and the hub has a container image.*

- `entries/tauri`: a Tauri v2 shell (wry) that reuses the existing React screens, with the core as a sidecar.
  Windows uses WebView2, Linux WebViewGTK, Android the system WebView.
- Android does not embed the core (no Node runtime): it is a remote entry that records with the system
  `SpeechRecognizer` and queues for the hub.
- `docker/hub/Dockerfile` and a compose file: the core plus its own WebDAV/S3-compatible endpoint over a
  volume, so one container is both the hub and the endpoint
  (`docker run -v fermented-yogurt-data:/data -p 8080:8080`).
- *Done when*: the same build of the React screens runs on Windows, Linux and Android against one core, and
  the container image starts a hub that accepts a second device.
- *Risk*: high (Tauri is a new toolchain) but it comes last, after the core is stable.

## 5. What "better" means, measured

| Measure | Today | Target | How |
|---|---|---|---|
| Idle memory, 10 min after start | 200–350 MB | under 60 MB | resident size of the menu bar app |
| Idle CPU wake-ups | continuous | none a minute | powermetrics |
| Cold start to recording | 1.5–3 s | under 400 ms | the recording light |
| Recording pill | a transparent Chromium window at 60 fps | a native overlay, no CPU when idle | CPU while recording |
| Key press to row written | two IPC hops and a debounce | under 16 ms | timestamps in the core |
| Phone asks the desktop | over the LAN | transfer under 50 ms, first word under 300 ms on a GPU | timing on the phone |
| Site sync | 4 s quiet, 60 s cap | under 500 ms, event driven | change a note, watch the other device |
| Install size | about 200 MB | under 60 MB | the disk image |
| Update size | about 150 MB | 5–15 MB | the delta |
| Network when idle | the updater polls, the phone sync polls once a second | no wake-ups | packet capture |

The first three rows are why the Chromium window is the thing to remove: the work itself is not the problem.
Recording is a native helper, transcription is a separate process (whisper-server, parakeet-server), the notes
model is a worker (node-llama-cpp), the database is `node:sqlite`, and the MCP server already speaks JSON
lines over a socket.

## 6. Decisions that are settled

1. The endpoint list is a first-class thing: the hub ships its own WebDAV/S3-compatible endpoint (the Docker
   form), and external S3 and WebDAV stay supported.
2. Online models are opt-in per capability: chat and notes may go online, transcription and embeddings stay
   local until the user says otherwise.
3. The hub is deployed as a container first (it also acts as the endpoint); the Mac can run the same hub.
4. The shells are split by family: native Swift for Apple, Tauri v2 (reusing the React screens) for Windows,
   Linux and Android.
5. The Watch is a recording front end that hands the audio to the phone; it does not upload on its own,
   because watchOS cannot record reliably in the background.
6. Windows recording keeps the Rust recorder and system helper that are already in `app/native`.

## 7. What can still go wrong

| Risk | What it breaks | The way out |
|---|---|---|
| The hub is one point of failure | no transcription, no Ask while it is down | the hub runs in Docker on a NAS, and the phone can transcribe and summarise on its own (it already can) |
| Two endpoints disagree | the same meeting in two places | the device database is the truth; an endpoint is a mirror, and publishing rebuilds it |
| The core split takes longer than planned | the phases after it wait | phases P1.5 to P3 are written so they work in the current Electron structure, so they are not blocked |
| Tauri and the system web views behave differently | the screens look wrong on one platform | keep the React screens free of platform assumptions, and add a second skin only where needed |
| An online provider swallows audio | privacy | the capability switches, and a red mark in the UI when audio is sent out |

## 8. Not in this plan

- A browser UI for the meetings (the hub is an API, not a website).
- A hosted account, a hosted key or anything that ties a device to a company.
- Moving the transcript, the notes or the search index to a server.
- Rewriting the Swift shared core (`ios/FermentedYogurtKit`) in TypeScript, or the other way round.

## 9. Where the numbers come from

| What | Size |
|---|---|
| `app/src/main` | 23,195 lines of TypeScript, 164 files, 137 of them without an electron import |
| `app/src/renderer` | 13,663 lines of TSX (7 screens, 84 components, 3 windows) |
| `app/src/preload` | 757 lines |
| `app/native` | 108,450 lines of Rust, Swift and C |
| `ios/FermentedYogurtKit` | 14,125 lines of Swift |
| `ios/FermentedYogurt` | 6,358 lines of Swift |

The screens are the only part that is expensive to rewrite. Everything else is a protocol or a service.

## 10. What is done on the branch

Each phase below lists the files that exist now, the tests that cover them and what is still missing. Everything
is on the branch `refactor/hub-and-spoke`; nothing is committed yet.

### P0 and P1 — the protocol and the storage layer (done)

- `docs/protocol.md` (the contract), `docs/self-hosting.md` (Nextcloud and MinIO), `docs/watch-recording.md`.
- `packages/core/src/storage/{types,local,s3,sigv4,webdav}.ts`: the `StorageSink` family. SigV4 is written by hand
  (no AWS SDK in the app); the tests pin the canonical request and cross-check the signature with a second
  implementation.
- **The signing is checked against the official test suite.** The suite of Amazon.com (Apache-2.0) sits in
  `packages/core/test/fixtures/aws-sig-v4`, and `packages/core/test/sigv4Suite.test.ts` signs every case of it and
  compares the canonical request, the string to sign and the Authorization header, word for word. Twenty-three of
  the thirty cases apply to S3; the seven that normalize a path do not (S3 says it does not normalize paths, see the
  suite's own note) and the one that adds the temporary token after the signature does not either (S3 wants the
  token to be signed). The test fails when a case of the suite is neither covered nor written down as skipped.
- **A real S3 round trip has been run.** `packages/core/test/s3RoundTrip.test.ts` puts a file in a real bucket,
  reads it back, lists it, takes it away, and shows that the server refuses a request signed with the wrong secret.
  It runs against a server given in the environment:
  `FERMENTED_YOGURT_S3_ENDPOINT`, `FERMENTED_YOGURT_S3_BUCKET`, `FERMENTED_YOGURT_S3_KEY`,
  `FERMENTED_YOGURT_S3_SECRET` (without them the test is skipped). It was run against RustFS 1.0.7, a
  MinIO-compatible server; the open-source MinIO itself is archived and no longer served, so it cannot be used as
  the reference any more.

### P1.5 — the endpoint picker (done)

- `packages/core/src/storage/sites.ts` (`SiteRegistry`, the config and secret stores), `app/src/main/endpointIpc.ts`
  (the IPC; the secrets go through Electron's `safeStorage`), `app/src/renderer/src/components/Endpoints.tsx`
  (the settings screen).
- Tests: `packages/core/test/sites.test.ts`.

### P2 — the sync engine (done)

- `packages/core/src/storage/merge.ts` (the merge rules) and `packages/core/src/storage/sync.ts` (pull, merge, push).
  The push walks forward until the site has everything, so a device with more changes than one batch holds sends
  them all; the cursor only moves after a batch is written.
- `app/src/main/syncService.ts`: the desktop's side, on top of the app's own change log (`companion_changes`) and
  `recordOf` from `app/src/main/companion/records.ts`. The app's record names (`summary`, `oneMic`) are translated
  to the protocol's names (`enhanced`, `sources`) here, and back.
- `app/src/main/index.ts` wires it: a round runs when the local change log moves, and every fifteen minutes when
  nothing moved, so the computer does not wake the network on every tick.
- Tests: `packages/core/test/{merge,sync}.test.ts`, `app/test/syncService.test.ts`.

### P3 — the providers (done for chat; the other capabilities are not)

- Core: `packages/core/src/provider/{types,registry,local,openai}.ts` — the capability list, the router that picks a
  provider per capability, a local provider over the app's `Engine` and an OpenAI-compatible one (chat and
  embeddings, no dependency).
- App: `app/src/main/providerStore.ts` (the config and the secret store, pure Node), `app/src/main/providerIpc.ts`
  (the IPC; the API key goes through Electron's `safeStorage`), `app/src/renderer/src/components/Providers.tsx`
  (the settings screen), and the wiring in `app/src/main/index.ts`.
- `app/src/main/notes/model.ts` asks the router first: an online provider for chat replaces the local model
  completely (the local model is not even loaded), the context size is then an estimate and not the model's.
- **Only chat is offered.** Transcribing and embeddings stay on this computer on purpose: a different embedding
  model would make the local vector index meaningless, and a different transcriber would change the text that the
  notes are written from. The capability switch in the plan covers those when they are offered.
- Tests: `packages/core/test/provider.test.ts`, `app/test/providerStore.test.ts`, `app/test/notesProvider.test.ts`.

### P4 — the core out of Electron (mostly done)

- `packages/core/` is a package of its own (`@fermented-yogurt/core`), with a test that fails if the core ever
  imports electron. It holds the storage, sync, provider and hub code, and now also:
- **The database and the type graph.** `packages/core/src/store/store.ts` (the SQLite store), `packages/core/src/store/{records,rename,trash,calendar,permissions,people,speakerName,titles,echo,library,chunks}.ts` and `packages/core/src/shared/*` (the types, the people, the colours, the search words) moved out of `app/src/main`. The app keeps the same import paths: those files are now one-line re-exports of the core, so neither the renderer nor the main process had to change.
  - `app/src/shared/i18n.ts` stays in the app: it loads the locale tables with `import.meta.glob`, which only the bundler of the app has. The core therefore holds the keys and the constants, the app holds the words.
- **The notes engine** (`packages/core/src/engine/engine.ts`) starts its worker with `child_process.fork` instead of Electron's `utilityProcess`. `app/src/engine/worker.ts` speaks to both: it uses `process.parentPort` when it runs inside Electron and `process.send` otherwise. How the worker is started is a choice: the core takes a `spawn` function, the app hands it Electron's `utilityProcess` (`app/src/main/engine.ts`), a container hands it `child_process.fork`.
- **The hub runs in two places.** In the app, `app/src/main/hubService.ts` serves the API over the app's own store (on 127.0.0.1, or on the network when the user allows it) with a token that lives in the profile. In a container, `packages/core/src/hub/standalone.ts` serves it over a folder, keeps its own database (`hub.db`) and refreshes it from the site's change logs (`packages/core/src/sync/hub.ts`).
- **The embeddings moved too.** `packages/core/src/library/{vectors,filters,kind,embedder}.ts` (the meaning search: the
  vectors, the dates and people read out of a question, the kind of question, the embedder) are in the core now, and
  the app's own files are one-line re-exports of them, like the rest.
- **The notes and the ASR pipeline stay in the app, and that is a decision, not an oversight.** `app/src/main/notes/*`
  (2,350 lines) and `app/src/main/asr/*` are bound to three things the core does not have: the locale tables
  (`app/src/shared/i18n.ts` loads them with `import.meta.glob`, which only the bundler of the app has, and
  `notes/enhance.ts` needs `LOCALES`), the user's own spelling words (`app/src/main/vocab.ts`), and the native
  helpers of this computer (the whisper and parakeet servers, the Rust and Swift recorders, the audio files in the
  profile). Moving them means moving 32 locale tables and the vocabulary into the core, or splitting every file in
  half. The price of not moving them is small: the container serves the meetings that the devices wrote and asks a
  model server about them — it does not transcribe, because the microphone is at the entry, not in the container.

### P5 — the live island (done on the phone, on the Watch and on the Mac)

- Done: the shape (`packages/core/src/protocol/live.ts`), the bus (`packages/core/src/hub/live.ts`), the publisher
  (`app/src/main/liveState.ts`), and the **ActivityKit Live Activity on the phone**:
  `ios/FermentedYogurtLiveActivity/` (the widget) with `ios/FermentedYogurt/Activity/LiveActivityController.swift`
  (the start, the update, the end).
- Done: the **Watch records the meeting**. `ios/FermentedYogurtWatch/` is a watchOS app that records 16 kHz mono
  AAC and hands the file to the phone over WatchConnectivity; the phone archives it under
  `<library>/WatchRecordings/` and shows it (`ios/FermentedYogurt/Recording/WatchRecordings.swift`,
  `ios/FermentedYogurt/Views/WatchRecordingsView.swift`).
- Done (opt-in): the **recording pill on the Mac is drawn by the system**. `app/native/fermented-yogurt-overlay/`
  is a small helper that shows one panel above everything and takes the bar heights over stdin
  (`app/src/main/nativeOverlay.ts` starts it, `app/src/main/widget.ts` feeds it the same five bars the browser
  draws). It is off by default: `FERMENTED_YOGURT_NATIVE_OVERLAY=1` turns it on. The mark is the same path in
  both (`app/test/logoSync.test.ts` fails when the two drift apart).
- Missing: a Watch recording is not attached to a meeting yet, and the native pill does not know every state the
  browser one knows (the warning cards still need the browser).

### P6 — the hub in a container (done, and the image builds); the shells are on their way

- Done: `packages/core/src/endpoint/webdavServer.ts` (a WebDAV server over a folder: the endpoint of a
  container), `packages/core/src/storage/siteState.ts` (what a site holds, read from the change logs),
  `packages/core/src/hub/standalone.ts` (the hub of a container: the hub API over a folder, plus WebDAV over
  the same folder), `packages/core/src/hub/main.ts` (the program the container runs), `docker/hub/Dockerfile`
  and `docker/hub/compose.yaml`, `docs/hub.md`.
- The core has no runtime dependencies, so the image is one `esbuild` bundle (about 560 KB, the store and
  `node:sqlite` included) on `node:22-alpine`:
  `pnpm -C packages/core build`.
- **The image builds and runs.** `docker build -f docker/hub/Dockerfile -t fermented-yogurt-hub .` and
  `docker run -p 8080:8080 -p 8081:8081 -v fermented-yogurt-data:/data fermented-yogurt-hub`: the container
  serves the hub API on 8080, the WebDAV endpoint on 8081, and writes its token to the volume (`hub-token`).
  The Dockerfile takes the bundle the machine already built, so the build needs no network.
- Tested: the app's own WebDAV client writes to the container and the hub then lists the meeting
  (`packages/core/test/{webdavServer,standaloneHub}.test.ts`).
- **The client of a hub is now written once**: `packages/core/src/shell/client.ts` (`hubClient`), with the
  meetings, the search, the questions and the live socket. `packages/core/test/shellClient.test.ts` runs it
  against a real hub: it asks the hub things, hears the live state as it changes, and is kept out without the
  token. Every shell (Tauri, SwiftUI, Android) uses this contract.
- **The Tauri shell exists**: `entries/tauri` (Tauri v2, Rust). It shows the live state, the meetings, the search
  and the questions, and it talks to a hub over the same contract. Its Rust side does the HTTP and the websocket
  (the token does not have to be in the page). See `entries/tauri/README.md` for what it does not do yet.
- **The Tauri shell is there.** `entries/tauri`: a Tauri v2 app (Rust) with its own small window. It keeps the
  address and the token of the hub in the app's config folder, asks the hub for the meetings, the search and the
  answers, and shows the live state that comes over the socket. It compiles (`cargo build` in `entries/tauri/src-tauri`,
  `cargo test` runs the two tests of the Rust side).
- **The shell runs the core as a sidecar.** When the shell carries the core (`hub.js` and a Node runtime next to
  the program, or `FERMENTED_YOGURT_HUB_BUNDLE` while developing), it starts it with the shell's data folder as
  `FERMENTED_YOGURT_DATA`, reads the port the core says it took and the token from `hub-token`, and keeps both in
  the app's config folder. It was run: the shell wrote `{"url":"http://127.0.0.1:56116","token":"…"}` and the hub
  it started answered `{"meetings":[]}` and `{"kind":"idle"}` with that token.
- Missing: the Android entry (the Rust side is already a library, so it is a Gradle project that calls it; it needs
  the Android SDK), the SwiftUI shell for the Mac, and the documents for the other endpoints.
- **What a shell has to do** (the same contract for all of them): run the core as a sidecar
  (`packages/core/dist/hub.js`, or the app's own binary), talk to it over the hub API on 127.0.0.1 with the
  token, and show the recording state (the `LiveState` over the WebSocket). The Tauri shell reuses the 13,663
  lines of React from `app/src/renderer`; the Apple shell draws the same states in SwiftUI. Neither needs the
  model runtime in the process.
- Note for the next round: an Android shell needs the Android SDK, so it cannot be built on a machine without it;
  the Apple shell needs Xcode. The crates.io registry is reachable, so the Tauri shell does build.

