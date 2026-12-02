import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { safeParts, StorageError, type Payload, type StorageSink } from './types'

/**
 * A folder on this computer. Used for a site on a shared disk, and for the tests: the same code that talks to
 * Nextcloud talks to a folder here.
 */
export function localSink(root: string): StorageSink {
  const base = resolve(root)

  /** the file a site path names, refusing anything that would leave the folder */
  const fileOf = (path: string): string => {
    const parts = safeParts(path)
    if (!parts) throw new StorageError('badPath', `bad path: ${path}`)
    const file = resolve(base, ...parts)
    if (file !== base && !file.startsWith(base + sep)) throw new StorageError('badPath', `bad path: ${path}`)
    return file
  }

  /** every file under a folder, as site paths */
  const walk = async (path: string, out: string[]): Promise<void> => {
    let entries: import('node:fs').Dirent[]
    try {
      entries = await readdir(fileOf(path), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = `${path}/${entry.name}`
      if (entry.isDirectory()) await walk(child, out)
      else if (entry.isFile()) out.push(child)
    }
  }

  return {
    kind: 'local',
    async put(path: string, payload: Payload) {
      const file = fileOf(path)
      await mkdir(dirname(file), { recursive: true })
      // written under another name and renamed, so a reader never sees half a file
      const temp = `${file}.${randomUUID()}.tmp`
      try {
        if ('bytes' in payload) await writeFile(temp, payload.bytes)
        else await copyFile(payload.file, temp)
        await rename(temp, file)
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {})
        throw error
      }
    },
    async get(path: string) {
      try {
        const buf = await readFile(fileOf(path))
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new StorageError('notFound', `no such file: ${path}`)
        throw error
      }
    },
    async head(path: string) {
      try {
        const info = await stat(fileOf(path))
        return { size: info.size }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    async remove(path: string) {
      await rm(fileOf(path), { force: true })
    },
    async list(prefix: string) {
      const out: string[] = []
      await walk(prefix.replace(/\/+$/, ''), out)
      return out.sort()
    },
  }
}

/** The hash of a file, read in one piece: the size and hash an upload needs. */
export const fileDigest = async (file: string): Promise<{ size: number; sha256: string }> => {
  const buf = await readFile(file)
  const sha256 = createHash('sha256').update(buf).digest('hex')
  return { size: buf.byteLength, sha256 }
}

/** The path of a file under a folder, for the sink's root. */
export const underRoot = (root: string, path: string): string => {
  const parts = safeParts(path)
  if (!parts) throw new StorageError('badPath', `bad path: ${path}`)
  return join(root, ...parts)
}

/** The site path of a file inside the root, for the sinks that work on folders. */
export const underRootRelative = (root: string, file: string): string => relative(resolve(root), resolve(file)).split(sep).join('/')
