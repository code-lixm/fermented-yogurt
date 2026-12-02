import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProviderRouter } from '@fermented-yogurt/core'
import { ProviderStore, buildRouter, checkInput, view } from '../src/main/providerStore'

const temp = () => mkdtempSync(join(tmpdir(), 'fermented-yogurt-providers-'))

describe('the model servers the person picked', () => {
  it('keeps what was added, even after the app starts again', async () => {
    const dir = temp()
    const store = new ProviderStore(join(dir, 'providers.json'))
    const saved = await store.save({ label: 'My server', baseUrl: 'https://models.example.com/v1', model: 'a-model' })
    expect(saved.origin).toBe('online')
    expect(saved.capabilities).toEqual(['chat'])

    const again = new ProviderStore(join(dir, 'providers.json'))
    const file = await again.read()
    expect(file.providers).toHaveLength(1)
    expect(file.providers[0].label).toBe('My server')
    expect(file.providers[0].baseUrl).toBe('https://models.example.com/v1')
  })

  it('text stays on this computer until a server is picked', async () => {
    const dir = temp()
    const store = new ProviderStore(join(dir, 'providers.json'))
    const config = await store.save({ label: 'My server', baseUrl: 'https://models.example.com/v1' })
    const router = new ProviderRouter()
    router.add({ id: 'local', label: 'On this computer', origin: 'local', capabilities: ['chat'], chat: async () => ({ text: 'local' }) })
    router.add({ id: config.id, label: config.label, origin: 'online', capabilities: ['chat'], chat: async () => ({ text: 'online' }) })

    expect(router.pick('chat')?.origin).toBe('local')
    expect(view(await store.read(), router).textGoesOnline).toBe(false)

    await store.prefer('chat', config.id)
    router.prefer('chat', config.id)
    expect(router.pick('chat')?.origin).toBe('online')
    const state = view(await store.read(), router)
    expect(state.textGoesOnline).toBe(true)
    expect(state.providers[0].inUse).toBe(true)

    // and back to the model on this computer
    await store.prefer('chat', undefined)
    router.prefer('chat', undefined)
    expect(view(await store.read(), router).textGoesOnline).toBe(false)
  })

  it('a server that is gone is not picked any more', async () => {
    const dir = temp()
    const store = new ProviderStore(join(dir, 'providers.json'))
    const config = await store.save({ label: 'My server', baseUrl: 'https://models.example.com/v1' })
    await store.prefer('chat', config.id)
    await store.remove(config.id)
    const file = await store.read()
    expect(file.providers).toHaveLength(0)
    expect(file.prefer.chat).toBeUndefined()
  })

  it('refuses an address that is not a server', () => {
    expect(checkInput({ label: 'x', baseUrl: '' })).toBe('missing address')
    expect(checkInput({ label: 'x', baseUrl: 'models.example.com' })).toBe('bad address')
    expect(checkInput({ label: 'x', baseUrl: 'https://models.example.com/v1' })).toBeUndefined()
  })

  it('puts the servers of the settings file into the router', async () => {
    const dir = temp()
    const store = new ProviderStore(join(dir, 'providers.json'))
    await store.save({ label: 'My server', baseUrl: 'https://models.example.com/v1' })
    const file = await store.read()
    const router = buildRouter(file, {})
    expect(router.list()).toHaveLength(1)
    expect(router.list()[0].origin).toBe('online')
  })
})
