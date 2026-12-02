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

/**
 * The written notes: the other side's when it has them, ours when it has none.
 *
 * The written notes are made by a model on one device. A device that never ran the model does not take them
 * away; only two devices that both wrote them cost one of them the text.
 */
const enhancedOf = (incoming: SyncRecord | undefined, local: SyncRecord | undefined): string | null => {
  const theirs = incoming?.enhanced
  if (typeof theirs === 'string' && theirs) return theirs
  const ours = local?.enhanced
  return typeof ours === 'string' ? ours : null
}

/**
 * Whether the text already holds this block, so it is not added a second time.
 *
 * The protocol asks for this: a client that reads the same change twice (a clock that runs ahead of the other
 * one, a site that is read again) must not pile the same paragraph under the same heading for ever.
 */
export const hasBlock = (text: string, block: string): boolean => {
  if (text.endsWith(block)) return true
  const at = text.indexOf(block)
  if (at < 0) return false
  // the block is in the text: it counts when what follows it is another heading, or nothing at all
  const after = text.slice(at + block.length)
  const next = after.split('\n').find((line) => line.trim().length > 0)
  return next === undefined || next.trimStart().startsWith('#')
}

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
      record: { ...(local.record ?? {}), ...(incoming.record ?? {}), mine: incomingText, mineHash: incomingHash, enhanced: enhancedOf(incoming.record, local.record) },
      changed: true,
    }
  }

  // both sides changed the same notes: keep both, the local text first
  const block = `\n\n${fromHeading(device)}\n\n${incomingText}`
  // the block may already be there (the same change read twice): then nothing is added
  if (hasBlock(localText, block)) return { record: local.record, changed: false }
  const merged = `${localText}${block}`
  return {
    record: {
      ...(local.record ?? {}),
      ...(incoming.record ?? {}),
      mine: merged,
      mineHash: hashText(merged),
      enhanced: enhancedOf(incoming.record, local.record),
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
