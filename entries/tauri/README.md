# The shell for Windows and Linux

A shell is thin by design. It shows what a hub has and what it is doing right now, and nothing else: it never
holds the meetings and it never records anything itself. The hub does that — the desktop app, or the container of
`docker/hub` — and the shell talks to it over the hub API.

That is the whole contract, and the same one the SwiftUI shell and the Android entry use:

| What | How |
|---|---|
| the meetings, the search, the questions | the hub API over HTTP, with the token |
| what is happening right now | the live socket (`/ws`), the `LiveState` |
| the token | the hub's data folder, in the file `hub-token` |

The client that does this is written once, in the core (`packages/core/src/shell/client.ts`), so every entry reads
the same shapes. The Rust side of this shell does the same thing over `reqwest` and `tokio-tungstenite`, because
the token should not have to live in the page.

## What it shows

- the live state of the hub (idle, recording, transcribing, summarizing), and which device it comes from;
- the meetings the hub has;
- a search over the notes and transcripts;
- a question box.

## Running it

```sh
npm install          # the Tauri command line
npm run cargo        # just the Rust part, to see whether it compiles
npm run dev          # the window, on this computer
```

Building the installers (`npm run build`) needs the usual Tauri prerequisites: on Linux the webkit packages
(`libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`), on Windows the WebView2 runtime, on the Mac the Xcode
command line tools.

## The hub next to it

A hub can be anywhere the shell can reach:

| Where | How |
|---|---|
| next to the shell | the shell starts the core itself when it carries it (see below) |
| the desktop app | the app serves the hub API; the shell points at the address the app shows |
| a container | `docker compose -f docker/hub/compose.yaml up -d`, then `http://<the box>:8080` |
| a NAS | the same image, or any Node program that runs `packages/core/dist/hub.js` |

The token is what keeps the two together: the hub makes one on the first start and writes it to `hub-token` in its
data folder.

### The core as a sidecar

When the shell carries the core, it runs it: `hub.js` and a Node runtime next to the program, the data folder of
the shell as `FERMENTED_YOGURT_DATA`, and the port the core says it took. The shell then reads the token from
`hub-token` and keeps the address and the token in the app's config folder, so the next start finds the same hub.

The bundle is looked for in this order:

1. `FERMENTED_YOGURT_HUB_BUNDLE` — the path of `hub.js` (useful while developing);
2. the resource folder of the app — `hub.js` next to the program;
3. the Node runtime: `FERMENTED_YOGURT_NODE`, then the resource folder, then the one of the system.

To try it without packaging:

```sh
pnpm -C packages/core build
FERMENTED_YOGURT_HUB_BUNDLE=$PWD/packages/core/dist/hub.js \
  ./entries/tauri/src-tauri/target/debug/fermented-yogurt-shell
```

The hub it starts writes its token to `<the app data folder>/hub/hub-token`, and the shell writes the address and
the token to `<the app config folder>/hub.json`.

## What is not here yet

- **The whole renderer.** The desktop app draws 13,663 lines of React. This shell draws its own, small window; the
  full interface needs a preload that speaks the hub API, which is a piece of work of its own.
- **Android.** The same shell, built as an Android app: the Rust side is already a library (`src-tauri/src/lib.rs`),
  so the Android entry is a Gradle project that calls it. It needs the Android SDK, which this repository does not
  carry.
