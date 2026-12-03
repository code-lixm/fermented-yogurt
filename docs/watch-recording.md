# Recording from an Apple Watch

Fermented Yogurt records on the computer and on the iPhone. This is about adding the Watch as a third
recorder.

## What the platform allows

There is no public API that lets an iPhone app capture audio from the Apple Watch microphone. The
Watch microphone belongs to watchOS: only a watchOS app can record with it. The usual pattern in
recorder apps is the other way round — a watchOS app sends start and stop commands and the iPhone
records.

So there are two honest options:

- **A watchOS app records with the Watch microphone** and hands the file to the iPhone. This is the
  route below. It needs a new target in the Xcode project.
- **The Watch controls the iPhone recording** (start, stop, elapsed time, level). The iPhone keeps
  recording as it does now. This needs a watchOS app too, but no audio path.

Route A is what "record with the Watch" means, so that is what this document describes.

## The watchOS app

The target `FermentedYogurtWatch` in `ios/project.yml` exists, with its code in `ios/FermentedYogurtWatch/`.
Regenerate the project after adding files:

```sh
xcodegen --spec ios/project.yml
```

The app is one screen:

- A circle that is the button: a tap starts the recording and the circle becomes a timer ring that fills over a
  minute, a press and hold stops it. Holding is deliberate, so a recording does not stop by accident.
- A level bar while the recording runs.
- A list of recordings that are still on the Watch, waiting to be sent.

Recording uses `AVAudioRecorder` with AAC in a `.m4a` file inside the app's Documents folder, at
16 kHz mono, the same shape the iPhone app records. `NSMicrophoneUsageDescription` is needed in the
Watch app's `Info.plist`.

The files are:

| File | What it does |
|---|---|
| `WatchRecorder.swift` | the recording, the level, the list of what has not been sent yet |
| `WatchTransfer.swift` | hands the file and the note with its id to the phone over `WCSession` |
| `WatchHomeView.swift` | the screen, the button and the timer ring |
| `FermentedYogurtWatchApp.swift` | the app itself, and the deep link from the watch face |
| `Shared/WatchRecordingState.swift` | the recording state, shared with the complication |
| `Shared/FermentedYogurtMark.swift` | the mark of Fermented Yogurt, as a SwiftUI shape |

watchOS has no `defaultToSpeaker` and no `setPreferredSampleRate`, and its `WCSession` only has
`transferFile(_:metadata:)`; the app works around all three.

## The icon on the watch face

The target `FermentedYogurtWatchComplication` is a WidgetKit extension: the mark of Fermented Yogurt when
nothing happens, and a timer ring with the time while the Watch records. A tap opens the app (the deep link
`fermented-yogurt://watch`), where the recording starts.

The complication lives in its own process, so the recording state travels through an app group:
`group.so.yogurt.watch`. The Watch app writes it when a recording starts or stops
(`WatchRecordingState`), and the complication reads it and refreshes every second while it records.

Two things about it:

- The app group has to exist in the Apple Developer account, with the same name in the entitlements of both
  targets. Without it the app still works, but the complication shows nothing.
- The complication is a shortcut, not a recorder: watchOS suspends an app that is not in the foreground, so a
  recording that starts from the watch face only goes on while the Watch app stays on screen.

### The limit worth knowing before you promise anything

watchOS suspends an app that is not in the foreground. A recording stops when the app is suspended,
so a long meeting needs the Watch app on screen. `WKExtendedRuntimeSession` can ask for more time,
but the categories Apple offers are meant for other uses, and using one for this needs a decision
that is not ours to make.

Realistic promise: the Watch is a good second microphone for a short conversation, and a backup for
a meeting where the computer could not hear the room. It is not a way to record a two-hour meeting
unattended.

## Getting the file to the iPhone

`WCSession` moves the file. The order of a file and a message is not guaranteed, so the metadata
travels with the file: the app writes the recording under a name that carries its id and start time,
and sends a small message with the same id next to it. The iPhone side matches the two by id and
files the recording when both have arrived.

That side exists too, in `ios/FermentedYogurt/Recording/WatchRecordings.swift`: `WatchIncoming` is
the session delegate (it takes the file and the note), `WatchRecordings` files what arrived into
`<library>/WatchRecordings/` and keeps the list. The phone shows the list in
`ios/FermentedYogurt/Views/WatchRecordingsView.swift`, reachable from the home screen.

The iPhone app keeps received Watch recordings in its own area and shows them next to the iPhone
recordings. Attaching one to a meeting is a user action, so a recording that arrives without a
meeting is never lost.

## How it becomes a Fermented Yogurt track

The recording is a third source of audio for a meeting, next to the computer and the phone. The
protocol already names it: `source` is `watch`, `track` is `room`, and the file is
`audio-watch-room.m4a` in the meeting's folder on the site.

The computer picks it up the same way it picks up a phone recording: it reads the file from the
site, imports it as an audio file for the meeting, and transcribes it with the same helper that
transcribes an imported audio file.

The transcript of a Watch recording joins the meeting's transcript as its own source, next to the
computer and the phone. Nothing about it overwrites another source's lines.

## What changes outside the Watch

- The meeting audio index in `meeting.json` gains an entry with `source: "watch"`.
- The computer's own audio import already takes `.m4a`, so the file needs no new format support.
- The phone app needs a place to show Watch recordings and a way to attach one to a meeting. The place
  is there; attaching a recording to a meeting is not.
- The protocol's `source` list already has `watch`; no change to `docs/protocol.md`.
