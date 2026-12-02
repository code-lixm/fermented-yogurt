import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { localSink } from '../src/storage/local'
import { toSiteRecord } from '../src/sync/service'
import { batchPath, newDeviceId, sync, type SyncDeps } from '../src/storage/sync'
import type { Change } from '../src/storage/merge'

/**
 * The examples of docs/protocol.md, as files a test can read.
 *
 * The protocol is the contract between the devices and a site: when the shapes in it change, the code and the
 * document have to change together. This test holds the code to the document.
 */
const here = dirname(fileURLToPath(import.meta.url))
const example = JSON.parse(readFileSync(join(here, 'fixtures', 'protocol', 'example.json'), 'utf8')) as {
  log: { format: number; device: string; deviceName: string; seq: number; at: number; changes: Change[] }
  records: Record<string, Record<string, unknown>>
}

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const siteDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-protocol-'))
  dirs.push(dir)
  return dir
}

describe('the protocol examples', () => {
  it('are the shapes the site records use', () => {
    expect(toSiteRecord('notes', { meetingId: '0f1c2d3e-...', mine: 'My notes', summary: null, mineHash: '9f2c...' })).toEqual(
      example.records.notes,
    )
    expect(
      toSiteRecord('segments', {
        meetingId: '0f1c2d3e-...',
        oneMic: false,
        segments: [{ startMs: 0, endMs: 1200, speaker: 'Ada', text: 'Hello', track: 'me' }],
      }),
    ).toEqual(example.records.segments)
  })

  it('are the shape of a log file a client writes', async () => {
    const sink = localSink(siteDir())
    const deviceId = newDeviceId()
    const deps: SyncDeps = {
      sink,
      deviceId,
      deviceName: example.log.deviceName,
      localChanges: async () => ({ changes: example.log.changes, cursor: 1 }),
      localCopies: async () => new Map(),
      apply: async () => {},
      nextBatch: async () => example.log.seq,
      now: () => example.log.at,
    }
    await sync(deps, { pushed: 0 })

    const path = batchPath(deviceId, example.log.seq)
    const written = JSON.parse(new TextDecoder().decode(await sink.get(path))) as typeof example.log
    expect(Object.keys(written).sort()).toEqual(Object.keys(example.log).sort())
    expect(written.format).toBe(example.log.format)
    expect(written.deviceName).toBe(example.log.deviceName)
    expect(written.seq).toBe(example.log.seq)
    expect(written.at).toBe(example.log.at)
    // the changes keep their entity, id, time and record
    expect(written.changes.map((change) => Object.keys(change).sort())).toEqual(
      example.log.changes.map((change) => Object.keys(change).sort()),
    )
    expect(written.changes[0].entity).toBe('meeting')
    expect(written.changes[1].record).toEqual(example.log.changes[1].record)
  })
})
