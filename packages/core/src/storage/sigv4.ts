import { createHash, createHmac } from 'node:crypto'

/**
 * AWS Signature Version 4, written by hand so Fermented Yogurt needs no SDK for S3: the signing is a few lines of HMAC, and
 * a dependency this size is not worth in the desktop app.
 *
 * The parts that matter: the canonical request is built from the method, the encoded path, the encoded query, the
 * headers that are signed, and the hash of the body. The string to sign hashes that, and the signature is an HMAC
 * chain over the date, the region and the service.
 */

/** RFC 3986: only the unreserved characters stay as they are, everything else is percent-encoded. */
const UNRESERVED = /[A-Za-z0-9\-_.~]/

/** One path segment, encoded once. A key is built from these, so a slash inside a name stays inside the name. */
export const encodeSegment = (value: string): string => {
  let out = ''
  for (const byte of new TextEncoder().encode(value)) {
    const ch = String.fromCharCode(byte)
    out += UNRESERVED.test(ch) ? ch : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

/** A whole key: the segments, each encoded, with the slashes between them. */
export const encodeKey = (key: string): string => key.split('/').map(encodeSegment).join('/')

/**
 * The query string: names and values encoded, sorted by name and then by value, so the same request always signs the
 * same. A name that appears more than once keeps all of its values.
 */
export const canonicalQuery = (params: Record<string, string | string[]>): string =>
  Object.entries(params)
    .flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((one) => [encodeSegment(name), encodeSegment(one)] as const))
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&')

export const sha256hex = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex')

/** A header's value: one value, or several when the request carries the header more than once. */
export type HeaderValue = string | string[]

/** The value of a header in the canonical request: several values are joined with a comma, in the order they came. */
const headerValue = (value: HeaderValue): string => (Array.isArray(value) ? value.join(',') : value)

export type CanonicalRequest = {
  method: string
  /** the encoded path, starting with a slash */
  path: string
  /** the encoded query, without the question mark */
  query: string
  /** the headers to sign, with lower case names */
  headers: Record<string, HeaderValue>
  /** the hash of the body, hex */
  payloadHash: string
}

/** The canonical request and the headers it was built from. */
export const canonicalRequest = (input: CanonicalRequest): { canonical: string; signedHeaders: string } => {
  const names = Object.keys(input.headers).sort()
  const canonicalHeaders = names.map(name => `${name}:${headerValue(input.headers[name])}\n`).join('')
  const signedHeaders = names.join(';')
  const canonical = [input.method.toUpperCase(), input.path, input.query, canonicalHeaders, signedHeaders, input.payloadHash].join('\n')
  return { canonical, signedHeaders }
}

/** The key the signature is made with: the secret, the date, the region and the service, one HMAC each. */
export const signingKey = (secretKey: string, dateStamp: string, region: string, service: string): Buffer => {
  const kDate = createHmac('sha256', `AWS4${secretKey}`).update(dateStamp, 'utf8').digest()
  const kRegion = createHmac('sha256', kDate).update(region, 'utf8').digest()
  const kService = createHmac('sha256', kRegion).update(service, 'utf8').digest()
  return createHmac('sha256', kService).update('aws4_request', 'utf8').digest()
}

export type SignInput = CanonicalRequest & {
  region: string
  service: string
  accessKey: string
  secretKey: string
  /** a temporary credential's token, when there is one */
  sessionToken?: string
  now?: Date
  /**
   * Whether the hash of the body is sent and signed as `x-amz-content-sha256`. S3 wants it; the other services do
   * not, and the official test suite signs without it.
   */
  contentSha256Header?: boolean
}

/**
 * The headers to send: the ones that were signed, plus the Authorization header that proves them. The host, the
 * date and the body's hash have to be among the headers that are signed.
 */
export const signRequest = (input: SignInput): { headers: Record<string, string>; amzDate: string; scope: string; canonical: string; stringToSign: string; signedHeaders: string } => {
  const now = input.now ?? new Date()
  const amzDate = now.toISOString().replace(/[:-]/g, '').replace(/\.\d+Z$/, 'Z')
  const dateStamp = amzDate.slice(0, 8)
  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`

  const headers: Record<string, string[]> = {}
  for (const [name, value] of Object.entries(input.headers)) {
    const values = Array.isArray(value) ? value : [value]
    headers[name.toLowerCase()] = values.map(one => String(one).trim().replace(/\s+/g, ' '))
  }
  if (input.contentSha256Header !== false) headers['x-amz-content-sha256'] = [input.payloadHash]
  headers['x-amz-date'] = [amzDate]
  if (input.sessionToken) headers['x-amz-security-token'] = [input.sessionToken]

  const { canonical, signedHeaders } = canonicalRequest({ ...input, headers })
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n')
  const signature = createHmac('sha256', signingKey(input.secretKey, dateStamp, input.region, input.service)).update(stringToSign, 'utf8').digest('hex')
  const authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  const outgoing: Record<string, string> = {}
  for (const [name, values] of Object.entries(headers)) outgoing[name] = values.join(',')
  return { headers: { ...outgoing, authorization }, amzDate, scope, canonical, stringToSign, signedHeaders }
}

/** The host a signed request carries: the name, and the port when it is not the default one. */
export const hostHeader = (url: URL): string => {
  const standard = url.protocol === 'https:' ? 443 : 80
  return url.port && Number(url.port) !== standard ? `${url.hostname}:${url.port}` : url.hostname
}
