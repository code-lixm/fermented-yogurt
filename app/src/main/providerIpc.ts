import { ipcMain, safeStorage } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Fetch, ProviderCapability, ProviderRouter } from '@fermented-yogurt/core'
import type { ProviderInput, ProviderState } from '../shared/types'
import { ProviderStore, buildRouter, checkInput, view, type ProviderSecret } from './providerStore'

/**
 * The model servers the user picked: the settings page writes them down, and the app asks the router where the
 * work goes. The key never goes into the settings file: the disk only holds it encrypted with the system's own key
 * store (Electron's safeStorage), and when the system has no key store the key is simply not kept.
 */
class SafeProviderSecrets {
  constructor(private file: string) {}

  async all(): Promise<Record<string, ProviderSecret>> {
    try {
      const raw = await readFile(this.file, 'utf8')
      if (!safeStorage.isEncryptionAvailable()) return {}
      return JSON.parse(safeStorage.decryptString(Buffer.from(raw, 'base64'))) as Record<string, ProviderSecret>
    } catch {
      return {}
    }
  }

  async read(id: string): Promise<ProviderSecret | undefined> {
    return (await this.all())[id]
  }

  async write(id: string, secret: ProviderSecret): Promise<void> {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('this system cannot keep secrets')
    const all = await this.all()
    all[id] = secret
    await writeFile(this.file, safeStorage.encryptString(JSON.stringify(all)).toString('base64'))
  }

  async remove(id: string): Promise<void> {
    const all = await this.all()
    if (!(id in all)) return
    delete all[id]
    if (!safeStorage.isEncryptionAvailable()) return
    await writeFile(this.file, safeStorage.encryptString(JSON.stringify(all)).toString('base64'))
  }
}

/**
 * Settings → the router: which model answers, and which server the user picked for it. The local model stays in
 * the router (the app put it there), so text only leaves the computer when the user picked a server for it.
 */
export function hookProviders(d: { dir: string; router: ProviderRouter; fetch?: Fetch }) {
  const store = new ProviderStore(join(d.dir, 'providers.json'))
  const secrets = new SafeProviderSecrets(join(d.dir, 'providers.secrets.json'))

  /** the providers the user added, without their keys, and where text goes now */
  const state = async (): Promise<ProviderState> => {
    const file = await store.read()
    return view(file, d.router)
  }

  /** put the file into the router: the servers the user added, and the choice per capability */
  const refresh = async (): Promise<void> => {
    const file = await store.read()
    const keys = await secrets.all()
    for (const provider of d.router.list()) if (provider.id !== 'local') d.router.remove(provider.id)
    const online = buildRouter(file, keys, { fetch: d.fetch })
    for (const provider of online.list()) d.router.add(provider)
    for (const [capability, providerId] of Object.entries(file.prefer)) d.router.prefer(capability as ProviderCapability, providerId)
  }

  ipcMain.handle('providers:list', () => state())

  ipcMain.handle('providers:save', async (_e, input: ProviderInput) => {
    const problem = checkInput(input)
    if (problem) return { ok: false as const, error: problem }
    if (input.apiKey !== undefined && typeof input.apiKey !== 'string') return { ok: false as const, error: 'bad key' }
    try {
      const config = await store.save(input)
      if (input.apiKey) await secrets.write(config.id, { apiKey: input.apiKey })
      await refresh()
      return { ok: true as const, ...(await state()) }
    } catch (error) {
      console.error('provider save failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  ipcMain.handle('providers:remove', async (_e, id: string) => {
    try {
      await store.remove(id)
      await secrets.remove(id)
      await refresh()
      return { ok: true as const, ...(await state()) }
    } catch (error) {
      console.error('provider remove failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  ipcMain.handle('providers:prefer', async (_e, capability: ProviderCapability, providerId: string | undefined) => {
    try {
      await store.prefer(capability, providerId)
      await refresh()
      return { ok: true as const, ...(await state()) }
    } catch (error) {
      console.error('provider prefer failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  /** ask the server a small question: does it answer, and with the key the user gave? */
  ipcMain.handle('providers:test', async (_e, id: string) => {
    try {
      const provider = d.router.get(id)
      if (!provider?.chat) return { ok: false as const, error: 'not found' }
      const answer = await provider.chat({ messages: [{ role: 'user', content: 'ping' }] })
      return { ok: true as const, answer: answer.text.slice(0, 200) }
    } catch (error) {
      console.error('provider test failed', error)
      return { ok: false as const, error: error instanceof Error ? error.message : 'failed' }
    }
  })

  return { store, secrets, refresh }
}
