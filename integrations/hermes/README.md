# Fermented Yogurt for Hermes

Lets a Hermes agent search and read the meetings in [Fermented Yogurt](https://fermented-yogurt.so), the free meeting notes app that runs on your own computer: notes, summaries, transcripts and calendar details.

```sh
hermes plugins install fermented-yogurt
hermes plugins enable fermented-yogurt
```

## What you need

- Fermented Yogurt installed and opened once, on Mac, Windows or Linux. [Download it here](https://fermented-yogurt.so).
- In Fermented Yogurt, **Settings → AI apps → Let AI apps read your meetings** turned on. It is off until you turn it on.
- Node.js 18 or newer, for `npx`.

## What's in it

- One MCP server, `fermented-yogurt`, run as `npx -y fermented-yogurt-mcp@0.1.0`. That package ([source](../mcp)) finds the helper inside the installed Fermented Yogurt and starts it. The MCP server itself is inside the app.
- One skill, `fermented-yogurt:fermented-yogurt`, on finding and reading meetings.

## Good to know

- **Network:** `npx` downloads the `fermented-yogurt-mcp` package from npm the first time. After that nothing here goes online: the package makes no network calls and has no telemetry, and it talks to Fermented Yogurt over a local socket (a named pipe on Windows).
- **What the agent reads:** your meetings, notes, transcripts and calendar details (attendees' names and emails) come back as tool results, so they reach whichever model Hermes is using.
- **Starting Fermented Yogurt:** when Fermented Yogurt is closed, its helper opens it in the background with no window, unless you quit it yourself.
- **Changes:** Fermented Yogurt can also let AI apps rename, file, edit and trash meetings and start or stop a recording. That is a second switch in Fermented Yogurt, off by default. The plugin marks the server untrusted, so Hermes asks before each of those tools as well, and they don't run unattended.
- **Tools:** the tool list comes from the installed Fermented Yogurt, so it follows the app's version, not this folder's.
- **Without Fermented Yogurt:** the server still starts, and every tool answers that Fermented Yogurt needs to be installed.
