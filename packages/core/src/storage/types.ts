/** The places Fermented Yogurt can write to: a folder on this computer, a WebDAV server, an S3 bucket. */
export type StorageKind = 'local' | 'webdav' | 's3'

/** What to write: bytes in hand, or a file on disk whose size and hash are already known. */
export type Payload =
  | { bytes: Uint8Array }
  | { file: string; size: number; sha256: string }

export type PutOptions = { contentType?: string; sha256?: string }

/**
 * The part of fetch a site uses. The core never calls the network itself: the app hands in its proxy-aware
 * fetch (app/src/main/proxyFetch.ts), so a site behind a system proxy keeps working.
 */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Why a site refused. The code says what happened, never which bytes. */
export type StorageErrorCode = 'notFound' | 'denied' | 'network' | 'badPath'

export class StorageError extends Error {
  constructor(readonly code: StorageErrorCode, message: string) {
    super(message)
    this.name = 'StorageError'
  }
}

/**
 * A site Fermented Yogurt writes to. Paths are site paths: 'fermented-yogurt/logs/<deviceId>/000001.json'. A sink moves bytes and
 * lists names; it never decides anything, so the same code works on a folder, a WebDAV server and a bucket.
 */
export type StorageSink = {
  readonly kind: StorageKind
  /** writes a file, replacing what was there */
  put(path: string, payload: Payload, options?: PutOptions): Promise<void>
  get(path: string): Promise<Uint8Array>
  /** the size of a file, or null when it is not there */
  head(path: string): Promise<{ size: number } | null>
  remove(path: string): Promise<void>
  /** every file under the prefix, as site paths, sorted */
  list(prefix: string): Promise<string[]>
}

/** The site path of a file under the Fermented Yogurt folder. */
export const sitePath = (...parts: string[]): string => `fermented-yogurt/${parts.filter(Boolean).join('/')}`

/** A site path in its parts: no empty parts, no leading or trailing slash. */
export const splitPath = (path: string): string[] => path.split('/').filter(Boolean)

/** A path that only holds the parts a site accepts: no '..', no empty part, nothing that looks like a way out. */
export const safeParts = (path: string): string[] | null => {
  const parts = splitPath(path)
  if (!parts.length) return null
  for (const part of parts) {
    if (part === '.' || part === '..' || part.includes('\\') || part.includes('\0')) return null
  }
  return parts
}

/** The bytes of a file, read in one piece. */
export const readBytes = async (file: string): Promise<Uint8Array> => {
  const { readFile } = await import('node:fs/promises')
  const buf = await readFile(file)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

/** The site path of a file under a prefix: 'fermented-yogurt/meetings/<id>/notes.md'. */
export const underPrefix = (prefix: string, ...parts: string[]): string => `${prefix.replace(/\/+$/, '')}/${parts.filter(Boolean).join('/')}`

/** The bytes as a request body: the DOM's BodyInit and Node's own disagree about what a view of bytes is. */
export const asBody = (bytes: Uint8Array): BodyInit => bytes as unknown as BodyInit

