import { readFile, writeFile } from 'node:fs/promises'
import {
  ProviderRouter,
  openAiProvider,
  type Fetch,
  type Provider,
  type ProviderCapability,
  type ProviderConfig as CoreProviderConfig,
} from '@fermented-yogurt/core'

/**
 * The model servers the user picked: what the app writes down, and the router that decides where a piece of work
 * goes. The settings file holds the addresses; the key never goes into it (the secret store keeps it, encrypted).
 *
 * Only text can go online for now. A transcript that leaves the device is a different thing to switch on, and
 * embeddings cannot move at all: the library's vectors belong to the model that made them, so a different model
 * would make the search wrong rather than private.
 */

export type ProviderFile = {
  providers: CoreProviderConfig[]
  /** the provider the user picked for a capability; nothing means the local one */
  prefer: Partial<Record<ProviderCapability, string>>
}

export type ProviderSecret = { apiKey?: string }

/** The capabilities the settings page offers today. */
export const OFFERED: readonly ProviderCapability[] = ['chat']

/** What the window may see of a provider: the address, never the key. */
export type ProviderView = {
  id: string
  label: string
  baseUrl: string
  model?: string
  capabilities: ProviderCapability[]
  createdAt: number
  /** whether this provider is the one text goes to */
  inUse: boolean
}

export type ProviderState = {
  providers: ProviderView[]
  /** where text goes now: the local model, or a server the user picked */
  textGoesOnline: boolean
  textProvider: string
}

const empty = (): ProviderFile => ({ providers: [], prefer: {} })

/** A new id for a provider: short, so it reads in a file. */
const newId = (): string => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** What the window sent, checked: a server without an address is no server. */
export const checkInput = (input: { label?: string; baseUrl?: string; model?: string; capabilities?: ProviderCapability[] }): string | undefined => {
  if (!input || typeof input !== 'object') return 'bad input'
  // every field is checked before it is used: the window must never be able to make the main process throw
  if (typeof input.baseUrl !== 'string' || !input.baseUrl.trim()) return 'missing address'
  if (!/^https?:\/\//i.test(input.baseUrl.trim())) return 'bad address'
  if (input.label !== undefined && typeof input.label !== 'string') return 'bad label'
  if (input.model !== undefined && typeof input.model !== 'string') return 'bad model'
  const capabilities = input.capabilities ?? [...OFFERED]
  if (!Array.isArray(capabilities) || !capabilities.length) return 'no capability'
  if (capabilities.some((c) => !OFFERED.includes(c))) return 'bad capability'
  return undefined
}

/** The providers the settings file holds, read from the disk. A file that is not there yet is no providers. */
export class ProviderStore {
  constructor(private file: string) {}

  async read(): Promise<ProviderFile> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as ProviderFile
      return { providers: Array.isArray(raw.providers) ? raw.providers : [], prefer: raw.prefer ?? {} }
    } catch {
      return empty()
    }
  }

  async write(file: ProviderFile): Promise<void> {
    await writeFile(this.file, JSON.stringify(file, null, 2))
  }

  /** A provider added, or an old one changed. The key is kept apart: it lives in the secret store. */
  async save(input: { id?: string; label?: string; baseUrl?: string; model?: string; capabilities?: ProviderCapability[] }): Promise<CoreProviderConfig> {
    const file = await this.read()
    const id = input.id ?? newId()
    const config: CoreProviderConfig = {
      id,
      label: input.label?.trim() || input.baseUrl!.trim(),
      origin: 'online',
      baseUrl: input.baseUrl!.trim(),
      model: input.model?.trim() || undefined,
      secretId: id,
      capabilities: input.capabilities ?? [...OFFERED],
      createdAt: Date.now(),
    }
    const at = file.providers.findIndex((p) => p.id === config.id)
    if (at < 0) file.providers.push(config)
    else file.providers[at] = { ...file.providers[at], ...config, createdAt: file.providers[at].createdAt }
    await this.write(file)
    return config
  }

  async remove(id: string): Promise<void> {
    const file = await this.read()
    file.providers = file.providers.filter((p) => p.id !== id)
    for (const [capability, providerId] of Object.entries(file.prefer)) if (providerId === id) delete file.prefer[capability as ProviderCapability]
    await this.write(file)
  }

  /** The provider the user picked for a capability; nothing means the local one. */
  async prefer(capability: ProviderCapability, providerId: string | undefined): Promise<void> {
    const file = await this.read()
    if (providerId) file.prefer[capability] = providerId
    else delete file.prefer[capability]
    await this.write(file)
  }
}

/**
 * The router the app works with: the local model, every server the user added, and the choice per capability.
 * A provider without a key still works (a server on this computer, or one that does not ask for one).
 */
export const buildRouter = (file: ProviderFile, secrets: Record<string, ProviderSecret | undefined>, options: { fetch?: Fetch } = {}): ProviderRouter => {
  const router = new ProviderRouter()
  for (const config of file.providers) {
    if (config.origin !== 'online' || !config.baseUrl) continue
    router.add(
      openAiProvider({
        id: config.id,
        label: config.label,
        baseUrl: config.baseUrl,
        apiKey: secrets[config.id]?.apiKey ?? '',
        model: config.model,
        capabilities: config.capabilities,
        fetch: options.fetch,
      }),
    )
  }
  for (const [capability, providerId] of Object.entries(file.prefer)) router.prefer(capability as ProviderCapability, providerId)
  return router
}

/** The local provider goes in the router too, so that text stays on the device unless the user says otherwise. */
export const addLocal = (router: ProviderRouter, provider: Provider): ProviderRouter => router.add(provider)

/** What the window sees: the providers without their keys, and where text goes now. */
export const view = (file: ProviderFile, router: ProviderRouter): ProviderState => {
  const text = router.pick('chat')
  return {
    providers: file.providers.map((p) => ({
      id: p.id,
      label: p.label,
      baseUrl: p.baseUrl ?? '',
      model: p.model,
      capabilities: p.capabilities,
      createdAt: p.createdAt ?? 0,
      inUse: text?.id === p.id,
    })),
    textGoesOnline: text?.origin === 'online',
    textProvider: text?.origin === 'online' ? text.label : 'On this computer',
  }
}
