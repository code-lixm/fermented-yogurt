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
  /** what this device calls itself; a conflict says which device it came from */
  deviceName?: string
  seq: number
  at: number
  changes: Change[]
}

export type SyncDeps = {
  /** the site to talk to */
  sink: StorageSink
  /** this device's id */
  deviceId: string
  /** what this device calls itself; it is written into the log files, so a conflict can name it */
  deviceName?: string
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
  /** how far this device has read each other device's log, by device id */
  pulled?: Record<string, number>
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
  /** how far this device has read each other device's log, by device id */
  pulledCursor: Record<string, number>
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

/** The batch number of a log file, taken from its name. */
const seqOf = (path: string): number | undefined => {
  const name = path.split('/').pop() ?? ''
  const match = /^(\d+)\.json$/.exec(name)
  return match ? Number(match[1]) : undefined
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

  // 2. merge them into the local copies, one device after the other, so a conflict can name its device
  const pulledCursor: Record<string, number> = { ...(options.pulled ?? {}) }
  let locals = new Map<string, LocalCopy>()
  const applied: Change[] = []
  let pulled = 0
  for (const [device, paths] of [...byDevice.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    // this device's own log: those changes are already here, they came from here
    if (device === deps.deviceId) continue
    // the changes of this device that were not read yet
    const from = pulledCursor[device] ?? 0
    const changes: Change[] = []
    let highest = from
    let name: string | undefined
    for (const path of paths.sort()) {
      const seq = seqOf(path)
      if (seq !== undefined && seq <= from) continue // already read in an earlier round
      const raw = await deps.sink.get(path)
      let log: LogFile
      try {
        log = JSON.parse(new TextDecoder().decode(raw)) as LogFile
      } catch {
        continue // a half-written file: the next round reads it again
      }
      if (log.format !== LOG_FORMAT) continue // a format we do not know: we do not guess
      if (!Array.isArray(log.changes)) continue
      if (!name && typeof log.deviceName === 'string' && log.deviceName.trim()) name = log.deviceName.trim()
      for (const change of log.changes) {
        if (!change || typeof change.entity !== 'string' || typeof change.id !== 'string') continue
        changes.push({ ...change, at: typeof change.at === 'number' ? change.at : log.at })
      }
      // the file was read: the cursor may move past it
      const reached = seq ?? (typeof log.seq === 'number' ? log.seq : undefined)
      if (reached !== undefined && reached > highest) highest = reached
    }
    pulledCursor[device] = highest
    if (!changes.length) continue
    pulled += changes.length

    // what the store knows about these things, plus what was merged earlier in this round
    const copies = await deps.localCopies(changes)
    const start = new Map(locals)
    for (const [key, copy] of copies) if (!start.has(key)) start.set(key, copy)
    const merged = mergeBatch(start, changes, name ?? device)
    locals = merged.locals
    applied.push(...merged.apply)
  }

  // 3. write what changed
  if (applied.length) await deps.apply(applied)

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
        deviceName: deps.deviceName,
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
    pulled,
    pushed,
    cursor,
    pulledCursor,
    seq,
    applied,
  }
}
