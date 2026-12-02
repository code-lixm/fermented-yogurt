import { readFile } from 'node:fs/promises'
import { asBody, StorageError, type Fetch, type Payload, type StorageSink } from './types'

export type WebDavOptions = {
  /** the address of the folder on the server: https://cloud.example.com/remote.php/dav/files/user */
  url: string
  username?: string
  password?: string
  fetch?: Fetch
}

const PROPFIND_BODY = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>'

const encodePath = (path: string): string => path.split('/').filter(Boolean).map(encodeURIComponent).join('/')

/**
 * A WebDAV server: Nextcloud, ownCloud, Nutstore. Fermented Yogurt writes into one folder of the account and reads the
 * folders it made.
 */
export function webDavSink(options: WebDavOptions): StorageSink {
  const request = options.fetch ?? (fetch as Fetch)
  const base = options.url.replace(/\/+$/, '')
  const basePath = new URL(base).pathname.replace(/\/+$/, '')

  const auth = (): Record<string, string> => {
    if (!options.username) return {}
    const token = Buffer.from(`${options.username}:${options.password ?? ''}`, 'utf8').toString('base64')
    return { authorization: `Basic ${token}` }
  }

  const address = (path: string, dir = false): string => {
    const encoded = encodePath(path)
    return `${base}/${encoded}${dir && encoded ? '/' : ''}`
  }

  const fail = (status: number, body: string): never => {
    if (status === 404) throw new StorageError('notFound', 'the site has no such file')
    if (status === 401 || status === 403) throw new StorageError('denied', 'the site refused the credentials')
    throw new StorageError('network', `the site answered ${status}: ${body.slice(0, 200)}`)
  }

  /** a site path from the address the server sent back */
  const toPath = (href: string): string | null => {
    let path = href
    const absolute = /^https?:\/\/[^/]+(\/.*)?$/i.exec(href)
    if (absolute) path = absolute[1] ?? '/'
    let decoded = path
    try {
      decoded = decodeURIComponent(path)
    } catch {
      /* the server sent something odd: keep it as it is */
    }
    if (basePath && !decoded.startsWith(basePath)) return null
    const relative = basePath ? decoded.slice(basePath.length) : decoded
    return relative.replace(/^\/+/, '').replace(/\/+$/, '')
  }

  /** the entries of one folder: its name and whether it is a folder */
  const listDir = async (path: string): Promise<Array<{ path: string; dir: boolean }>> => {
    const res = await request(address(path, true), {
      method: 'PROPFIND',
      headers: { ...auth(), depth: '1', 'content-type': 'application/xml; charset=utf-8' },
      body: PROPFIND_BODY,
    })
    if (res.status === 404) return []
    if (!res.ok) fail(res.status, await res.text().catch(() => ''))
    const xml = await res.text()
    const out: Array<{ path: string; dir: boolean }> = []
    for (const block of xml.split(/<(?:\w+:)?response[\s>]/).slice(1)) {
      const href = /<(?:\w+:)?href[^>]*>([^<]*)<\/(?:\w+:)?href>/.exec(block)?.[1]
      if (!href) continue
      const child = toPath(href)
      if (child == null || !child) continue
      const dir = /<(?:\w+:)?collection\s*\/>/.test(block)
      out.push({ path: child, dir })
    }
    return out
  }

  /** the folders a file needs before it can be written */
  const makeDirs = async (path: string): Promise<void> => {
    const parts = path.split('/').filter(Boolean)
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/')
      const res = await request(address(folder, true), { method: 'MKCOL', headers: auth() })
      // 405 means it is already there, 301 that it is somewhere else: both are fine
      if (res.ok || res.status === 405 || res.status === 301) continue
      fail(res.status, await res.text().catch(() => ''))
    }
  }

  return {
    kind: 'webdav',
    async put(path: string, payload: Payload) {
      await makeDirs(path)
      const bytes = 'bytes' in payload ? payload.bytes : new Uint8Array(await readFile(payload.file))
      const res = await request(address(path), {
        method: 'PUT',
        headers: { ...auth(), 'content-type': 'application/octet-stream', 'content-length': String(bytes.byteLength) },
        body: asBody(bytes),
      })
      if (!res.ok) fail(res.status, await res.text().catch(() => ''))
    },
    async get(path: string) {
      const res = await request(address(path), { method: 'GET', headers: auth() })
      if (!res.ok) fail(res.status, await res.text().catch(() => ''))
      return new Uint8Array(await res.arrayBuffer())
    },
    async head(path: string) {
      const res = await request(address(path), { method: 'GET', headers: { ...auth(), range: 'bytes=0-0' } })
      if (res.status === 404) return null
      if (!res.ok && res.status !== 206) fail(res.status, await res.text().catch(() => ''))
      // the server answers with the whole size in the range: 'bytes 0-0/1234'
      const total = /\/(\d+)\s*$/.exec(res.headers.get('content-range') ?? '')?.[1]
      if (total) return { size: Number(total) }
      return { size: Number(res.headers.get('content-length') ?? 0) }
    },
    async remove(path: string) {
      const res = await request(address(path), { method: 'DELETE', headers: auth() })
      if (res.status === 404) return
      if (!res.ok) fail(res.status, await res.text().catch(() => ''))
    },
    async list(prefix: string) {
      const files: string[] = []
      const walk = async (path: string): Promise<void> => {
        for (const entry of await listDir(path)) {
          if (entry.path === path.replace(/\/+$/, '')) continue
          if (entry.dir) await walk(entry.path)
          else files.push(entry.path)
        }
      }
      await walk(prefix.replace(/\/+$/, ''))
      return files.sort()
    },
  }
}
