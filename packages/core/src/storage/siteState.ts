import { sitePath, type StorageSink } from './types'
import type { Entity } from './merge'

/**
 * What a site holds.
 *
 * The devices write their change logs into the site; the site is the mirror. Reading the logs back is how
 * anything that is not a device (a hub in a container, a script) learns what is there.
 */

export type SiteMeeting = {
  id: string
  title: string
  startedAt: number
  endedAt?: number | null
  trashedAt?: number | null
}

type LogChange = {
  entity?: string
  id?: string
  at?: number
  deleted?: boolean
  record?: Record<string, unknown>
}

/** A change a device wrote into the site. */
export type SiteChange = { entity: Entity; id: string; at: number; record?: Record<string, unknown>; deleted?: boolean }

/** The things a change can be about. Anything else in a log is ignored. */
export const ENTITIES: readonly Entity[] = ['meeting', 'notes', 'segments', 'folder', 'folderMembers', 'people']

const logFiles = async (sink: StorageSink): Promise<string[]> => {
  try {
    return await sink.list(sitePath('logs'))
  } catch {
    return []
  }
}

/**
 * Every change the devices wrote into the site, the newest one per thing.
 *
 * The site keeps no database: it keeps the logs the devices wrote. Reading them back is how anything that is not
 * a device (the hub of a container, a script) learns what is there.
 */
export const readSiteChanges = async (sink: StorageSink): Promise<SiteChange[]> => {
  const newest = new Map<string, SiteChange>()
  for (const log of await logFiles(sink)) {
    let parsed: { changes?: LogChange[] } = {}
    try {
      parsed = JSON.parse(new TextDecoder().decode(await sink.get(log))) as { changes?: LogChange[] }
    } catch {
      // a half-written log is not worth a crash: the next round reads it again
      continue
    }
    for (const change of parsed.changes ?? []) {
      if (!change.entity || !change.id) continue
      if (!ENTITIES.includes(change.entity as Entity)) continue
      const entity = change.entity as Entity
      const at = Number(change.at ?? 0)
      const key = `${entity}:${change.id}`
      const known = newest.get(key)
      if (known && known.at > at) continue
      if (change.deleted) {
        newest.set(key, { entity, id: change.id, at, deleted: true })
        continue
      }
      if (!change.record) continue
      newest.set(key, { entity, id: change.id, at, record: change.record })
    }
  }
  return [...newest.values()]
}

/** The meetings in a site, newest first, read from the change logs the devices wrote. */
export const readSiteMeetings = async (sink: StorageSink): Promise<SiteMeeting[]> => {
  const meetings: SiteMeeting[] = []
  for (const change of await readSiteChanges(sink)) {
    if (change.entity !== 'meeting' || change.deleted || !change.record) continue
    meetings.push({
      id: change.id,
      title: String(change.record.title ?? ''),
      startedAt: Number(change.record.startedAt ?? 0),
      endedAt: (change.record.endedAt as number | null | undefined) ?? null,
      trashedAt: (change.record.trashedAt as number | null | undefined) ?? null,
    })
  }
  return meetings.sort((a, b) => b.startedAt - a.startedAt)
}

/** The words of a meeting that are on the site: its notes and its transcript. */
export const readSiteText = async (sink: StorageSink, meetingId: string): Promise<string> => {
  const parts: string[] = []
  for (const name of ['notes.md', 'transcript.json']) {
    try {
      parts.push(new TextDecoder().decode(await sink.get(sitePath('meetings', meetingId, name))))
    } catch {
      // a meeting without notes or without a transcript is still a meeting
    }
  }
  return parts.join('\n\n')
}

/** The words of a question that are worth looking for. */
export const wordsOf = (query: string): string[] => {
  const stop = new Set(['the', 'and', 'for', 'with', 'was', 'were', 'are', 'did', 'does', 'do', 'what', 'when', 'where', 'who', 'why', 'how', 'that', 'this', 'about', 'from', 'have', 'has', 'had', 'you', 'our', 'my', 'me', 'we', 'it', 'in', 'of', 'to', 'a', 'an', 'is', 'be', 'on', 'at', 'or'])
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3 && !stop.has(word))
}

/** The lines of a text that hold the words, with a little around them. */
export const snippetsOf = (text: string, query: string, limit = 5): string[] => {
  const words = wordsOf(query)
  if (!words.length) return []
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const lower = line.toLowerCase()
    if (!words.some((word) => lower.includes(word))) continue
    out.push(line.trim().slice(0, 400))
    if (out.length >= limit) break
  }
  return out
}
