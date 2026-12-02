import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createHubService, newToken, readHubConfig, type HubDeps, type HubService } from '../src/main/hubService'

/** The app behind the hub: a few meetings, an answer, and a recording that remembers it started. */
const fakeDeps = (): HubDeps & { started: string[]; stopped: number } => {
  const started: string[] = []
  let stopped = 0
  return {
    started,
    get stopped() { return stopped },
    meetings: () => [
      { id: 'm1', title: 'Standup', startedAt: 1000, endedAt: 2000, trashedAt: null },
      { id: 'm2', title: 'Review', startedAt: 3000, endedAt: null, trashedAt: null },
    ],
    meeting: (id) => (id === 'm1' ? { id: 'm1', title: 'Standup', startedAt: 1000, endedAt: 2000, trashedAt: null } : undefined),
    search: (query, limit) => (query === 'budget' ? [{ meetingId: 'm1', snippet: 'the budget is fine' }] : []).slice(0, limit),
    ask: async (question) => ({ text: `asked: ${question}` }),
    startRecording: async () => { started.push('m3'); return { id: 'm3' } },
    stopRecording: async () => { stopped += 1 },
  }
}

const services: HubService[] = []
const dirs: string[] = []

const start = async (deps: HubDeps, dir: string, allowed = false): Promise<HubService> => {
  const service = await createHubService({ deps, dir, allowed })
  services.push(service)
  return service
}

const get = async (url: string, token?: string): Promise<Response> => {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {}
  return fetch(url, { headers })
}

afterEach(async () => {
  for (const service of services.splice(0)) await service.close()
  for (const dir of dirs.splice(0)) dir
})

describe('the hub', () => {
  it('answers only with the token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-hub-'))
    dirs.push(dir)
    const service = await start(fakeDeps(), dir)

    const without = await get(`http://127.0.0.1:${service.port}/api/v1/state`)
    expect(without.status).toBe(401)

    const withToken = await get(`http://127.0.0.1:${service.port}/api/v1/state`, service.config.token)
    expect(withToken.status).toBe(200)
  })

  it('lists the meetings of the app', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-hub-'))
    dirs.push(dir)
    const service = await start(fakeDeps(), dir)

    const response = await get(`http://127.0.0.1:${service.port}/api/v1/meetings`, service.config.token)
    const body = await response.json() as { meetings: Array<{ id: string; title: string }> }
    expect(body.meetings.map(m => m.title)).toEqual(['Standup', 'Review'])
  })

  it('searches and answers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-hub-'))
    dirs.push(dir)
    const service = await start(fakeDeps(), dir)

    const hits = await (await get(`http://127.0.0.1:${service.port}/api/v1/search?q=budget`, service.config.token)).json() as { hits: Array<{ title: string }> }
    expect(hits.hits[0]?.title).toBe('Standup')

    const answer = await (await fetch(`http://127.0.0.1:${service.port}/api/v1/ask`, {
      method: 'POST',
      headers: { authorization: `Bearer ${service.config.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'what did we decide?' }),
    })).json() as { text: string }
    expect(answer.text).toBe('asked: what did we decide?')
  })

  it('starts and stops a recording, and says so in the live state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-hub-'))
    dirs.push(dir)
    const deps = fakeDeps()
    const service = await start(deps, dir)

    const started = await fetch(`http://127.0.0.1:${service.port}/api/v1/record/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${service.config.token}` },
    })
    expect(started.status).toBe(200)
    expect(deps.started).toEqual(['m3'])
    expect(service.live.get().kind).toBe('recording')

    await fetch(`http://127.0.0.1:${service.port}/api/v1/record/stop`, {
      method: 'POST',
      headers: { authorization: `Bearer ${service.config.token}` },
    })
    expect(deps.stopped).toBe(1)
    expect(service.live.get().kind).toBe('idle')
  })
})

describe('the settings of the hub', () => {
  it('keeps the token and the port between two runs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-hub-'))
    dirs.push(dir)
    const first = await start(fakeDeps(), dir)
    // the second run comes after the first one is gone, the way it is after a restart
    await first.close()
    const second = await start(fakeDeps(), dir)

    expect(second.config.token).toBe(first.config.token)
    expect(second.port).toBe(first.port)
    const saved = JSON.parse(readFileSync(join(dir, 'hub.json'), 'utf8')) as { token: string; port: number }
    expect(saved.token).toBe(first.config.token)
    expect(saved.port).toBe(first.port)
  })

  it('makes a new token when there is none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-hub-'))
    dirs.push(dir)
    const config = readHubConfig(dir)
    expect(config.token.length).toBe(48)
    expect(config.allowed).toBe(false)
    expect(newToken()).not.toBe(config.token)
  })
})
