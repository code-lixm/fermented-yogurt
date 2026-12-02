import { createHash } from 'node:crypto'

/** The things that travel between devices. The same names the phone sync uses. */
export type Entity = 'meeting' | 'notes' | 'segments' | 'folder' | 'folderMembers' | 'people'

export type SyncRecord = Record<string, unknown>

/** One change: the new state of one thing, with the moment it was made. */
export type Change = {
  entity: Entity
  id: string
  /** when the change was made, in milliseconds since 1970; this is the clock of the merge */
  at: number
  /** the new state; absent when the thing was deleted */
  record?: SyncRecord
  /** the thing was deleted; a tombstone, never removed */
  deleted?: boolean
  /** notes only: the hash of the text the change was made from */
  baseHash?: string
}

/** The local copy of a thing: its record and when it last changed here. */
export type LocalCopy = {
  record?: SyncRecord
  at: number
}

export type MergeOutcome = {
  /** the record to keep */
  record: SyncRecord | undefined
  /** whether the local copy has to change */
  changed: boolean
  /** both sides changed the same notes and both texts are kept */
  conflicted?: boolean
}

/** The hash of a text, the way the protocol counts it: sha256 of the NFC form, hex. */
export const hashText = (text: string): string => createHash('sha256').update(text.normalize('NFC')).digest('hex')

/** The heading that says which device a text came from, when both sides changed the same notes. */
export const fromHeading = (device: string): string => `## From ${device}`

/** The text of a notes record, as a string. */
const mineOf = (record: SyncRecord | undefined): string => {
  const value = record?.mine
  return typeof value === 'string' ? value : ''
}

/**
 * Merges one incoming change into the local copy.
 *
 * The rules are the ones in docs/protocol.md: last change wins by the clock, except for notes, where both texts
 * are kept when the two devices changed the same notes without seeing each other.
 */
export function mergeChange(local: LocalCopy | undefined, incoming: Change, device = 'another device'): MergeOutcome {
  if (!local) {
    if (incoming.deleted) return { record: undefined, changed: false }
    return { record: incoming.record, changed: true }
  }
  // the clock of the merge: an older change loses, so applying a batch twice changes nothing
  if (incoming.at <= local.at) return { record: local.record, changed: false }
  if (incoming.deleted) return { record: undefined, changed: true }

  if (incoming.entity === 'notes') return mergeNotes(local, incoming, device)

  // meeting, folder, people, folderMembers and segments: the newer state is the state
  return { record: incoming.record, changed: true }
}

/** The notes rule: the same text, a change on top of ours, or both texts kept. */
function mergeNotes(local: LocalCopy, incoming: Change, device: string): MergeOutcome {
  const localText = mineOf(local.record)
  const localHash = hashText(localText)
  const incomingText = mineOf(incoming.record)
  const incomingHash = typeof incoming.record?.mineHash === 'string' ? incoming.record.mineHash : hashText(incomingText)

  // the same text: nothing to do
  if (incomingHash === localHash) return { record: local.record, changed: false }

  // the change was made on top of what we hold: take it
  if (incoming.baseHash && incoming.baseHash === localHash) {
    return {
      record: { ...(local.record ?? {}), ...(incoming.record ?? {}), mine: incomingText, mineHash: incomingHash },
      changed: true,
    }
  }

  // both sides changed the same notes: keep both, the local text first
  const merged = `${localText}\n\n${fromHeading(device)}\n\n${incomingText}`
  const enhanced = incoming.record?.enhanced ?? local.record?.enhanced
  return {
    record: {
      ...(local.record ?? {}),
      ...(incoming.record ?? {}),
      mine: merged,
      mineHash: hashText(merged),
      enhanced: enhanced ?? null,
    },
    changed: true,
    conflicted: true,
  }
}

/**
 * Merges a batch of changes into the local copies, in the order the changes come. The result says which changes
 * have to be written to the local store.
 */
export function mergeBatch(
  locals: Map<string, LocalCopy>,
  changes: readonly Change[],
  device = 'another device',
): { apply: Change[]; locals: Map<string, LocalCopy> } {
  const next = new Map(locals)
  const apply: Change[] = []
  for (const change of changes) {
    const key = `${change.entity}:${change.id}`
    const outcome = mergeChange(next.get(key), change, device)
    if (!outcome.changed) continue
    next.set(key, { record: outcome.record, at: change.at })
    apply.push({ ...change, record: outcome.record })
  }
  return { apply, locals: next }
}
