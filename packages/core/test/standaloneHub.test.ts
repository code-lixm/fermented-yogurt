import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startStandaloneHub, type StandaloneHub } from '../src/hub/standalone'
import { webDavSink } from '../src/storage/webdav'
import { sitePath } from '../src/storage/types'

/** The hub of a container, with a folder that holds what a device would have written. */
const hubs: StandaloneHub[] = []

const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-hub-'))
  const logs = join(dir, 'fermented-yogurt', 'logs', 'dev1')
  mkdirSync(logs, { recursive: true })
  writeFileSync(join(logs, '000001.json'), JSON.stringify({
    format: 1,
    device: 'dev1',
    seq: 1,
    at: 100,
    changes: [{ entity: 'meeting', id: 'm1', at: 100, record: { id: 'm1', title: 'Standup', startedAt: 1000, endedAt: 2000 } }],
  }))
  const meeting = join(dir, 'fermented-yogurt', 'meetings', 'm1')
  mkdirSync(meeting, { recursive: true })
  writeFileSync(join(meeting, 'notes.md'), '# Standup\n\nthe budget is fine\n')
  return dir
}

const start = async (root: string): Promise<StandaloneHub> => {
  const hub = await startStandaloneHub({
    root,
    token: 'a-token-that-is-long-enough-to-be-a-secret',
    host: '127.0.0.1',
    webdav: { port: 0, basePath: '/dav' },
    provider: {
      id: 'model',
      label: 'The model',
      origin: 'online',
      capabilities: ['chat'],
      chat: async (input) => ({ text: `answered from ${input.messages.at(-1)?.content ?? ''}` }),
    },
  })
  hubs.push(hub)
  return hub
}

afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.close()
})

describe('the hub of a container', () => {
  it('turns away a client without the token', async () => {
    const hub = await start(folder())
    const res = await fetch(`http://127.0.0.1:${hub.port}/api/v1/meetings`, {
      headers: { authorization: 'Bearer wrong' },
    })
    expect(res.status).toBe(401)
  })

  it('serves the meetings, searches them and answers about them', async () => {
    const root = folder()
    const hub = await start(root)
    const token = 'a-token-that-is-long-enough-to-be-a-secret'
    const headers = { authorization: `Bearer ${token}` }

    const meetings = await (await fetch(`http://127.0.0.1:${hub.port}/api/v1/meetings`, { headers })).json() as { meetings: Array<{ title: string }> }
    expect(meetings.meetings.map(m => m.title)).toEqual(['Standup'])

    const hits = await (await fetch(`http://127.0.0.1:${hub.port}/api/v1/search?q=budget`, { headers })).json() as { hits: Array<{ snippet: string }> }
    expect(hits.hits[0]?.snippet).toContain('the budget is fine')

    const answer = await (await fetch(`http://127.0.0.1:${hub.port}/api/v1/ask`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'what about the budget?' }),
    })).json() as { text: string }
    expect(answer.text).toContain('the budget is fine')
  })

  it('serves the same folder over WebDAV, so the app can write to it', async () => {
    const root = folder()
    const hub = await start(root)
    const site = webDavSink({ url: `http://127.0.0.1:${hub.webdav!.port}/dav` })
    await site.put(sitePath('meta.json'), { bytes: new TextEncoder().encode('{"format":1}') })
    expect(await site.list(sitePath('logs'))).toEqual([sitePath('logs', 'dev1', '000001.json')])
  })
})
