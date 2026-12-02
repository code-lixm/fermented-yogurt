import { request as httpRequest } from 'node:http'
import { describe, expect, it } from 'vitest'
import { LiveBus } from '../src/hub/live'
import { createHub, type HubApi } from '../src/hub/server'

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

type Socket = { messages: string[]; close: () => void }

/** A small websocket client, so the test can listen the way an entry does. */
const connect = (port: number, withToken = true): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path: `/ws${withToken ? `?token=${token}` : ''}`,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
      },
    })
    request.on('upgrade', (_response, socket, head: Buffer) => {
      const messages: string[] = []
      let buffer = Buffer.alloc(0)
      // the bytes that came with the handshake answer are already read: the first frame is often in there
      const take = (chunk: Buffer): void => {
        buffer = Buffer.concat([buffer, chunk])
        for (;;) {
          if (buffer.length < 2) return
          const second = buffer[1] & 0x7f
          let length = second
          let offset = 2
          if (second === 126) {
            if (buffer.length < 4) return
            length = buffer.readUInt16BE(2)
            offset = 4
          } else if (second === 127) {
            if (buffer.length < 10) return
            length = Number(buffer.readBigUInt64BE(2))
            offset = 10
          }
          if (buffer.length < offset + length) return
          messages.push(buffer.subarray(offset, offset + length).toString('utf8'))
          buffer = buffer.subarray(offset + length)
        }
      }
      socket.on('data', take)
      if (head?.length) take(head)
      resolve({ messages, close: () => socket.destroy() })
    })
    request.on('response', (response) => reject(new Error(`the hub answered ${response.statusCode} instead of upgrading`)))
    request.on('error', reject)
    request.end()
  })

describe('the hub', () => {
  it('only answers with the token', async () => {
    const live = new LiveBus()
    const hub = await createHub({ api: api(live), token })
    try {
      const denied = await fetch(`http://127.0.0.1:${hub.port}/api/v1/state`)
      expect(denied.status).toBe(401)
      const allowed = await fetch(`http://127.0.0.1:${hub.port}/api/v1/state`, { headers: { authorization: `Bearer ${token}` } })
      expect(allowed.status).toBe(200)
      expect((await allowed.json()).kind).toBe('idle')
    } finally {
      await hub.close()
    }
  })

  it('answers the questions an entry asks', async () => {
    const live = new LiveBus()
    const hub = await createHub({ api: api(live), token })
    try {
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
      const meetings = await fetch(`http://127.0.0.1:${hub.port}/api/v1/meetings`, { headers })
      expect((await meetings.json()).meetings).toHaveLength(1)
      const search = await fetch(`http://127.0.0.1:${hub.port}/api/v1/search?q=notes`, { headers })
      expect((await search.json()).hits[0].snippet).toBe('notes')
      const answer = await fetch(`http://127.0.0.1:${hub.port}/api/v1/ask`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ question: 'what was said?' }),
      })
      expect((await answer.json()).text).toBe('the answer to what was said?')
    } finally {
      await hub.close()
    }
  })

  it('tells every entry what is going on', async () => {
    const live = new LiveBus()
    const hub = await createHub({ api: api(live), token })
    try {
      const socket = await connect(hub.port)
      await wait(50)
      expect(socket.messages).toHaveLength(1)
      expect(JSON.parse(socket.messages[0]).state.kind).toBe('idle')

      live.set({ kind: 'recording', meetingId: 'm1', title: 'Weekly', source: 'phone', canStop: true })
      await wait(50)
      expect(socket.messages).toHaveLength(2)
      const event = JSON.parse(socket.messages[1])
      expect(event.state.kind).toBe('recording')
      expect(event.state.source).toBe('phone')
      socket.close()
    } finally {
      await hub.close()
    }
  })

  it('keeps a caller without the token out of the live socket', async () => {
    const live = new LiveBus()
    const hub = await createHub({ api: api(live), token })
    try {
      await expect(connect(hub.port, false)).rejects.toThrow()
    } finally {
      await hub.close()
    }
  })
})
