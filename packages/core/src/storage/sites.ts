import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { localSink } from './local'
import { s3Sink } from './s3'
import { sitePath, type Fetch, type StorageSink } from './types'
import { webDavSink } from './webdav'

/** What kind of endpoint this is. The words the settings page uses. */
export type SiteKind = 'local' | 'webdav' | 's3'

/** Everything about a site that is safe to keep in a plain file. */
export type SiteConfig = {
  id: string
  kind: SiteKind
  /** what the user calls this site */
  label: string
  /** local: the folder; webdav: the base URL; s3: the endpoint */
  target: string
  /** webdav: the user name; s3: the access key id */
  username?: string
  /** s3: the bucket */
  bucket?: string
  /** s3: the region */
  region?: string
  /** s3: path-style addressing, the way MinIO and B2 want it */
  pathStyle?: boolean
  createdAt: number
}

/** The parts of a site that are secret. They never go into the settings file. */
export type SiteSecret = {
  /** webdav: the password */
  password?: string
  /** s3: the secret key */
  secretKey?: string
  /** s3: a temporary session token */
  sessionToken?: string
}

/** The sites the user has, and the one that is in use. */
export type SiteState = {
  sites: SiteConfig[]
  activeId?: string
}

/** Where the sites are written down. */
export type SiteConfigStore = {
  read(): Promise<SiteState>
  write(state: SiteState): Promise<void>
}

/** Where the secrets are kept. The app encrypts them with the system's keychain; the core only asks for them. */
export type SecretStore = {
  read(id: string): Promise<SiteSecret | undefined>
  write(id: string, secret: SiteSecret): Promise<void>
  remove(id: string): Promise<void>
}

/** The sink of a site, with the secret it needs. */
export function openSink(site: SiteConfig, secret?: SiteSecret, options: { fetch?: Fetch } = {}): StorageSink {
  switch (site.kind) {
    case 'local':
      return localSink(site.target)
    case 'webdav':
      return webDavSink({
        url: site.target,
        username: site.username,
        password: secret?.password,
        fetch: options.fetch,
      })
    case 's3':
      return s3Sink({
        endpoint: site.target,
        region: site.region ?? 'us-east-1',
        bucket: site.bucket ?? '',
        accessKey: site.username ?? '',
        secretKey: secret?.secretKey ?? '',
        sessionToken: secret?.sessionToken,
        pathStyle: site.pathStyle ?? true,
        fetch: options.fetch,
      })
  }
}

/** What a site needs before it can be used. */
export function validateSite(site: Pick<SiteConfig, 'kind' | 'target' | 'bucket'>): string | undefined {
  if (!site.target.trim()) return 'the site needs an address'
  if (site.kind === 's3' && !site.bucket?.trim()) return 'the bucket needs a name'
  if (site.kind === 'webdav' && !/^https?:\/\//i.test(site.target)) return 'the address has to start with http:// or https://'
  return undefined
}

/**
 * Checks that a site answers: it lists the folder the app writes to. A site that is empty still answers; a site
 * that refuses, is unreachable or has the wrong credentials does not.
 */
export async function testSite(
  site: SiteConfig,
  secret?: SiteSecret,
  options: { fetch?: Fetch } = {},
): Promise<{ ok: true; files: number } | { ok: false; error: string }> {
  const problem = validateSite(site)
  if (problem) return { ok: false, error: problem }
  try {
    const files = await openSink(site, secret, options).list(sitePath())
    return { ok: true, files: files.length }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The sites of this device. The registry is the one place that knows how a site becomes a sink, so the app, the
 * hub and the tests all open sites the same way.
 */
export class SiteRegistry {
  constructor(
    private readonly config: SiteConfigStore,
    private readonly secrets: SecretStore,
  ) {}

  async state(): Promise<SiteState> {
    const state = await this.config.read()
    return { sites: state.sites ?? [], activeId: state.activeId }
  }

  async list(): Promise<SiteConfig[]> {
    return (await this.state()).sites
  }

  async add(input: Omit<SiteConfig, 'id' | 'createdAt'>, secret?: SiteSecret): Promise<SiteConfig> {
    const problem = validateSite(input)
    if (problem) throw new Error(problem)
    const state = await this.state()
    const site: SiteConfig = { ...input, id: randomUUID(), createdAt: Date.now() }
    const sites = [...state.sites, site]
    await this.config.write({ sites, activeId: state.activeId ?? site.id })
    if (secret) await this.secrets.write(site.id, secret)
    return site
  }

  async update(id: string, patch: Partial<SiteConfig>, secret?: SiteSecret): Promise<SiteConfig> {
    const state = await this.state()
    const index = state.sites.findIndex((site) => site.id === id)
    if (index < 0) throw new Error('no such site')
    const site: SiteConfig = { ...state.sites[index], ...patch, id }
    const problem = validateSite(site)
    if (problem) throw new Error(problem)
    const sites = [...state.sites]
    sites[index] = site
    await this.config.write({ sites, activeId: state.activeId })
    if (secret) await this.secrets.write(id, secret)
    return site
  }

  async remove(id: string): Promise<void> {
    const state = await this.state()
    const sites = state.sites.filter((site) => site.id !== id)
    const activeId = state.activeId === id ? undefined : state.activeId
    await this.config.write({ sites, activeId })
    await this.secrets.remove(id)
  }

  /** The site the app writes to. */
  async activate(id: string): Promise<SiteConfig> {
    const state = await this.state()
    const site = state.sites.find((row) => row.id === id)
    if (!site) throw new Error('no such site')
    await this.config.write({ sites: state.sites, activeId: id })
    return site
  }

  async active(): Promise<SiteConfig | undefined> {
    const state = await this.state()
    return state.sites.find((site) => site.id === state.activeId)
  }

  /** One site by its id. */
  async get(id: string): Promise<SiteConfig | undefined> {
    return (await this.state()).sites.find((site) => site.id === id)
  }

  /** The secret of a site. */
  async secret(id: string): Promise<SiteSecret | undefined> {
    return this.secrets.read(id)
  }

  /** The sink of the site in use, with its secret. */
  async activeSink(options: { fetch?: Fetch } = {}): Promise<{ site: SiteConfig; sink: StorageSink } | undefined> {
    const site = await this.active()
    if (!site) return undefined
    const secret = await this.secrets.read(site.id)
    return { site, sink: openSink(site, secret, options) }
  }
}

/** The sites in a plain JSON file. The app points this at the profile folder. */
export class FileSiteConfigStore implements SiteConfigStore {
  constructor(private readonly file: string) {}

  async read(): Promise<SiteState> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as SiteState
      return { sites: raw.sites ?? [], activeId: raw.activeId }
    } catch {
      return { sites: [] }
    }
  }

  async write(state: SiteState): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, `${JSON.stringify(state, null, 2)}\n`)
  }
}

/** The sites in memory. For the tests and for a hub that is told its site on the command line. */
export class MemorySiteConfigStore implements SiteConfigStore {
  private state: SiteState = { sites: [] }

  constructor(state: SiteState = { sites: [] }) {
    this.state = state
  }

  async read(): Promise<SiteState> {
    return { sites: [...this.state.sites], activeId: this.state.activeId }
  }

  async write(state: SiteState): Promise<void> {
    this.state = { sites: [...state.sites], activeId: state.activeId }
  }
}

/** The secrets in memory. The app uses the system's keychain instead. */
export class MemorySecretStore implements SecretStore {
  private readonly secrets = new Map<string, SiteSecret>()

  async read(id: string): Promise<SiteSecret | undefined> {
    return this.secrets.get(id)
  }

  async write(id: string, secret: SiteSecret): Promise<void> {
    this.secrets.set(id, secret)
  }

  async remove(id: string): Promise<void> {
    this.secrets.delete(id)
  }
}
