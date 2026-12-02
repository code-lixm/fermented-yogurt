import { describe, expect, it } from 'vitest'
import { LiveBus } from '../src/hub/live'
import { createHub, type HubApi } from '../src/hub/server'
import { hubClient, liveSocketUrl } from '../src/shell/client'
import type { LiveEvent } from '../src/protocol/live'

const token = 'a-token-for-the-test'

const api = (live: LiveBus): HubApi => ({
  live,
  meetings: async () => [{ id: 'm1', title: 'Weekly', startedAt: 1 }],
  meeting: async (id) => (id === 'm1' ? { id: 'm1', title: 'Weekly', startedAt: 1 } : undefined),
  search: async (query) => [{ meetingId: 'm1', title: 'Weekly', snippet: query }],
  startRecording: async () => {},
  stopRecording: async () => {},
  ask: async (question) => ({ text: `the answer to ${question}` }),
})

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('a shell talking to a hub', () => {
  it('asks the hub for what it needs', async () => {
    const live = new LiveBus()
    const hub = await createHub({ api: api(live), token })
    try {
      const shell = hubClient({ url: `http://127.0.0.1:${hub.port}`, token })
      expect((await shell.state()).kind).toBe('idle')
      expect(await shell.meetings()).toEqual([{ id: 'm1', title: 'Weekly', startedAt: 1 }])
      expect((await shell.meeting('m1'))?.title).toBe('Weekly')
      expect(await shell.meeting('nothing')).toBeUndefined()
      expect((await shell.search('notes'))[0].snippet).toBe('notes')
      expect(await shell.ask('what was said?')).toBe('the answer to what was said?')
    } finally {
      await hub.close()
    }
  })

  it('hears the live state as it changes', async () => {
    const live = new LiveBus()
    const hub = await createHub({ api: api(live), token })
    try {
      const shell = hubClient({ url: `http://127.0.0.1:${hub.port}`, token })
      const events: LiveEvent[] = []
      const stop = shell.live((event) => events.push(event))
      await wait(100)
      expect(events).toHaveLength(1)
      expect(events[0]).toEqual({ type: 'state', state: { kind: 'idle' } })

      live.set({ kind: 'recording', meetingId: 'm1', source: 'phone', canStop: true })
      await wait(100)
      expect(events).toHaveLength(2)
      expect(events[1].type).toBe('state')
      if (events[1].type === 'state') expect(events[1].state.kind).toBe('recording')
      stop()
    } finally {
      await hub.close()
    }
  })

  it('is kept out without the token', async () => {
    const live = new LiveBus()
    const hub = await createHub({ api: api(live), token })
    try {
      const shell = hubClient({ url: `http://127.0.0.1:${hub.port}`, token: 'the-wrong-token' })
      await expect(shell.state()).rejects.toThrow(/401/)
    } finally {
      await hub.close()
    }
  })

  it('knows where the live socket is', () => {
    expect(liveSocketUrl('http://127.0.0.1:8080', 'abc')).toBe('ws://127.0.0.1:8080/ws?token=abc')
    expect(liveSocketUrl('https://hub.example.com/', 'a b')).toBe('wss://hub.example.com/ws?token=a+b')
  })
})
