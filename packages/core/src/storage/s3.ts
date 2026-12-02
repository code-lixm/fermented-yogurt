import { readFile } from 'node:fs/promises'
import type { Fetch } from './types'
import { canonicalQuery, encodeKey, hostHeader, sha256hex, signRequest } from './sigv4'
import { asBody, StorageError, type Payload, type StorageSink } from './types'

export type S3Options = {
  /** the bucket's endpoint: https://s3.amazonaws.com, https://<account>.r2.cloudflarestorage.com, http://localhost:9000 */
  endpoint: string
  region: string
  bucket: string
  accessKey: string
  secretKey: string
  /** a temporary credential's token, when there is one */
  sessionToken?: string
  /** MinIO and most self-hosted buckets want the bucket in the path; AWS wants it in the host */
  pathStyle?: boolean
  fetch?: Fetch
}

const decodeXml = (text: string): string =>
  text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

const decodeKey = (key: string): string => {
  try {
    return decodeURIComponent(key)
  } catch {
    return key
  }
}

/** An S3 bucket: AWS S3, Cloudflare R2, Backblabe B2, MinIO. The signing is SigV4, written in sigv4.ts. */
export function s3Sink(options: S3Options): StorageSink {
  const request = options.fetch ?? (fetch as Fetch)
  const endpoint = new URL(options.endpoint)
  const origin = endpoint.origin
  const basePath = endpoint.pathname.replace(/\/+$/, '')
  const pathStyle = options.pathStyle ?? true
  const host = pathStyle ? origin : `${endpoint.protocol}//${options.bucket}.${endpoint.host}`

  /** the address of one key, with the query it is asked with */
  const address = (key: string, params?: Record<string, string>): { url: URL; query: string } => {
    const query = params ? canonicalQuery(params) : ''
    const url = new URL(`${host}${basePath}/${pathStyle ? `${options.bucket}/` : ''}${encodeKey(key)}`)
    if (query) url.search = query
    return { url, query }
  }

  /** the headers of a request, signed */
  const signed = async (method: string, url: URL, query: string, headers: Record<string, string>, payloadHash: string): Promise<Record<string, string>> => {
    const { headers: out } = signRequest({
      method,
      path: url.pathname,
      query,
      headers: { ...headers, host: hostHeader(url) },
      payloadHash,
      region: options.region,
      service: 's3',
      accessKey: options.accessKey,
      secretKey: options.secretKey,
      sessionToken: options.sessionToken,
    })
    return out
  }

  const fail = (status: number, body: string): never => {
    if (status === 404) throw new StorageError('notFound', 'the site has no such file')
    if (status === 401 || status === 403) throw new StorageError('denied', 'the site refused the credentials')
    throw new StorageError('network', `the site answered ${status}: ${body.slice(0, 200)}`)
  }

  return {
    kind: 's3',
    async put(path: string, payload: Payload, putOptions) {
      const bytes = 'bytes' in payload ? payload.bytes : new Uint8Array(await readFile(payload.file))
      const hash = putOptions?.sha256 ?? ('bytes' in payload ? sha256hex(bytes) : payload.sha256)
      const { url, query } = address(path)
      const headers = await signed('PUT', url, query, { 'content-type': putOptions?.contentType ?? 'application/octet-stream' }, hash)
      const res = await request(url.href, { method: 'PUT', headers, body: asBody(bytes) })
      if (!res.ok) fail(res.status, await res.text().catch(() => ''))
    },
    async get(path: string) {
      const { url, query } = address(path)
      const headers = await signed('GET', url, query, {}, sha256hex(''))
      const res = await request(url.href, { method: 'GET', headers })
      if (!res.ok) fail(res.status, await res.text().catch(() => ''))
      return new Uint8Array(await res.arrayBuffer())
    },
    async head(path: string) {
      const { url, query } = address(path)
      const headers = await signed('HEAD', url, query, {}, sha256hex(''))
      const res = await request(url.href, { method: 'HEAD', headers })
      if (res.status === 404) return null
      if (!res.ok) fail(res.status, await res.text().catch(() => ''))
      return { size: Number(res.headers.get('content-length') ?? 0) }
    },
    async remove(path: string) {
      const { url, query } = address(path)
      const headers = await signed('DELETE', url, query, {}, sha256hex(''))
      const res = await request(url.href, { method: 'DELETE', headers })
      if (res.status === 404) return
      if (!res.ok) fail(res.status, await res.text().catch(() => ''))
    },
    async list(prefix: string) {
      const keys: string[] = []
      let token: string | undefined
      for (;;) {
        const params: Record<string, string> = { 'list-type': '2', prefix }
        if (token) params['continuation-token'] = token
        const { url, query } = address('', params)
        const headers = await signed('GET', url, query, {}, sha256hex(''))
        const res = await request(url.href, { method: 'GET', headers })
        if (!res.ok) fail(res.status, await res.text().catch(() => ''))
        const xml = await res.text()
        for (const match of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
          const key = decodeKey(decodeXml(match[1]))
          // the site already filters by the prefix; a server that does not is filtered here too
          if (key.startsWith(prefix)) keys.push(key)
        }
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) break
        const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)
        if (!next) break
        token = decodeXml(next[1])
      }
      return keys.sort()
    },
  }
}
