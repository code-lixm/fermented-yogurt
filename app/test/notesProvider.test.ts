import { describe, expect, it } from 'vitest'
import { ProviderRouter } from '@fermented-yogurt/core'
import { createNotesModel } from '../src/main/notes/model'
import type { ChatRequest, Engine } from '../src/main/engine'

/** An engine that says what it was asked, so a test can see who answered. */
class SpyEngine implements Engine {
  chats: string[] = []
  loads = 0
  async load() { this.loads += 1; return { contextSize: 32_768 } }
  async unload() {}
  async count(texts: string[]) { return texts.map((t) => Math.ceil(t.length / 4)) }
  async chat(req: ChatRequest, onToken: (text: string) => void) {
    const prompt = req.messages.at(-1)?.content ?? ''
    this.chats.push(prompt)
    onToken('the local model')
    return 'the local model'
  }
  async preload() { return 0 }
  async embed(_modelPath: string, _texts: string[]) { return [] }
  async unloadEmbed() {}
  onExit() {}
  dispose() {}
}

const online = (id: string, answer: string) => ({
  id,
  label: 'A server',
  origin: 'online' as const,
  capabilities: ['chat' as const],
  chat: async ({ messages }: { messages: { role: string; content: string }[] }) => ({ text: `${answer}: ${messages.at(-1)?.content ?? ''}` }),
})

describe('where the text is written', () => {
  it('stays on this computer when nobody picked a server', async () => {
    const engine = new SpyEngine()
    const router = new ProviderRouter()
    const model = createNotesModel({ engine, modelPath: () => '/models/none.gguf', router })
    router.add(model.provider)

    const llm = await model.llm()
    const tokens: string[] = []
    const answer = await llm.chat('what was decided?', t => tokens.push(t))
    expect(answer).toBe('the local model')
    expect(tokens.join('')).toBe('the local model')
    expect(engine.chats).toEqual(['what was decided?'])
  })

  it('goes to the server the person picked, and the local model is not even loaded', async () => {
    const engine = new SpyEngine()
    const router = new ProviderRouter()
    const model = createNotesModel({ engine, modelPath: () => undefined, router })
    router.add(model.provider)
    router.add(online('remote', 'from the server'))
    router.prefer('chat', 'remote')

    const llm = await model.llm()
    const tokens: string[] = []
    const answer = await llm.chat('what was decided?', t => tokens.push(t))
    expect(answer).toBe('from the server: what was decided?')
    expect(tokens.join('')).toBe('from the server: what was decided?')
    expect(engine.chats).toEqual([])
    expect(engine.loads).toBe(0)
  })

  it('counts the words of a prompt even when the server does the work', async () => {
    const engine = new SpyEngine()
    const router = new ProviderRouter()
    const model = createNotesModel({ engine, modelPath: () => undefined, router })
    router.add(model.provider)
    router.add(online('remote', 'from the server'))
    router.prefer('chat', 'remote')

    const llm = await model.llm()
    const counts = await llm.count(['a short text'])
    expect(counts[0]).toBeGreaterThan(0)
    expect(llm.contextSize).toBeGreaterThan(0)
  })
})
