import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { exportMarkdown, type AudioCopies } from '../autoExport'
import { trackFile, type AudioExt } from '../audio'
import { recordOf } from '../companion/records'
import type { Store } from '../store'
import { sitePath, type Payload } from '@fermented-yogurt/core'

export type PackedFile = { path: string; payload: Payload; contentType: string }

export type PackDeps = {
  store: Store
  /** the folder a meeting's recordings are in */
  dirOf: (id: string) => string
  /** the audio kinds to look for, in the order to look */
  exts: readonly AudioExt[]
  /** whose transcript this is: the computer, the phone or the watch */
  source?: 'desktop' | 'phone' | 'watch'
  /** whether the readable notes carry the Fermented Yogurt credit */
  credit?: boolean
}

const CONTENT_TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
}

const contentTypeOf = (path: string): string => CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'

const json = (value: unknown): Payload => ({ bytes: new TextEncoder().encode(JSON.stringify(value, null, 2)) })

/**
 * The files of one meeting, ready to be written to the site: the machine-readable records, the readable notes and
 * the audio. The records are the ones the phone sync already uses, so both clients read the same shapes.
 */
export async function packMeeting(deps: PackDeps, meetingId: string): Promise<PackedFile[]> {
  const { store } = deps
  const meeting = store.meeting(meetingId)
  if (!meeting) return []
  const source = deps.source ?? 'desktop'
  const notes = store.notes(meetingId)
  const segments = store.segments(meetingId)

  const audio: Array<{ file: string; source: string; track: string; size: number; sha256: string }> = []
  const copies: AudioCopies = {}
  const dir = deps.dirOf(meetingId)
  for (const track of ['me', 'them'] as const) {
    const file = trackFile(dir, track, deps.exts)
    if (!file) continue
    const buf = await readFile(file)
    const name = `audio-${source}-${track}.${extname(file).slice(1).toLowerCase()}`
    audio.push({ file: name, source, track, size: buf.byteLength, sha256: createHash('sha256').update(buf).digest('hex') })
    copies[track] = name
  }

  const meetingRecord = (recordOf(store, 'meeting', meetingId) ?? {}) as Record<string, unknown>
  const notesRecord = (recordOf(store, 'notes', meetingId) ?? {}) as Record<string, unknown>
  const transcript = {
    meetingId,
    sources: [
      {
        source,
        oneMic: meeting.source === 'audio-file',
        segments: segments.map(s => ({ startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text })),
      },
    ],
  }

  const files: PackedFile[] = [
    { path: sitePath('meetings', meetingId, 'meeting.json'), payload: json({ ...meetingRecord, audio }), contentType: CONTENT_TYPES['.json'] },
    { path: sitePath('meetings', meetingId, 'notes.json'), payload: json(notesRecord), contentType: CONTENT_TYPES['.json'] },
    { path: sitePath('meetings', meetingId, 'transcript.json'), payload: json(transcript), contentType: CONTENT_TYPES['.json'] },
    {
      path: sitePath('meetings', meetingId, 'notes.md'),
      payload: { bytes: new TextEncoder().encode(exportMarkdown(meeting, notes, segments, deps.credit ?? false, copies)) },
      contentType: CONTENT_TYPES['.md'],
    },
  ]
  return files
}

/** The audio files of a meeting, ready to be written: the recording itself, with its size and hash. */
export async function packAudio(deps: PackDeps, meetingId: string): Promise<PackedFile[]> {
  const source = deps.source ?? 'desktop'
  const dir = deps.dirOf(meetingId)
  const files: PackedFile[] = []
  for (const track of ['me', 'them'] as const) {
    const file = trackFile(dir, track, deps.exts)
    if (!file) continue
    const buf = await readFile(file)
    const info = await stat(file)
    files.push({
      path: sitePath('meetings', meetingId, `audio-${source}-${track}.${extname(file).slice(1).toLowerCase()}`),
      payload: { file, size: info.size, sha256: createHash('sha256').update(buf).digest('hex') },
      contentType: contentTypeOf(file),
    })
  }
  return files
}
