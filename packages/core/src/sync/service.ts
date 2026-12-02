/**
 * The sync service: the desktop's side of the shared-storage protocol (docs/protocol.md).
 *
 * It publishes what changed here into the site's log folder, pulls what the other devices wrote, merges the two
 * (packages/core/src/storage/merge.ts) and writes the result into the local store. The local store stays the
 * truth: the site is a copy that can be rebuilt.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  newDeviceId,
  sync,
  type Change,
  type LocalCopy,
  type SiteConfig,
  type SiteRegistry,
  type StorageSink,
} from '@fermented-yogurt/core'
import { notesHash, recordOf, type Entity } from '../store/records'
import type { Store } from '../store/store'

/** What the service remembers between runs. */
export type SyncState = {
  /** this device's id, written into every log file it publishes */
  deviceId: string
  /** what this device calls itself; a conflict on another device says this name */
  deviceName: string
  /** how far this device has pushed its own changes */
  pushed: number
  /** the batch number to write next */
  seq: number
  /** how far this device has read each other device's log, by device id */
  pulled: Record<string, number>
  /** the notes hash we published for each meeting, so baseHash means something */
  notesHashes: Record<string, string>
}

/** What one run did. */
export type SyncSummary = {
  /** the site that was used, if there is one */
  site?: string
  pulled: number
  pushed: number
  applied: number
  /** why nothing happened, when nothing did */
  note?: string
}

export type SyncDeps = {
  store: Store
  /** where the state file lives */
  dir: string
  /** the site that is in use */
  registry: SiteRegistry
  /** the fetch the sites use (the app's proxy-aware one) */
  fetch?: typeof fetch
  now?: () => number
}

/** The site's shape of a record. The app's own records use other names for two fields; this is the translation. */
export type SiteRecord = Record<string, unknown>

/** The app's record of a thing, in the shape the site protocol uses. */
export const toSiteRecord = (entity: string, record: object): SiteRecord => {
  const r = record as Record<string, unknown>
  if (entity === 'notes') {
    // the app calls the written notes "summary"; the protocol calls them "enhanced"
    return { meetingId: r.meetingId, mine: r.mine ?? '', enhanced: r.summary ?? null, mineHash: r.mineHash ?? '' }
  }
  if (entity === 'segments') {
    // the protocol keeps the sources apart, so a computer's lines and a phone's lines do not overwrite each other
    // the track of every line travels with it: that is what tells the two microphones apart
    return { meetingId: r.meetingId, sources: [{ source: 'desktop', oneMic: !!r.oneMic, segments: r.segments ?? [] }] }
  }
  return { ...r }
}

/** The app's record of a thing, in the shape the app itself uses. */
export const fromSiteRecord = (entity: string, record: SiteRecord): SiteRecord => {
  if (entity === 'notes') return { meetingId: record.meetingId, mine: record.mine ?? '', summary: record.enhanced ?? null, mineHash: record.mineHash ?? '' }
  if (entity === 'segments') {
    const sources = Array.isArray(record.sources) ? record.sources : []
    const first = (sources[0] ?? {}) as Record<string, unknown>
    return { meetingId: record.meetingId, oneMic: !!first.oneMic, segments: first.segments ?? [] }
  }
  return { ...record }
}

/** The track a source's lines belong to: this computer's mic, or the other side. */
const trackOf = (source: string): 'me' | 'them' => (source === 'desktop' ? 'me' : 'them')

/**
 * Writes a change from the site into the local store. The store's own triggers put the change into the local
 * change log, so it travels to the other devices the next time.
 */
export const applySiteChange = (store: Store, change: Change): void => {
  const record = change.record
  if (!record) return
  switch (change.entity) {
    case 'meeting': {
      const id = change.id
      const meeting = store.meeting(id)
      if (!meeting) return
      store.updateMeeting(id, {
        title: typeof record.title === 'string' ? record.title : meeting.title,
        startedAt: typeof record.startedAt === 'number' ? record.startedAt : meeting.startedAt,
        endedAt: typeof record.endedAt === 'number' ? record.endedAt : meeting.endedAt,
      })
      const trashedAt = typeof record.trashedAt === 'number' ? record.trashedAt : null
      if (trashedAt != null && !meeting.trashedAt) store.trashMeeting(id, trashedAt)
      else if (trashedAt == null && meeting.trashedAt) store.restoreMeeting(id)
      return
    }
    case 'notes': {
      if (!store.meeting(change.id)) return
      const mine = typeof record.mine === 'string' ? record.mine : ''
      const enhanced = typeof record.enhanced === 'string' ? record.enhanced : null
      store.setNotes(change.id, { mine, enhanced })
      return
    }
    case 'segments': {
      if (!store.meeting(change.id)) return
      const sources = Array.isArray(record.sources) ? record.sources : []
      const lines: Array<{ meetingId: string; track: 'me' | 'them'; startMs: number; endMs: number; text: string; speaker: string | null }> = []
      for (const entry of sources) {
        const s = entry as Record<string, unknown>
        const source = typeof s.source === 'string' ? s.source : 'desktop'
        for (const seg of (Array.isArray(s.segments) ? s.segments : []) as Array<Record<string, unknown>>) {
          lines.push({
            meetingId: change.id,
            // the track of the line itself: the source is only the fallback for old files that do not have one
            track: seg.track === 'me' || seg.track === 'them' ? seg.track : trackOf(source),
            startMs: Number(seg.startMs ?? 0),
            endMs: Number(seg.endMs ?? 0),
            text: String(seg.text ?? ''),
            speaker: typeof seg.speaker === 'string' ? seg.speaker : null,
          })
        }
      }
      store.db.prepare('DELETE FROM segments WHERE meeting_id = ?').run(change.id)
      if (lines.length) store.addSegments(lines)
      return
    }
    case 'folder': {
      const folder = store.folder(change.id)
      if (folder && typeof record.name === 'string') store.renameFolder(change.id, record.name)
      return
    }
    case 'folderMembers': {
      const folder = store.folder(change.id)
      if (!folder) return
      const wanted = new Set((Array.isArray(record.meetingIds) ? record.meetingIds : []).map(String))
      for (const meeting of store.folderMeetingChoices(change.id)) {
        if (!wanted.has(meeting.id)) store.removeFromFolder(change.id, meeting.id)
      }
      for (const id of wanted) if (store.meeting(id)) store.addToFolder(change.id, id)
      return
    }
    case 'people': {
      const email = typeof record.email === 'string' ? record.email : change.id
      if (!email) return
      const displayName = typeof record.displayName === 'string' ? record.displayName : null
      store.db.prepare('INSERT INTO people (email, display_name) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET display_name = excluded.display_name').run(email, displayName)
      return
    }
  }
}

/** The changes this device made after a cursor, in the shape the site protocol uses. */
const localChanges = async (
  store: Store,
  since: number,
  published: Record<string, string> = {},
  limit = 500,
): Promise<{ changes: Change[]; cursor: number }> => {
  const rows = store.db.prepare('SELECT seq, entity, entity_id, at FROM companion_changes WHERE seq > ? ORDER BY seq LIMIT ?').all(since, limit) as Array<Record<string, unknown>>
  const changes: Change[] = []
  for (const row of rows) {
    const entity = String(row.entity) as Entity
    const id = String(row.entity_id)
    const record = recordOf(store, entity, id)
    changes.push({
      entity,
      id,
      at: Number(row.at ?? 0),
      ...(record ? { record: toSiteRecord(entity, record) } : { deleted: true as const }),
      // the hash of the text as this device last published it: the text a change was made from
      ...(entity === 'notes' && published[id] ? { baseHash: published[id] } : {}),
    })
  }
  // the cursor these changes reach: the push walks forward with it
  const cursor = rows.length ? Number(rows[rows.length - 1].seq ?? since) : since
  return { changes, cursor }
}

/** The local copies of the things a batch touches, so the merge can compare them. */
const localCopies = async (store: Store, changes: readonly Change[], published: Record<string, string>): Promise<Map<string, LocalCopy>> => {
  const out = new Map<string, LocalCopy>()
  for (const change of changes) {
    const record = recordOf(store, change.entity as Entity, change.id)
    const row = store.db.prepare('SELECT at FROM companion_changes WHERE entity = ? AND entity_id = ?').get(change.entity, change.id)
    out.set(`${change.entity}:${change.id}`, {
      record: record ? toSiteRecord(change.entity, record) : undefined,
      at: Number((row as { at?: number } | undefined)?.at ?? 0),
    })
  }
  return out
}

/**
 * The sync service. It keeps its state in a file in the profile folder, so it survives a restart.
 */
export function createSyncService(deps: SyncDeps): {
  run(): Promise<SyncSummary>
  state(): Promise<SyncState>
  activeSite(): Promise<SiteConfig | undefined>
} {
  const stateFile = join(deps.dir, 'sync.json')
  const now = deps.now ?? (() => Date.now())

  const readState = async (): Promise<SyncState> => {
    try {
      const raw = JSON.parse(await readFile(stateFile, 'utf8')) as Partial<SyncState>
      return {
        deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
        deviceName: typeof raw.deviceName === 'string' && raw.deviceName ? raw.deviceName : hostname(),
        pushed: Number(raw.pushed ?? 0),
        seq: Number(raw.seq ?? 1),
        pulled: raw.pulled ?? {},
        notesHashes: raw.notesHashes ?? {},
      }
    } catch {
      return { deviceId: '', deviceName: hostname(), pushed: 0, seq: 1, pulled: {}, notesHashes: {} }
    }
  }

  const writeState = async (state: SyncState): Promise<void> => {
    await mkdir(deps.dir, { recursive: true })
    await writeFile(stateFile, JSON.stringify(state, null, 2))
  }

  const activeSite = async (): Promise<SiteConfig | undefined> => {
    const state = await deps.registry.state()
    if (!state.activeId) return undefined
    return state.sites.find((site) => site.id === state.activeId)
  }

  const run = async (): Promise<SyncSummary> => {
    const state = await readState()
    const site = await activeSite()
    if (!site) return { pulled: 0, pushed: 0, applied: 0, note: 'no endpoint is in use' }
    let sink: StorageSink
    try {
      const active = await deps.registry.activeSink({ fetch: deps.fetch })
      if (!active) return { pulled: 0, pushed: 0, applied: 0, note: 'no endpoint is in use' }
      sink = active.sink
    } catch (error) {
      return { pulled: 0, pushed: 0, applied: 0, site: site.label, note: error instanceof Error ? error.message : String(error) }
    }

    const deviceId = state.deviceId || newDeviceId()
    const deviceName = state.deviceName || hostname()
    const result = await sync(
      {
        sink,
        deviceId,
        deviceName,
        localChanges: (since) => localChanges(deps.store, since, state.notesHashes),
        localCopies: (changes) => localCopies(deps.store, changes, state.notesHashes),
        apply: async (changes) => {
          for (const change of changes) applySiteChange(deps.store, change)
        },
        nextBatch: async () => state.seq,
        now,
      },
      { pushed: state.pushed, pulled: state.pulled },
    )

    // the notes hashes we published: the base a later change is made from
    const notesHashes = { ...state.notesHashes }
    for (const change of result.applied) {
      if (change.entity !== 'notes') continue
      const mine = (change.record as { mine?: string } | undefined)?.mine
      if (typeof mine === 'string') notesHashes[change.id] = notesHash(mine)
    }
    await writeState({ deviceId, deviceName, pushed: result.cursor, seq: result.seq, notesHashes, pulled: result.pulledCursor })
    return { site: site.label, pulled: result.pulled, pushed: result.pushed, applied: result.applied.length }
  }

  return { run, state: readState, activeSite }
}
