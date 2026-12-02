import { mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { localSink } from '../src/storage/local'
import type { Change, LocalCopy } from '../src/storage/merge'
import { batchPath, newDeviceId, sync, type SyncDeps } from '../src/storage/sync'
import type { StorageSink } from '../src/storage/types'

const dirs: string[] = []

const siteDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-sync-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

type Device = {
  deps: SyncDeps
  own: Change[]
  applied: Change[]
  locals: Map<string, LocalCopy>
}

/** A device that keeps its own changes and the copies it merged. */
const makeDevice = (id: string, sink: StorageSink, own: Change[] = [], name?: string): Device => {
  const locals = new Map<string, LocalCopy>()
  for (const change of own) locals.set(`${change.entity}:${change.id}`, { record: change.record, at: change.at })
  const applied: Change[] = []
  let batch = 1
  return {
    own,
    applied,
    locals,
    deps: {
      sink,
      deviceId: id,
      deviceName: name,
      localChanges: async (since) => ({ changes: since ? [] : [...own], cursor: since ? since : own.length }),
      localCopies: async (changes) => {
        const out = new Map<string, LocalCopy>()
        for (const change of changes) {
          const copy = locals.get(`${change.entity}:${change.id}`)
          if (copy) out.set(`${change.entity}:${change.id}`, copy)
        }
        return out
      },
      apply: async (changes) => {
        for (const change of changes) {
          locals.set(`${change.entity}:${change.id}`, { record: change.record, at: change.at })
          applied.push(change)
        }
      },
      nextBatch: async () => batch++,
    },
  }
}

/** The hash of a text, the way the protocol counts it. */
const hash = (text: string): string => createHash('sha256').update(text).digest('hex')

/** A sink that remembers which files were read. */
const counting = (base: StorageSink): { sink: StorageSink; reads: string[] } => {
  const reads: string[] = []
  const sink: StorageSink = {
    ...base,
    get: async (path: string) => {
      reads.push(path)
      return base.get(path)
    },
  }
  return { sink, reads }
}

describe('syncing with a site', () => {
  it('writes the local changes into the log of this device', async () => {
    const sink = localSink(siteDir())
    const id = newDeviceId()
    const device = makeDevice(id, sink, [
      { entity: 'meeting', id: 'm1', at: 10, record: { id: 'm1', title: 'Weekly' } },
    ])
    const result = await sync(device.deps, { pushed: 0 })
    expect(result.pushed).toBe(1)
    // the site was empty when this device looked at it: there was nothing to pull
    expect(result.pulled).toBe(0)
    const files = await sink.list('fermented-yogurt/logs')
    expect(files).toEqual([batchPath(id, 1)])
  })

  it('gives another device the change', async () => {
    const sink = localSink(siteDir())
    const phone = makeDevice(newDeviceId(), sink, [
      { entity: 'meeting', id: 'm1', at: 10, record: { id: 'm1', title: 'Weekly' } },
    ])
    await sync(phone.deps, { pushed: 0 })

    const desktop = makeDevice(newDeviceId(), sink)
    const result = await sync(desktop.deps, { pushed: 0 })
    expect(result.pulled).toBe(1)
    expect(desktop.applied).toHaveLength(1)
    expect(desktop.applied[0].record?.title).toBe('Weekly')
  })

  it('does not echo a device its own change', async () => {
    const sink = localSink(siteDir())
    const device = makeDevice(newDeviceId(), sink, [
      { entity: 'meeting', id: 'm1', at: 10, record: { id: 'm1', title: 'Weekly' } },
    ])
    await sync(device.deps, { pushed: 0 })
    const second = await sync(device.deps, { pushed: 0 })
    expect(second.applied).toHaveLength(0)
    expect(device.applied).toHaveLength(0)
  })

  it('writes each device into its own folder, so two devices never fight over a file', async () => {
    const sink = localSink(siteDir())
    const one = makeDevice('1111111111111111', sink, [
      { entity: 'meeting', id: 'm1', at: 10, record: { id: 'm1', title: 'One' } },
    ])
    const two = makeDevice('2222222222222222', sink, [
      { entity: 'meeting', id: 'm2', at: 11, record: { id: 'm2', title: 'Two' } },
    ])
    await sync(one.deps, { pushed: 0 })
    await sync(two.deps, { pushed: 0 })
    const files = await sink.list('fermented-yogurt/logs')
    expect(files).toContain('fermented-yogurt/logs/1111111111111111/000001.json')
    expect(files).toContain('fermented-yogurt/logs/2222222222222222/000001.json')
  })

  it('pushes every change, not only the first batch', async () => {
    const sink = localSink(siteDir())
    const id = newDeviceId()
    const own: Change[] = []
    for (let i = 0; i < 3; i += 1) own.push({ entity: 'meeting', id: `m${i}`, at: 10 + i, record: { id: `m${i}`, title: `M${i}` } })
    const device = makeDevice(id, sink, own)
    const result = await sync(device.deps, { pushed: 0, batchSize: 1 })
    expect(result.pushed).toBe(3)
    // one file per change, because a batch holds one change here
    const files = await sink.list('fermented-yogurt/logs')
    expect(files).toHaveLength(3)
    // the cursor moved past everything that was pushed
    expect(result.cursor).toBe(3)
  })

  it('keeps both texts when both devices changed the same notes', async () => {
    const sink = localSink(siteDir())
    const mine = 'my version'
    const theirs = 'their version'
    const desktop = makeDevice('1111111111111111', sink, [
      {
        entity: 'notes',
        id: 'm1',
        at: 10,
        record: { meetingId: 'm1', mine, enhanced: null, mineHash: hash(mine) },
      },
    ])
    await sync(desktop.deps, { pushed: 0 })

    const phone = makeDevice('2222222222222222', sink, [
      {
        entity: 'notes',
        id: 'm1',
        at: 20,
        baseHash: await hash('something else'),
        record: { meetingId: 'm1', mine: theirs, enhanced: null, mineHash: hash(theirs) },
      },
    ])
    await sync(phone.deps, { pushed: 0 })

    const result = await sync(desktop.deps, { pushed: 1 })
    expect(result.applied).toHaveLength(1)
    const text = String(result.applied[0].record?.mine)
    expect(text).toContain('my version')
    expect(text).toContain('their version')
  })

  it('says which device a conflict came from', async () => {
    const sink = localSink(siteDir())
    const mine = 'my version'
    const desktop = makeDevice('1111111111111111', sink, [
      { entity: 'notes', id: 'm1', at: 10, record: { meetingId: 'm1', mine, enhanced: null, mineHash: hash(mine) } },
    ])
    await sync(desktop.deps, { pushed: 0 })

    const theirs = 'their version'
    const phone = makeDevice('2222222222222222', sink, [
      { entity: 'notes', id: 'm1', at: 20, baseHash: hash('something else'), record: { meetingId: 'm1', mine: theirs, enhanced: null, mineHash: hash(theirs) } },
    ], 'the phone')
    await sync(phone.deps, { pushed: 0 })

    const result = await sync(desktop.deps, { pushed: 1 })
    expect(String(result.applied[0].record?.mine)).toContain('## From the phone')
  })

  it('does not read a log file it has read before', async () => {
    const { sink, reads } = counting(localSink(siteDir()))
    const phone = makeDevice('2222222222222222', sink, [
      { entity: 'meeting', id: 'm1', at: 10, record: { id: 'm1', title: 'Weekly' } },
    ])
    await sync(phone.deps, { pushed: 0 })

    const desktop = makeDevice('1111111111111111', sink)
    const first = await sync(desktop.deps, { pushed: 0 })
    expect(first.pulled).toBe(1)
    const read = reads.length
    expect(read).toBeGreaterThan(0)

    // the second round knows how far it has read: the file is not fetched again
    const second = await sync(desktop.deps, { pushed: 0, pulled: first.pulledCursor })
    expect(reads.length).toBe(read)
    expect(second.pulled).toBe(0)
    expect(second.pulledCursor['2222222222222222']).toBe(1)
  })

  it('does not guess what a log file of another format says', async () => {
    const sink = localSink(siteDir())
    const id = '2222222222222222'
    const file = {
      format: 99,
      device: id,
      seq: 1,
      at: 10,
      changes: [{ entity: 'meeting', id: 'm1', at: 10, record: { id: 'm1', title: 'From the future' } }],
    }
    await sink.put(`fermented-yogurt/logs/${id}/000001.json`, { bytes: new TextEncoder().encode(JSON.stringify(file)) })
    const desktop = makeDevice('1111111111111111', sink)
    const result = await sync(desktop.deps, { pushed: 0 })
    expect(result.pulled).toBe(0)
    expect(desktop.applied).toHaveLength(0)
  })
})
