/**
 * The live state: what every entry (the Mac, the phone, the watch) shows about the work that is going on right
 * now. The hub holds one of these and hands it to everyone who asks, so the phone's live island and the Mac's
 * overlay always tell the same story.
 */

/** What the app is doing at this moment. */
export type LiveKind = 'idle' | 'recording' | 'transcribing' | 'summarizing' | 'meeting'

/** Which device the work happens on. */
export type LiveSource = 'mac' | 'phone' | 'watch'

export type LiveState = {
  kind: LiveKind
  /** the meeting the work is about */
  meetingId?: string
  title?: string
  /** how long the recording has been going, in milliseconds */
  elapsedMs?: number
  /** the input level, 0 to 1; the entry draws the bars itself, the hub only sends the shape */
  level?: number
  /** the words said so far, while the recording runs */
  partialText?: string
  /** the battery of the device that records, 0 to 1 */
  battery?: number
  source?: LiveSource
  /** the entry may offer a stop button */
  canStop?: boolean
  /** the entry may offer a question box */
  canAsk?: boolean
}

/** What the hub sends over the live socket. */
export type LiveEvent =
  | { type: 'state'; state: LiveState }
  | { type: 'ping'; at: number }

/** The state of a hub that has nothing to do yet. */
export const idleState = (): LiveState => ({ kind: 'idle' })

/** Whether the state changed in a way a listener would want to hear about. */
export const sameState = (a: LiveState, b: LiveState): boolean => {
  if (a.kind !== b.kind) return false
  if (a.meetingId !== b.meetingId) return false
  if (a.title !== b.title) return false
  if (a.source !== b.source) return false
  if (a.canStop !== b.canStop) return false
  if (a.canAsk !== b.canAsk) return false
  return true
}
