import { afterEach, describe, expect, it } from 'vitest'
import { createHash, createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localSink } from '../src/storage/local'
import { s3Sink } from '../src/storage/s3'
import { webDavSink } from '../src/storage/webdav'
import { canonicalQuery, encodeKey, signRequest } from '../src/storage/sigv4'
import { StorageError } from '../src/storage/types'

const dirs: string[] = []
const fresh = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-storage-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown }

const fakeFetch = (answer: (url: string, init: RequestInit) => Response) => {
  const calls: Call[] = []
  const request = async (url: string, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[name.toLowerCase()] = value
    calls.push({ url, method: init?.method ?? 'GET', headers, body: init?.body })
    return answer(url, init ?? {})
  }
  return { calls, request }
}

describe('a site on this computer', () => {
  it('keeps what it is given, and lists it back', async () => {
    const site = localSink(fresh())
    await site.put('fermented-yogurt/meta.json', { bytes: new TextEncoder().encode('{"format":1}') })
    await site.put('fermented-yogurt/logs/dev1/000001.json', { bytes: new TextEncoder().encode('{}') })
    await site.put('fermented-yogurt/logs/dev2/000001.json', { bytes: new TextEncoder().encode('{}') })

    expect(new TextDecoder().decode(await site.get('fermented-yogurt/meta.json'))).toBe('{"format":1}')
    expect(await site.head('fermented-yogurt/meta.json')).toEqual({ size: 12 })
    expect(await site.head('fermented-yogurt/nothing.json')).toBeNull()
    expect(await site.list('fermented-yogurt/logs')).toEqual([
      'fermented-yogurt/logs/dev1/000001.json',
      'fermented-yogurt/logs/dev2/000001.json',
    ])
  })

  it('refuses a path that would leave the folder', async () => {
    const site = localSink(fresh())
    await expect(site.put('../outside.txt', { bytes: new Uint8Array() })).rejects.toThrow(StorageError)
    await expect(site.get('fermented-yogurt/../../etc/passwd')).rejects.toThrow(StorageError)
  })

  it('has nothing where a file was taken away', async () => {
    const site = localSink(fresh())
    await site.put('fermented-yogurt/a.json', { bytes: new TextEncoder().encode('x') })
    await site.remove('fermented-yogurt/a.json')
    expect(await site.head('fermented-yogurt/a.json')).toBeNull()
    await expect(site.get('fermented-yogurt/a.json')).rejects.toThrow(StorageError)
  })
})

describe('signing an S3 request', () => {
  const now = new Date('2026-03-04T05:06:07.000Z')
  const secret = 'secret-key'

  it('builds the canonical request the way the specification says', () => {
    const { canonical, signedHeaders } = signRequest({
      method: 'GET',
      path: '/bucket/fermented-yogurt/meta.json',
      query: 'list-type=2&prefix=fermented-yogurt/',
      headers: { host: 's3.example.com' },
      payloadHash: createHash('sha256').update('').digest('hex'),
      region: 'us-east-1',
      service: 's3',
      accessKey: 'AKIDEXAMPLE',
      secretKey: secret,
      now,
    })
    expect(signedHeaders).toBe('host;x-amz-content-sha256;x-amz-date')
    expect(canonical).toBe(
      [
        'GET',
        '/bucket/fermented-yogurt/meta.json',
        'list-type=2&prefix=fermented-yogurt/',
        `host:s3.example.com\nx-amz-content-sha256:${createHash('sha256').update('').digest('hex')}\nx-amz-date:20260304T050607Z\n`,
        'host;x-amz-content-sha256;x-amz-date',
        createHash('sha256').update('').digest('hex'),
      ].join('\n'),
    )
  })

  it('signs the same way every time, and differently for different requests', () => {
    const base = {
      method: 'PUT',
      path: '/bucket/fermented-yogurt/a.json',
      query: '',
      headers: { host: 's3.example.com' },
      payloadHash: createHash('sha256').update('body').digest('hex'),
      region: 'us-east-1',
      service: 's3',
      accessKey: 'AKIDEXAMPLE',
      secretKey: secret,
      now,
    }
    const first = signRequest(base).headers.authorization
    const again = signRequest(base).headers.authorization
    const other = signRequest({ ...base, path: '/bucket/fermented-yogurt/b.json' }).headers.authorization
    expect(first).toBe(again)
    expect(other).not.toBe(first)
    expect(first).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20260304\/us-east-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/)
  })

  it('agrees with a second, separate implementation of the same rules', () => {
    // A different way to write the same rules: the parts are put together in another order and hashed again.
    const payload = 'the quick brown fox'
    const payloadHash = createHash('sha256').update(payload).digest('hex')
    const headers: Record<string, string> = { host: 's3.example.com', 'x-amz-content-sha256': payloadHash, 'x-amz-date': '20260304T050607Z' }
    const names = Object.keys(headers).sort()
    const canonical = ['PUT', '/bucket/fermented-yogurt/a.json', '', names.map(n => `${n}:${headers[n]}\n`).join(''), names.join(';'), payloadHash].join('\n')
    const scope = '20260304/us-east-1/s3/aws4_request'
    const toSign = `AWS4-HMAC-SHA256\n20260304T050607Z\n${scope}\n${createHash('sha256').update(canonical).digest('hex')}`
    const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data, 'utf8').digest()
    const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, '20260304'), 'us-east-1'), 's3'), 'aws4_request')
    const expected = hmac(key, toSign).toString('hex')

    const { headers: out } = signRequest({
      method: 'PUT',
      path: '/bucket/fermented-yogurt/a.json',
      query: '',
      headers: { host: 's3.example.com' },
      payloadHash,
      region: 'us-east-1',
      service: 's3',
      accessKey: 'AKIDEXAMPLE',
      secretKey: secret,
      now,
    })
    expect(out.authorization).toContain(`Signature=${expected}`)
  })

  it('escapes a key the same way every time', () => {
    expect(encodeKey('fermented-yogurt/meetings/a b/notes.md')).toBe('fermented-yogurt/meetings/a%20b/notes.md')
    expect(encodeKey('fermented-yogurt/ä/ö')).toBe('fermented-yogurt/%C3%A4/%C3%B6')
    expect(canonicalQuery({ prefix: 'fermented-yogurt/logs/', 'list-type': '2' })).toBe('list-type=2&prefix=fermented-yogurt%2Flogs%2F')
  })
})

describe('an S3 bucket', () => {
  const options = {
    endpoint: 'http://localhost:9000',
    region: 'us-east-1',
    bucket: 'fermented-yogurt',
    accessKey: 'AKIDEXAMPLE',
    secretKey: 'secret-key',
  }

  it('writes a file with a signed request', async () => {
    const { calls, request } = fakeFetch(() => new Response(null, { status: 200 }))
    const site = s3Sink({ ...options, fetch: request })
    await site.put('fermented-yogurt/meetings/m1/notes.json', { bytes: new TextEncoder().encode('{}') }, { contentType: 'application/json' })

    const call = calls[0]
    expect(call.method).toBe('PUT')
    expect(call.url).toBe('http://localhost:9000/fermented-yogurt/fermented-yogurt/meetings/m1/notes.json')
    expect(call.headers['content-type']).toBe('application/json')
    expect(call.headers['x-amz-content-sha256']).toBe(createHash('sha256').update('{}').digest('hex'))
    expect(call.headers.authorization).toContain('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/')
    expect(call.headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/)
  })

  it('lists what the bucket holds', async () => {
    const xml = `<?xml version="1.0"?><ListBucketResult>
      <IsTruncated>false</IsTruncated>
      <Contents><Key>fermented-yogurt/logs/dev1/000002.json</Key></Contents>
      <Contents><Key>fermented-yogurt/logs/dev1/000001.json</Key></Contents>
      <Contents><Key>fermented-yogurt/meetings/m1/notes.md</Key></Contents>
    </ListBucketResult>`
    const { calls, request } = fakeFetch(() => new Response(xml, { status: 200 }))
    const site = s3Sink({ ...options, fetch: request })
    expect(await site.list('fermented-yogurt/logs')).toEqual(['fermented-yogurt/logs/dev1/000001.json', 'fermented-yogurt/logs/dev1/000002.json'])
    expect(calls[0].url).toContain('list-type=2')
    expect(calls[0].url).toContain('prefix=fermented-yogurt%2Flogs')
  })

  it('says a file is not there', async () => {
    const { request } = fakeFetch(() => new Response('no', { status: 404 }))
    const site = s3Sink({ ...options, fetch: request })
    await expect(site.get('fermented-yogurt/nothing.json')).rejects.toThrow(StorageError)
    expect(await site.head('fermented-yogurt/nothing.json')).toBeNull()
  })

  it('uses the bucket in the host when the bucket wants it that way', async () => {
    const { calls, request } = fakeFetch(() => new Response(null, { status: 200 }))
    const site = s3Sink({ ...options, endpoint: 'https://s3.amazonaws.com', pathStyle: false, fetch: request })
    await site.put('fermented-yogurt/a.json', { bytes: new Uint8Array() })
    expect(calls[0].url).toBe('https://fermented-yogurt.s3.amazonaws.com/fermented-yogurt/a.json')
  })
})

describe('a WebDAV server', () => {
  const options = { url: 'https://dav.example.com/remote.php/dav/files/me', username: 'ada', password: 'lovelace' }

  it('makes the folders a file needs, then writes it', async () => {
    const { calls, request } = fakeFetch(() => new Response(null, { status: 201 }))
    const site = webDavSink({ ...options, fetch: request })
    await site.put('fermented-yogurt/meetings/m1/notes.json', { bytes: new TextEncoder().encode('{}') })

    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'MKCOL https://dav.example.com/remote.php/dav/files/me/fermented-yogurt/',
      'MKCOL https://dav.example.com/remote.php/dav/files/me/fermented-yogurt/meetings/',
      'MKCOL https://dav.example.com/remote.php/dav/files/me/fermented-yogurt/meetings/m1/',
      'PUT https://dav.example.com/remote.php/dav/files/me/fermented-yogurt/meetings/m1/notes.json',
    ])
    expect(calls[3].headers.authorization).toBe(`Basic ${Buffer.from('ada:lovelace').toString('base64')}`)
  })

  it('walks the folders to list the files', async () => {
    const multistatus = (hrefs: Array<[string, boolean]>) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${hrefs
      .map(([href, dir]) =>
        `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:resourcetype>${dir ? '<d:collection/>' : ''}</d:resourcetype></d:prop></d:propstat></d:response>`,
      )
      .join('')}</d:multistatus>`
    const { request } = fakeFetch((url) => {
      if (url.endsWith('/fermented-yogurt/logs/')) {
        return new Response(
          multistatus([
            ['/remote.php/dav/files/me/fermented-yogurt/logs/', true],
            ['/remote.php/dav/files/me/fermented-yogurt/logs/dev1/', true],
          ]),
          { status: 207 },
        )
      }
      return new Response(
        multistatus([
          ['/remote.php/dav/files/me/fermented-yogurt/logs/dev1/', true],
          ['/remote.php/dav/files/me/fermented-yogurt/logs/dev1/000001.json', false],
        ]),
        { status: 207 },
      )
    })
    const site = webDavSink({ ...options, fetch: request })
    expect(await site.list('fermented-yogurt/logs')).toEqual(['fermented-yogurt/logs/dev1/000001.json'])
  })

  it('says a file is not there', async () => {
    const { request } = fakeFetch(() => new Response('gone', { status: 404 }))
    const site = webDavSink({ ...options, fetch: request })
    await expect(site.get('fermented-yogurt/nothing.json')).rejects.toThrow(StorageError)
  })
})

describe('what a site refuses', () => {
  it('tells a missing file from a refused credential', async () => {
    const { request } = fakeFetch(() => new Response('no', { status: 403 }))
    const site = s3Sink({
      endpoint: 'http://localhost:9000',
      region: 'us-east-1',
      bucket: 'fermented-yogurt',
      accessKey: 'AKIDEXAMPLE',
      secretKey: 'secret-key',
      fetch: request,
    })
    await expect(site.get('fermented-yogurt/a.json')).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('the bytes a site holds', () => {
  it('are the ones that were written', async () => {
    const dir = fresh()
    const site = localSink(dir)
    const bytes = new TextEncoder().encode('hello')
    await site.put('fermented-yogurt/a.txt', { bytes })
    expect(readFileSync(join(dir, 'fermented-yogurt', 'a.txt')).toString()).toBe('hello')
  })
})
