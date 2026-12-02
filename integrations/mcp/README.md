# fermented-yogurt-mcp

One command that starts the MCP server of [Fermented Yogurt](https://fermented-yogurt.so), the free meeting notes app that runs on your own computer. With it, an AI app such as Claude, Cursor or Hermes can search and read your meetings, notes and transcripts.

```json
{
  "mcpServers": {
    "fermented-yogurt": {
      "command": "npx",
      "args": ["-y", "fermented-yogurt-mcp"]
    }
  }
}
```

## What you need

- Fermented Yogurt installed and opened once, on Mac, Windows or Linux. [Download it here](https://fermented-yogurt.so).
- In Fermented Yogurt, **Settings → AI apps → Let AI apps read your meetings** turned on. It is off until you turn it on. Changing meetings is a second switch, also off.
- Node.js 18 or newer.

## What it does

The MCP server is inside Fermented Yogurt. The app ships a small helper, `fermented-yogurt-mcp`, that passes messages between an AI app and Fermented Yogurt, and opens Fermented Yogurt in the background when it's closed. This package finds that helper and starts it, with input and output handed straight through. It is the same as pasting the helper's path from Fermented Yogurt's Settings into your AI app, without the path.

It looks here:

| Computer | Place |
| --- | --- |
| Mac | `/Applications/Fermented Yogurt.app`, then `~/Applications/Fermented Yogurt.app` |
| Windows | where Fermented Yogurt was installed (it notes this in `%APPDATA%\Fermented Yogurt`), then `%LOCALAPPDATA%\Programs\Fermented Yogurt` |
| Linux | `~/.config/Fermented Yogurt/bin/fermented-yogurt-mcp`, a copy the AppImage leaves there when it opens |

Set `FERMENTED_YOGURT_MCP_HELPER` to the helper's full path to use another copy.

## Without Fermented Yogurt

The server still starts and lists Fermented Yogurt's tools, so an AI app or a directory can see what it offers. Every tool call answers that Fermented Yogurt needs to be installed, with the download link. Install Fermented Yogurt, then restart your AI app.

## Privacy

This package makes no network calls, sends no telemetry and writes nothing to disk. Your meetings stay in Fermented Yogurt. An AI app you connect may send what it reads to its own online model.

## Development

```sh
npm test         # no dependencies to install
npm run tools    # writes tools.json again from the app's tool definitions (needs the repo's pnpm install)
```

`tools.json` is the tool list given when Fermented Yogurt isn't installed. A test in the app (`app/test/mcpLauncherTools.test.ts`) fails when it no longer matches the app.

MIT license.
