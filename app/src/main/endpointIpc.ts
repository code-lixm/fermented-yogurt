import { ipcMain, safeStorage } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  FileSiteConfigStore,
  SiteRegistry,
  testSite,
  type Fetch,
  type SecretStore,
  type SiteConfig,
  type SiteSecret,
} from '@fermented-yogurt/core'
import type { EndpointConfig, EndpointInput, EndpointState } from '../shared/types'

/**
 * The secrets of the endpoints: a WebDAV password, an S3 secret key. They never go into the settings file and
 * never come back to the window; the disk only ever holds them encrypted with the system's own key store
 * (Electron's safeStorage), and when the system has no key store the secret is simply not kept.
 */
class SafeSecrets implements SecretStore {
  constructor(private file: string) {}

  private async all(): Promise<Record<string, SiteSecret>> {
    try {
      const raw = await readFile(this.file, 'utf8')
      const buf = Buffer.from(raw, 'base64')
      if (!safeStorage.isEncryptionAvailable()) return {}
      return JSON.parse(safeStorage.decryptString(buf)) as Record<string, SiteSecret>
    } catch {
      return {}
    }
  }

  async read(id: string): Promise<SiteSecret | undefined> {
    return (await this.all())[id]
  }

  async write(id: string, secret: SiteSecret): Promise<void> {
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

/** What an endpoint says about itself, without its secret. */
const asConfig = (site: SiteConfig): EndpointConfig => ({
  id: site.id,
  kind: site.kind,
  label: site.label,
  target: site.target,
  username: site.username,
  bucket: site.bucket,
  region: site.region,
  pathStyle: site.pathStyle,
  createdAt: site.createdAt,
})

/** The secret of an endpoint, from what the window sent. */
const asSecret = (input: EndpointInput): SiteSecret => ({
  password: input.password,
  secretKey: input.secretKey,
  sessionToken: input.sessionToken,
})

/** What the window sent, checked: an endpoint without a place to write to is no endpoint. */
const checkInput = (input: EndpointInput): string | undefined => {
  if (!input || typeof input !== 'object') return 'bad input'
  if (input.kind !== 'local' && input.kind !== 'webdav' && input.kind !== 's3') return 'bad kind'
  // every field is checked before it is used: the window must never be able to make the main process throw
  if (typeof input.target !== 'string' || !input.target.trim()) return 'missing target'
  if (input.label !== undefined && typeof input.label !== 'string') return 'bad label'
  if (input.username !== undefined && typeof input.username !== 'string') return 'bad user name'
  if (input.bucket !== undefined && typeof input.bucket !== 'string') return 'bad bucket'
  if (input.region !== undefined && typeof input.region !== 'string') return 'bad region'
  if (input.pathStyle !== undefined && typeof input.pathStyle !== 'boolean') return 'bad addressing'
  if (input.password !== undefined && typeof input.password !== 'string') return 'bad password'
  if (input.secretKey !== undefined && typeof input.secretKey !== 'string') return 'bad secret'
  if (input.sessionToken !== undefined && typeof input.sessionToken !== 'string') return 'bad token'
  if (input.kind === 's3' && !input.bucket?.trim()) return 'missing bucket'
  return undefined
}

/**
 * Settings → Storage: the endpoints the meetings are copied to. A folder on this computer, a WebDAV server
 * (Nextcloud and the like) or an S3 bucket. The endpoint is a copy, never the only place a meeting lives.
 */
export function hookEndpoints(d: { dir: string; fetch?: Fetch }) {
  const registry = new SiteRegistry(
    new FileSiteConfigStore(join(d.dir, 'endpoints.json')),
    new SafeSecrets(join(d.dir, 'endpoints.secrets.json')),
  )

  const state = async (): Promise<EndpointState> => {
    const s = await registry.state()
    return { sites: s.sites.map(asConfig), activeId: s.activeId }
  }

  ipcMain.handle('endpoints:list', () => state())

  ipcMain.handle('endpoints:add', async (_e, input: EndpointInput) => {
    const problem = checkInput(input)
    if (problem) return { ok: false, error: problem }
    try {
      const site = await registry.add(
        {
          kind: input.kind,
          label: input.label?.trim() || input.target.trim(),
          target: input.target.trim(),
          username: input.username?.trim() || undefined,
          bucket: input.bucket?.trim() || undefined,
          region: input.region?.trim() || undefined,
          pathStyle: input.pathStyle ?? true,
        },
        asSecret(input),
      )
      return { ok: true as const, ...(await state()), id: site.id }
    } catch (error) {
      console.error('endpoint add failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  ipcMain.handle('endpoints:update', async (_e, id: string, input: EndpointInput) => {
    const problem = checkInput(input)
    if (problem) return { ok: false, error: problem }
    try {
      await registry.update(
        id,
        {
          kind: input.kind,
          label: input.label?.trim() || input.target.trim(),
          target: input.target.trim(),
          username: input.username?.trim() || undefined,
          bucket: input.bucket?.trim() || undefined,
          region: input.region?.trim() || undefined,
          pathStyle: input.pathStyle ?? true,
        },
        asSecret(input),
      )
      return { ok: true as const, ...(await state()) }
    } catch (error) {
      console.error('endpoint update failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  ipcMain.handle('endpoints:remove', async (_e, id: string) => {
    try {
      await registry.remove(id)
      return { ok: true as const, ...(await state()) }
    } catch (error) {
      console.error('endpoint remove failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  ipcMain.handle('endpoints:activate', async (_e, id: string) => {
    try {
      await registry.activate(id)
      return { ok: true as const, ...(await state()) }
    } catch (error) {
      console.error('endpoint activate failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  ipcMain.handle('endpoints:test', async (_e, id: string) => {
    try {
      const site = await registry.get(id)
      if (!site) return { ok: false as const, error: 'not found' }
      const secret = await registry.secret(id)
      const result = await testSite(site, secret, { fetch: d.fetch })
      return result.ok ? { ok: true as const, files: result.files } : { ok: false as const, error: result.error }
    } catch (error) {
      console.error('endpoint test failed', error)
      return { ok: false as const, error: 'failed' }
    }
  })

  /** the endpoint the sync engine writes to, with its secret */
  const active = async () => {
    const site = await registry.active()
    if (!site) return undefined
    return { site, secret: await registry.secret(site.id) }
  }

  return { registry, active }
}
