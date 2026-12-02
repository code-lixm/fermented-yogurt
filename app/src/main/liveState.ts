import { LiveBus, type LiveState } from '@fermented-yogurt/core'

/**
 * The live state: what the app is doing right now, in a shape every device can show.
 *
 * The Mac overlay draws it, the phone shows it in the live island, a watch shows it on its wrist. The hub
 * pushes it over the socket; the shape lives in the core so every device reads the same one.
 */

/** The meeting that is recording right now. */
export type LiveMeeting = { id: string; startedAt: number; title?: string }

export type LivePublisher = {
  /** the bus the hub listens to */
  bus: LiveBus
  /** what the app is doing now */
  state(): LiveState
  /** says it again; the bus only tells the listeners when something changed */
  publish(): void
}

export const createLivePublisher = (options: {
  bus?: LiveBus
  /** the meeting that is recording, if there is one */
  active: () => LiveMeeting | null | undefined
  /** the transcription state of a meeting, if it is known */
  transcriptionState: (id: string) => string | null | undefined
  now?: () => number
}): LivePublisher => {
  const bus = options.bus ?? new LiveBus()
  const now = options.now ?? (() => Date.now())
  let last: string | undefined

  const state = (): LiveState => {
    const meeting = options.active()
    if (meeting) {
      last = meeting.id
      return {
        kind: 'recording',
        meetingId: meeting.id,
        title: meeting.title,
        elapsedMs: Math.max(0, now() - meeting.startedAt),
        source: 'mac',
        canStop: true,
        canAsk: true,
      }
    }
    // the recording is over, but the words are still coming in
    if (last) {
      const transcription = options.transcriptionState(last)
      if (transcription === 'transcribing' || transcription === 'queued' || transcription === 'waiting-model') {
        return { kind: 'transcribing', meetingId: last, source: 'mac', canAsk: false }
      }
    }
    return { kind: 'idle', source: 'mac' }
  }

  return {
    bus,
    state,
    publish: () => { bus.set(state()) },
  }
}
