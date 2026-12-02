import { randomBytes } from 'node:crypto'
import { mergeBatch, type Change, type Entity, type LocalCopy } from './merge'
import { sitePath, type StorageSink } from './types'

/** The format version of the log files. A change here is a change there. */
export const LOG_FORMAT = 1

/** A device id: 16 lowercase hex characters, kept forever. It is not a secret. */
export const newDeviceId = (): string => randomBytes(8).toString('hex')

/** Whether a string looks like a device id. */
export const isDeviceId = (value: string): boolean => /^[0-9a-f]{16}$/.test(value)

/** The name of the batch file: the batch number, six digits, zero padded. */
export const batchName = (seq: number): string => `${String(seq).padStart(6, '0')}.json`

/** The path of a batch file of a device. */
export const batchPath = (deviceId: string, seq: number): string => sitePath('logs', deviceId, batchName(seq))

export type LogFile = {
  format: number
  device: string
  seq: number
  at: number
  changes: Change[]
}

export type SyncDeps = {
  /** the site to talk to */
  sink: StorageSink
  /** this device's id */
  deviceId: string
  /**
   * the changes made here since the given cursor, in order, and the cursor they reach. The cursor comes back so
   * the push can walk forward in steps: a device with more changes than one batch holds pushes them all, not just
   * the first batch.
   */
  localChanges(since: number): Promise<{ changes: Change[]; cursor: number }>
  /** the local copies of the things the changes touch */
  localCopies(changes: readonly Change[]): Promise<Map<string, LocalCopy>>
  /** write the merged changes into the local store */
  apply(changes: readonly Change[]): Promise<void>
  /** the batch number to write next */
  nextBatch(): Promise<number>
  now?: () => number
}

export type SyncOptions = {
  /** how far this device has pushed its own changes to this site */
  pushed: number
  /** how many changes go into one batch */
  batchSize?: number
}

export type SyncResult = {
  /** the changes that came from the site */
  pulled: number
  /** the changes that went to the site */
  pushed: number
  /** the cursor of the local change log that has been pushed to this site */
  cursor: number
  /** the batch number for the next push */
  seq: number
  /** the changes that were written into the local store */
  applied: Change[]
}

const keyOf = (entity: Entity, id: string): string => `${entity}:${id}`

/** The device a log file belongs to, taken from its path. */
const deviceOf = (path: string): string | undefined => {
  const parts = path.split('/').filter(Boolean)
  const index = parts.indexOf('logs')
  if (index < 0) return undefined
  return parts[index + 1]
}

/**
 * One round of syncing with a site.
 *
 * Pull first, then push: a device that pushes first would send changes the other device has not seen yet, and
 * the two would meet in the middle with one side's work missing. Pulling first means every change on the site
 * was seen before anything new went out.
 */
export async function sync(deps: SyncDeps, options: SyncOptions): Promise<SyncResult> {
  const now = deps.now ?? Date.now
  const batchSize = Math.max(1, options.batchSize ?? 200)

  // 1. read the site's logs
  const files = await deps.sink.list(sitePath('logs'))
  const byDevice = new Map<string, string[]>()
  for (const file of files) {
    const device = deviceOf(file)
    if (!device || !file.endsWith('.json')) continue
    const list = byDevice.get(device) ?? []
    list.push(file)
    byDevice.set(device, list)
  }

  const pulled: Change[] = []
  for (const [device, paths] of byDevice) {
    // this device's own log: those changes are already here, they came from here
    if (device === deps.deviceId) continue
    for (const path of paths.sort()) {
      const raw = await deps.sink.get(path)
      let log: LogFile
      try {
        log = JSON.parse(new TextDecoder().decode(raw)) as LogFile
      } catch {
        continue // a half-written file: the next round reads it again
      }
      if (!Array.isArray(log.changes)) continue
      for (const change of log.changes) {
        if (!change || typeof change.entity !== 'string' || typeof change.id !== 'string') continue
        pulled.push({ ...change, at: typeof change.at === 'number' ? change.at : log.at })
      }
      void device
    }
  }

  // 2. merge them into the local copies
  const locals = await deps.localCopies(pulled)
  const { apply } = mergeBatch(locals, pulled)

  // 3. write what changed
  if (apply.length) await deps.apply(apply)

  // 4. push the local changes that the site has not seen
  // The push walks forward until the site has everything: a device with more changes than one batch holds
  // sends them in several batches, and only moves its cursor when a batch is safely written.
  let pushed = 0
  let seq = await deps.nextBatch()
  let cursor = options.pushed
  for (;;) {
    const batch = await deps.localChanges(cursor)
    if (!batch.changes.length) break
    for (let index = 0; index < batch.changes.length; index += batchSize) {
      const chunk = batch.changes.slice(index, index + batchSize)
      const file: LogFile = {
        format: LOG_FORMAT,
        device: deps.deviceId,
        seq,
        at: now(),
        changes: chunk,
      }
      const bytes = new TextEncoder().encode(JSON.stringify(file))
      await deps.sink.put(batchPath(deps.deviceId, seq), { bytes })
      seq += 1
      pushed += chunk.length
    }
    // the cursor did not move: stop rather than write the same batch again for ever
    if (batch.cursor <= cursor) break
    cursor = batch.cursor
  }

  return {
    pulled: pulled.length,
    pushed,
    cursor,
    seq,
    applied: apply,
  }
}
