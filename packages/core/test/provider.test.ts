import { describe, expect, it } from 'vitest'
import { openAiProvider } from '../src/provider/openai'
import { ProviderRouter } from '../src/provider/registry'
import { localProvider } from '../src/provider/local'
import type { Provider } from '../src/provider/types'

const local: Provider = localProvider('local', 'On this device', {
  chat: async () => ({ text: 'the local answer' }),
})

const online: Provider = openAiProvider({
  id: 'online',
  baseUrl: 'https://model.example.com/v1',
  apiKey: 'secret',
  model: 'a-model',
  capabilities: ['chat', 'embed'],
})

describe('the providers', () => {
  it('keeps the work on the device unless the user marked an online provider', () => {
    const router = new ProviderRouter().add(local).add(online)
    expect(router.pick('chat')?.origin).toBe('local')
    expect(router.goesOnline('chat')).toBe(false)
  })

  it('goes online when the user picked that provider', () => {
    const router = new ProviderRouter().add(local).add(online)
    router.prefer('chat', 'online')
    expect(router.pick('chat')?.id).toBe('online')
    expect(router.goesOnline('chat')).toBe(true)
  })

  it('does not send audio or embeddings away without a provider that can do them', () => {
    const router = new ProviderRouter().add(local)
    expect(router.pick('transcribe')).toBeUndefined()
    expect(router.pick('embed')).toBeUndefined()
  })

  it('asks an OpenAI-compatible server and reads the answer', async () => {
    let seen: { url?: string; body?: unknown; headers?: Record<string, string> } = {}
    const provider = openAiProvider({
      id: 'server',
      baseUrl: 'https://model.example.com/v1/',
      apiKey: 'secret',
      model: 'a-model',
      fetch: async (url, init) => {
        seen = { url, body: JSON.parse(String(init?.body)), headers: init?.headers as Record<string, string> }
        return new Response(JSON.stringify({ choices: [{ message: { content: 'the answer' } }] }), { status: 200 })
      },
    })
    const answer = await provider.chat!({ messages: [{ role: 'user', content: 'why?' }] })
    expect(answer.text).toBe('the answer')
    expect(seen.url).toBe('https://model.example.com/v1/chat/completions')
    expect(seen.headers?.authorization).toBe('Bearer secret')
    expect(seen.body).toEqual({ messages: [{ role: 'user', content: 'why?' }], model: 'a-model' })
  })

  it('says what went wrong when the server refuses', async () => {
    const provider = openAiProvider({
      id: 'server',
      baseUrl: 'https://model.example.com/v1',
      apiKey: 'secret',
      fetch: async () => new Response('no key', { status: 401 }),
    })
    await expect(provider.chat!({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow(/401/)
  })

  it('reads the vectors of an embedding server', async () => {
    const provider = openAiProvider({
      id: 'server',
      baseUrl: 'https://model.example.com/v1',
      apiKey: 'secret',
      capabilities: ['embed'],
      fetch: async () => new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), { status: 200 }),
    })
    const vectors = await provider.embed!({ texts: ['a text'] })
    expect(vectors.vectors).toEqual([[0.1, 0.2]])
  })
})
