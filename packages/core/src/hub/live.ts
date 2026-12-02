import { idleState, sameState, type LiveEvent, type LiveState } from '../protocol/live'

export type LiveListener = (event: LiveEvent) => void

/**
 * The live state of the hub, and everyone who wants to hear about it.
 *
 * The hub holds one state; the Mac overlay, the phone's live island and the watch all read the same one, so they
 * cannot tell different stories about what is happening.
 */
export class LiveBus {
  private state: LiveState = idleState()
  private readonly listeners = new Set<LiveListener>()

  /** the state right now */
  get(): LiveState {
    return this.state
  }

  /**
   * A new state. Listeners hear about it only when it really changed: the level and the timer are drawn by the
   * entry itself, so the hub does not send them over and over.
   */
  set(next: LiveState): boolean {
    if (sameState(this.state, next)) return false
    this.state = next
    const event: LiveEvent = { type: 'state', state: next }
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // a listener that breaks is not the hub's problem
      }
    }
    return true
  }

  subscribe(listener: LiveListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** how many are listening */
  get size(): number {
    return this.listeners.size
  }
}
