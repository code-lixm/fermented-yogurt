import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { safeParts, splitPath } from '../storage/types'

/**
 * A WebDAV server over a folder: the endpoint of a container.
 *
 * The app can write to it like any other WebDAV site (Nextcloud, ownCloud), and so can any other program that
 * speaks WebDAV. It is deliberately small: the methods the app's own client uses, and nothing else.
 */

export type WebDavServerOptions = {
  /** the folder the files live in */
  root: string
  /** the name and the password; without them, everyone who reaches the port may read and write */
  username?: string
  password?: string
  /** the path every folder hangs under, e.g. '/dav' */
  basePath?: string
  /** the address to listen on; the default is every address, so the container is reachable */
  host?: string
  /** the port to listen on; 0 asks the system for one */
  port?: number
}

export type WebDavServer = {
  server: Server
  /** the port it listens on */
  port: number
  /** the address a client writes to */
  baseUrl: string
  close(): Promise<void>
}

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The path of a file in a request, as a site path. Nothing that wants to leave the folder gets through. */
export const sitePathOf = (url: string, basePath: string): string | null => {
  const raw = url.split('?')[0] ?? ''
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (basePath && !decoded.startsWith(basePath)) return null
  const relative = basePath ? decoded.slice(basePath.length) : decoded
  const path = relative.replace(/^\/+/, '')
  if (!path) return ''
  return safeParts(path)?.join('/') ?? null
}

const readBody = async (request: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

export async function createWebDavServer(options: WebDavServerOptions): Promise<WebDavServer> {
  const basePath = (options.basePath ?? '/dav').replace(/\/+$/, '')
  const host = options.host ?? '0.0.0.0'

  const fileOf = (sitePath: string): string => join(options.root, ...splitPath(sitePath))

  const authorized = (request: IncomingMessage): boolean => {
    if (!options.username) return true
    const header = request.headers.authorization ?? ''
    if (!header.startsWith('Basic ')) return false
    const [name, ...rest] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':')
    return name === options.username && rest.join(':') === (options.password ?? '')
  }

  const hrefOf = (sitePath: string, dir: boolean): string => {
    const encoded = splitPath(sitePath).map(encodeURIComponent).join('/')
    if (!encoded) return `${basePath}/`
    const path = `${basePath}/${encoded}`
    return dir ? `${path}/` : path
  }

  const responseXml = (entries: Array<{ path: string; dir: boolean; size: number }>): string => {
    const blocks = entries.map(entry => [
      '  <D:response>',
      `    <D:href>${escapeXml(hrefOf(entry.path, entry.dir))}</D:href>`,
      '    <D:propstat>',
      '      <D:prop>',
      entry.dir ? '        <D:resourcetype><D:collection/></D:resourcetype>' : '        <D:resourcetype/>',
      `        <D:getcontentlength>${entry.size}</D:getcontentlength>`,
      '      </D:prop>',
      '      <D:status>HTTP/1.1 200 OK</D:status>',
      '    </D:propstat>',
      '  </D:response>',
    ].join('\n')).join('\n')
    return `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">\n${blocks}\n</D:multistatus>`
  }

  const server = createServer((request, response) => {
    void (async () => {
      const method = (request.method ?? 'GET').toUpperCase()
      if (!authorized(request)) {
        response.writeHead(401, { 'www-authenticate': 'Basic realm="Fermented Yogurt"' })
        response.end('no')
        return
      }
      if (method === 'OPTIONS') {
        response.writeHead(200, { dav: '1,2', allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, MKCOL', 'content-length': '0' })
        response.end()
        return
      }
      const sitePath = sitePathOf(request.url ?? '/', basePath)
      if (sitePath === null) {
        response.writeHead(400, { 'content-type': 'text/plain' })
        response.end('bad path')
        return
      }

      if (method === 'PROPFIND') {
        await readBody(request).catch(() => Buffer.alloc(0))
        const depth = String(request.headers.depth ?? '1')
        const entries: Array<{ path: string; dir: boolean; size: number }> = []
        if (!sitePath) {
          entries.push({ path: '', dir: true, size: 0 })
        } else {
          const target = fileOf(sitePath)
          let info
          try {
            info = await stat(target)
          } catch {
            response.writeHead(404, { 'content-type': 'text/plain' })
            response.end('no such thing')
            return
          }
          entries.push({ path: sitePath, dir: info.isDirectory(), size: info.size })
          if (info.isDirectory() && depth !== '0') {
            for (const name of (await readdir(target)).sort()) {
              const child = join(target, name)
              const childInfo = await stat(child).catch(() => undefined)
              if (!childInfo) continue
              entries.push({ path: `${sitePath}/${name}`, dir: childInfo.isDirectory(), size: childInfo.size })
            }
          }
        }
        const body = responseXml(entries)
        response.writeHead(207, { 'content-type': 'application/xml; charset=utf-8', 'content-length': Buffer.byteLength(body) })
        response.end(body)
        return
      }

      if (method === 'MKCOL') {
        if (!sitePath) {
          response.writeHead(405, { 'content-length': '0' })
          response.end()
          return
        }
        const target = fileOf(sitePath)
        if (await stat(target).then(() => true).catch(() => false)) {
          response.writeHead(405, { 'content-length': '0' })
          response.end()
          return
        }
        const parent = join(options.root, ...splitPath(sitePath).slice(0, -1))
        if (splitPath(sitePath).length > 1 && !(await stat(parent).then(() => true).catch(() => false))) {
          response.writeHead(409, { 'content-length': '0' })
          response.end()
          return
        }
        await mkdir(target, { recursive: true })
        response.writeHead(201, { 'content-length': '0' })
        response.end()
        return
      }

      if (method === 'PUT') {
        if (!sitePath) {
          response.writeHead(405, { 'content-length': '0' })
          response.end()
          return
        }
        const bytes = await readBody(request)
        const target = fileOf(sitePath)
        await mkdir(join(target, '..'), { recursive: true })
        await writeFile(target, bytes)
        response.writeHead(201, { 'content-length': '0' })
        response.end()
        return
      }

      if (method === 'GET' || method === 'HEAD') {
        if (!sitePath) {
          response.writeHead(404, { 'content-length': '0' })
          response.end()
          return
        }
        const target = fileOf(sitePath)
        let bytes: Buffer
        try {
          bytes = await readFile(target)
        } catch {
          response.writeHead(404, { 'content-length': '0' })
          response.end()
          return
        }
        const range = /bytes=(\d+)-(\d*)/.exec(String(request.headers.range ?? ''))
        if (range) {
          const from = Number(range[1])
          const to = range[2] ? Number(range[2]) : bytes.length - 1
          const slice = bytes.subarray(from, Math.min(to + 1, bytes.length))
          response.writeHead(206, {
            'content-type': 'application/octet-stream',
            'content-length': String(slice.length),
            'content-range': `bytes ${from}-${from + slice.length - 1}/${bytes.length}`,
          })
          response.end(method === 'HEAD' ? undefined : slice)
          return
        }
        response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) })
        response.end(method === 'HEAD' ? undefined : bytes)
        return
      }

      if (method === 'DELETE') {
        if (!sitePath) {
          response.writeHead(405, { 'content-length': '0' })
          response.end()
          return
        }
        const target = fileOf(sitePath)
        const info = await stat(target).catch(() => undefined)
        if (!info) {
          response.writeHead(404, { 'content-length': '0' })
          response.end()
          return
        }
        await rm(target, { recursive: true, force: true })
        response.writeHead(204, { 'content-length': '0' })
        response.end()
        return
      }

      response.writeHead(405, { 'content-length': '0' })
      response.end()
    })().catch((e) => {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain' })
      response.end(String((e as Error).message ?? e).slice(0, 200))
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, host, () => resolve())
  })

  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0

  return {
    server,
    port,
    baseUrl: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}${basePath}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
