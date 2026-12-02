import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalQuery, encodeKey, signRequest } from '../src/storage/sigv4'

/**
 * The official AWS Signature Version 4 test suite, vendored under test/fixtures/aws-sig-v4. It is the reference every
 * signing implementation is checked against: each case holds a request, and the canonical request, the string to
 * sign and the Authorization header that the signature has to produce.
 *
 * The suite is Apache-2.0, from Amazon.com, Inc.; its LICENSE and NOTICE sit next to the cases.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'aws-sig-v4', 'aws-sig-v4-test-suite')

/** The credentials the suite signs with. */
const ACCESS_KEY = 'AKIDEXAMPLE'
const SECRET_KEY = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'
const REGION = 'us-east-1'
const SERVICE = 'service'
/** The moment every case is signed at. */
const WHEN = new Date('2015-08-30T12:36:00.000Z')

type Parsed = { method: string; path: string; query: string; headers: Record<string, string[]>; body: string }

/** A request of the suite: the first line, the headers, and the body after the empty line. */
const parseRequest = (text: string): Parsed => {
  const lines = text.split('\n')
  // the request line: the method, the target (which may hold a space) and the protocol
  const requestLine = /^(\S+) (.*) HTTP\/[\d.]+$/.exec(lines[0].trim())
  const method = requestLine?.[1] ?? ''
  const target = requestLine?.[2] ?? ''
  const blank = lines.findIndex((line, index) => index > 0 && line.trim() === '')
  const headerLines = blank === -1 ? lines.slice(1) : lines.slice(1, blank)
  const body = blank === -1 ? '' : lines.slice(blank + 1).join('\n').replace(/\n$/, '')
  const headers: Record<string, string[]> = {}
  for (const line of headerLines) {
    if (!line.trim()) continue
    const index = line.indexOf(':')
    const name = line.slice(0, index).trim().toLowerCase()
    // the value is left as it was written: trimming it is the signer's work
    const value = line.slice(index + 1)
    headers[name] = [...(headers[name] ?? []), value]
  }
  const [path, query = ''] = target.split('?')
  return { method, path, query, headers, body }
}

/** The query of a request, with every name that appears more than once keeping all of its values. */
const parseQuery = (query: string): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  if (!query) return out
  for (const part of query.split('&')) {
    const index = part.indexOf('=')
    const name = index === -1 ? part : part.slice(0, index)
    const value = index === -1 ? '' : part.slice(index + 1)
    out[name] = [...(out[name] ?? []), value]
  }
  return out
}

/** What the suite says a case has to sign to. */
const expectation = (folder: string, name: string): { canonical: string; stringToSign: string; authorization: string } => {
  const read = (kind: string): string => readFileSync(join(root, folder, `${name}.${kind}`), 'utf8').replace(/\n$/, '')
  return { canonical: read('creq'), stringToSign: read('sts'), authorization: read('authz') }
}

/** What our signer makes of the same request. */
const signed = (folder: string, name: string) => {
  const request = parseRequest(readFileSync(join(root, folder, `${name}.req`), 'utf8'))
  return signRequest({
    method: request.method,
    path: encodeKey(request.path),
    query: canonicalQuery(parseQuery(request.query)),
    headers: request.headers,
    payloadHash: createHash('sha256').update(request.body).digest('hex'),
    region: REGION,
    service: SERVICE,
    accessKey: ACCESS_KEY,
    secretKey: SECRET_KEY,
    now: WHEN,
    // the suite signs the way a service other than S3 does: the hash of the body is not a header of its own
    contentSha256Header: false,
  })
}

/**
 * The cases we sign exactly as the suite does. Every other case of the suite is listed in `skipped` below, with the
 * reason it does not apply to S3.
 */
const covered: Array<[folder: string, name: string]> = [
  ['get-vanilla', 'get-vanilla'],
  ['get-vanilla-query', 'get-vanilla-query'],
  ['get-vanilla-empty-query-key', 'get-vanilla-empty-query-key'],
  ['get-vanilla-query-order-key', 'get-vanilla-query-order-key'],
  ['get-vanilla-query-order-key-case', 'get-vanilla-query-order-key-case'],
  ['get-vanilla-query-order-value', 'get-vanilla-query-order-value'],
  ['get-vanilla-query-unreserved', 'get-vanilla-query-unreserved'],
  ['get-vanilla-utf8-query', 'get-vanilla-utf8-query'],
  ['get-utf8', 'get-utf8'],
  ['get-unreserved', 'get-unreserved'],
  ['get-header-key-duplicate', 'get-header-key-duplicate'],
  ['get-header-value-order', 'get-header-value-order'],
  ['get-header-value-trim', 'get-header-value-trim'],
  ['post-vanilla', 'post-vanilla'],
  ['post-vanilla-query', 'post-vanilla-query'],
  ['post-vanilla-empty-query-value', 'post-vanilla-empty-query-value'],
  ['post-header-key-case', 'post-header-key-case'],
  ['post-header-key-sort', 'post-header-key-sort'],
  ['post-header-value-case', 'post-header-value-case'],
  ['post-x-www-form-urlencoded', 'post-x-www-form-urlencoded'],
  ['post-x-www-form-urlencoded-parameters', 'post-x-www-form-urlencoded-parameters'],
  ['normalize-path/get-space', 'get-space'],
  ['post-sts-token/post-sts-header-before', 'post-sts-header-before'],
]

/** The cases of the suite that do not apply to S3, and why. */
const skipped: Record<string, string> = {
  'normalize-path/get-relative': 'S3 does not normalize a path (the suite says so); the keys we write have no dot segments',
  'normalize-path/get-relative-relative': 'S3 does not normalize a path (the suite says so); the keys we write have no dot segments',
  'normalize-path/get-slash': 'S3 does not normalize a path (the suite says so); the keys we write have no dot segments',
  'normalize-path/get-slash-dot-slash': 'S3 does not normalize a path (the suite says so); the keys we write have no dot segments',
  'normalize-path/get-slash-pointless-dot': 'S3 does not normalize a path (the suite says so); the keys we write have no dot segments',
  'normalize-path/get-slashes': 'S3 does not normalize a path (the suite says so); a key keeps the slashes it has',
  'post-sts-token/post-sts-header-after': 'S3 wants the temporary token to be signed, so it is never added after the signature',
}

describe('the official AWS Signature Version 4 test suite', () => {
  it.each(covered)('signs %s the way the suite says', (folder, name) => {
    const want = expectation(folder, name)
    const got = signed(folder, name)
    expect(got.canonical).toBe(want.canonical)
    expect(got.stringToSign).toBe(want.stringToSign)
    expect(got.headers.authorization).toBe(want.authorization)
  })

  it('covers every case of the suite, or says why it does not', () => {
    const cases = new Set<string>()
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (entry.name === 'normalize-path' || entry.name === 'post-sts-token') {
        for (const inner of readdirSync(join(root, entry.name), { withFileTypes: true })) {
          if (inner.isDirectory()) cases.add(`${entry.name}/${inner.name}`)
        }
        continue
      }
      cases.add(entry.name)
    }
    const coveredNames = new Set(covered.map(([folder]) => folder))
    for (const name of cases) {
      if (coveredNames.has(name)) continue
      expect(Object.keys(skipped)).toContain(name)
    }
    expect(cases.size).toBe(covered.length + Object.keys(skipped).length)
  })
})
