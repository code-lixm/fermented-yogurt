import { describe, expect, it } from 'vitest'
import { LiveBus } from '@fermented-yogurt/core'
import { createLivePublisher } from '../src/main/liveState'

describe('the live state', () => {
  it('is idle when nothing is happening', () => {
    const live = createLivePublisher({ active: () => undefined, transcriptionState: () => undefined })
    expect(live.state()).toEqual({ kind: 'idle', source: 'mac' })
  })

  it('says that a meeting records, and how long it has been running', () => {
    const live = createLivePublisher({
      active: () => ({ id: 'm1', startedAt: 1000, title: 'Standup' }),
      transcriptionState: () => undefined,
      now: () => 4000,
    })
    expect(live.state()).toEqual({
      kind: 'recording',
      meetingId: 'm1',
      title: 'Standup',
      elapsedMs: 3000,
      source: 'mac',
      canStop: true,
      canAsk: true,
    })
  })

  it('says that the words are still coming in after the recording stopped', () => {
    let active: { id: string; startedAt: number } | undefined = { id: 'm1', startedAt: 1000 }
    const live = createLivePublisher({
      active: () => active,
      transcriptionState: () => 'transcribing',
    })
    expect(live.state().kind).toBe('recording')
    active = undefined
    expect(live.state()).toEqual({ kind: 'transcribing', meetingId: 'm1', source: 'mac', canAsk: false })
  })

  it('tells the listeners only when something changed', () => {
    const bus = new LiveBus()
    let seen = 0
    bus.subscribe(() => { seen += 1 })
    const live = createLivePublisher({ bus, active: () => undefined, transcriptionState: () => undefined })
    live.publish()
    live.publish()
    expect(seen).toBe(1)

    let active: { id: string; startedAt: number } | undefined = { id: 'm1', startedAt: 0 }
    const recording = createLivePublisher({ bus, active: () => active, transcriptionState: () => undefined, now: () => 1000 })
    recording.publish()
    recording.publish()
    expect(seen).toBe(2)
    expect(bus.get().kind).toBe('recording')
  })
})
