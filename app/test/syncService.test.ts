import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemorySecretStore, MemorySiteConfigStore, SiteRegistry, localSink, sitePath } from '@fermented-yogurt/core'
import { openStore, type Store } from '../src/main/store'
import { notesHash } from '../src/main/companion/records'
import { createSyncService, toSiteRecord } from '../src/main/syncService'

const meeting = (store: Store, title = 'Review') =>
  store.createMeeting({ title, startedAt: 1000, endedAt: 2000, state: 'done', eventId: null, app: null, attendees: [] })

const setup = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-sync-'))
  const siteDir = join(dir, 'site')
  const store = openStore(':memory:')
  const registry = new SiteRegistry(new MemorySiteConfigStore(), new MemorySecretStore())
  await registry.add({ kind: 'local', label: 'folder', target: siteDir })
  const service = createSyncService({ store, dir, registry })
  return { dir, siteDir, store, registry, service, sink: localSink(siteDir) }
}

describe('the sync service', () => {
  it('publishes what changed here into the site log', async () => {
    const { store, service, sink } = await setup()
    const m = meeting(store, 'Weekly sync')

    const summary = await service.run()
    expect(summary.pushed).toBeGreaterThan(0)

    const files = await sink.list(sitePath('logs'))
    expect(files.length).toBe(1)
    const log = JSON.parse(new TextDecoder().decode(await sink.get(files[0])))
    expect(log.format).toBe(1)
    expect(log.device).toMatch(/^[0-9a-f]{16}$/)
    const change = log.changes.find((c: { entity: string }) => c.entity === 'meeting')
    expect(change.id).toBe(m.id)
    expect(change.record.title).toBe('Weekly sync')
  })

  it('writes nothing when there is no endpoint', async () => {
    const { store, registry } = await setup()
    const empty = new SiteRegistry(new MemorySiteConfigStore(), new MemorySecretStore())
    const service = createSyncService({ store, dir: join(tmpdir(), 'fy-none'), registry: empty })
    const summary = await service.run()
    expect(summary.pushed).toBe(0)
    expect(summary.note).toBeTruthy()
    expect(registry).toBeTruthy()
  })

  it('pulls what another device wrote and keeps both texts', async () => {
    const { store, service, sink } = await setup()
    const m = meeting(store)
    store.setNotes(m.id, { mine: 'the local text' })

    // another device writes its own notes into the site
    const device = 'aaaaaaaaaaaaaaaa'
    const at = Date.now() + 60_000
    await sink.put(sitePath('logs', device, '000001.json'), {
      bytes: new TextEncoder().encode(JSON.stringify({
        format: 1,
        device,
        seq: 1,
        at,
        changes: [{ entity: 'notes', id: m.id, at, record: { meetingId: m.id, mine: 'the remote text', enhanced: null, mineHash: 'remote' }, baseHash: 'older' }],
      })),
    })

    const summary = await service.run()
    expect(summary.applied).toBe(1)
    const notes = store.notes(m.id).mine
    expect(notes).toContain('the local text')
    expect(notes).toContain('the remote text')
  })

  it('keeps the written notes when the other device only changed the text', async () => {
    const { store, service, sink } = await setup()
    const m = meeting(store)
    store.setNotes(m.id, { mine: 'mine', enhanced: 'the written notes' })

    const device = 'bbbbbbbbbbbbbbbb'
    const at = Date.now() + 60_000
    await sink.put(sitePath('logs', device, '000001.json'), {
      bytes: new TextEncoder().encode(JSON.stringify({
        format: 1,
        device,
        seq: 1,
        at,
        changes: [{ entity: 'notes', id: m.id, at, record: { meetingId: m.id, mine: 'mine', enhanced: null, mineHash: notesHash('mine') }, baseHash: 'older' }],
      })),
    })

    await service.run()
    expect(store.notes(m.id).mine).toBe('mine')
    expect(store.notes(m.id).enhanced).toBe('the written notes')
  })

  it('publishes every change, not only the first batch', async () => {
    const { store, service, sink } = await setup()
    // more changes than one batch holds (the batch holds 500)
    for (let i = 0; i < 501; i += 1) meeting(store, `Meeting ${i}`)

    const summary = await service.run()
    expect(summary.pushed).toBeGreaterThanOrEqual(501)

    const files = await sink.list(sitePath('logs'))
    let published = 0
    for (const file of files) {
      const log = JSON.parse(new TextDecoder().decode(await sink.get(file)))
      published += log.changes.length
    }
    expect(published).toBeGreaterThanOrEqual(501)
  })

  it('does not read its own log back', async () => {
    const { store, service } = await setup()
    meeting(store, 'Only once')

    await service.run()
    const second = await service.run()
    expect(second.applied).toBe(0)
  })

  it('keeps the track of every line when a transcript comes back from a site', async () => {
    const { store, service, sink } = await setup()
    const m = meeting(store)
    const device = 'cccccccccccccccc'
    const at = Date.now() + 60_000
    await sink.put(sitePath('logs', device, '000001.json'), {
      bytes: new TextEncoder().encode(JSON.stringify({
        format: 1,
        device,
        seq: 1,
        at,
        changes: [{
          entity: 'segments',
          id: m.id,
          at,
          record: {
            meetingId: m.id,
            sources: [{
              source: 'desktop',
              oneMic: false,
              segments: [
                { startMs: 0, endMs: 1000, text: 'my words', track: 'me' },
                { startMs: 1000, endMs: 2000, text: 'the other words', track: 'them' },
              ],
            }],
          },
        }],
      })),
    })

    await service.run()
    const lines = store.segments(m.id)
    expect(lines.find((line) => line.text === 'my words')?.track).toBe('me')
    expect(lines.find((line) => line.text === 'the other words')?.track).toBe('them')
  })

  it('translates the app records into the shapes the protocol uses', () => {
    expect(toSiteRecord('notes', { meetingId: 'm1', mine: 'text', summary: 'written', mineHash: 'h' })).toEqual({
      meetingId: 'm1',
      mine: 'text',
      enhanced: 'written',
      mineHash: 'h',
    })
    expect(toSiteRecord('segments', { meetingId: 'm1', oneMic: true, segments: [{ startMs: 0, endMs: 1, text: 'hi', track: 'me' }] })).toEqual({
      meetingId: 'm1',
      sources: [{ source: 'desktop', oneMic: true, segments: [{ startMs: 0, endMs: 1, text: 'hi', track: 'me' }] }],
    })
  })
})
