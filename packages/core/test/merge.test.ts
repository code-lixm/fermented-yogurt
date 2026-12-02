import { describe, expect, it } from 'vitest'
import { hashText, mergeBatch, mergeChange, type Change, type LocalCopy } from '../src/storage/merge'

const meeting = (patch: Partial<Change> = {}): Change => ({
  entity: 'meeting',
  id: 'm1',
  at: 20,
  record: { id: 'm1', title: 'New' },
  ...patch,
})

describe('merging a change', () => {
  it('takes the newer state', () => {
    const local: LocalCopy = { record: { id: 'm1', title: 'Old' }, at: 10 }
    const out = mergeChange(local, meeting())
    expect(out.changed).toBe(true)
    expect(out.record?.title).toBe('New')
  })

  it('ignores a change that is older than what we hold', () => {
    const local: LocalCopy = { record: { id: 'm1', title: 'New' }, at: 30 }
    const out = mergeChange(local, meeting({ at: 20 }))
    expect(out.changed).toBe(false)
    expect(out.record?.title).toBe('New')
  })

  it('takes a deletion', () => {
    const local: LocalCopy = { record: { id: 'f1' }, at: 1 }
    const out = mergeChange(local, { entity: 'folder', id: 'f1', at: 2, deleted: true })
    expect(out.changed).toBe(true)
    expect(out.record).toBeUndefined()
  })

  it('replaces the whole set of folder members', () => {
    const local: LocalCopy = { record: { folderId: 'f1', meetingIds: ['a'] }, at: 1 }
    const out = mergeChange(local, {
      entity: 'folderMembers',
      id: 'f1',
      at: 2,
      record: { folderId: 'f1', meetingIds: ['a', 'b'] },
    })
    expect(out.record?.meetingIds).toEqual(['a', 'b'])
  })
})

describe('merging notes', () => {
  const localNotes = (mine: string): LocalCopy => ({
    record: { meetingId: 'm1', mine, enhanced: null, mineHash: hashText(mine) },
    at: 10,
  })

  it('does nothing when both sides hold the same text', () => {
    const text = 'the same words'
    const out = mergeChange(localNotes(text), {
      entity: 'notes',
      id: 'm1',
      at: 20,
      record: { meetingId: 'm1', mine: text, enhanced: null, mineHash: hashText(text) },
    })
    expect(out.changed).toBe(false)
  })

  it('takes the other side when it was written on top of ours', () => {
    const mine = 'first'
    const theirs = 'first, and then second'
    const out = mergeChange(localNotes(mine), {
      entity: 'notes',
      id: 'm1',
      at: 20,
      baseHash: hashText(mine),
      record: { meetingId: 'm1', mine: theirs, enhanced: null, mineHash: hashText(theirs) },
    })
    expect(out.changed).toBe(true)
    expect(out.conflicted).toBeUndefined()
    expect(out.record?.mine).toBe(theirs)
  })

  it('keeps both texts when both sides changed the notes', () => {
    const mine = 'my version'
    const theirs = 'their version'
    const out = mergeChange(localNotes(mine), {
      entity: 'notes',
      id: 'm1',
      at: 20,
      baseHash: hashText('something else'),
      record: { meetingId: 'm1', mine: theirs, enhanced: null, mineHash: hashText(theirs) },
    }, 'the phone')
    expect(out.changed).toBe(true)
    expect(out.conflicted).toBe(true)
    const text = String(out.record?.mine)
    expect(text).toContain('my version')
    expect(text).toContain('their version')
    expect(text).toContain('## From the phone')
    expect(out.record?.mineHash).toBe(hashText(text))
  })

  it('keeps the written notes when the other side has none', () => {
    const local: LocalCopy = {
      record: { meetingId: 'm1', mine: 'mine', enhanced: 'the written notes', mineHash: hashText('mine') },
      at: 10,
    }
    const out = mergeChange(local, {
      entity: 'notes',
      id: 'm1',
      at: 20,
      baseHash: hashText('mine'),
      record: { meetingId: 'm1', mine: 'mine', enhanced: null, mineHash: hashText('mine') },
    })
    expect(out.record?.enhanced).toBe('the written notes')
  })

  it('does not add the same block twice when the change is read again', () => {
    const mine = 'my version'
    const theirs = 'their version'
    const incoming: Change = {
      entity: 'notes',
      id: 'm1',
      at: 20,
      baseHash: hashText('something else'),
      record: { meetingId: 'm1', mine: theirs, enhanced: null, mineHash: hashText(theirs) },
    }
    const first = mergeChange(localNotes(mine), incoming, 'the phone')
    expect(first.record?.mine).toContain('## From the phone')
    // the same change, read again (a clock that runs ahead, a site that is read twice)
    const local: LocalCopy = { record: first.record, at: 10 }
    const second = mergeChange(local, incoming, 'the phone')
    expect(second.changed).toBe(false)
    expect(String(second.record?.mine).match(/## From the phone/g)).toHaveLength(1)
  })

  it('keeps the written notes when the other side changed the notes and has none', () => {
    const local: LocalCopy = {
      record: { meetingId: 'm1', mine: 'my version', enhanced: 'the written notes', mineHash: hashText('my version') },
      at: 10,
    }
    const out = mergeChange(local, {
      entity: 'notes',
      id: 'm1',
      at: 20,
      baseHash: hashText('something else'),
      record: { meetingId: 'm1', mine: 'their version', enhanced: null, mineHash: hashText('their version') },
    }, 'the phone')
    expect(out.conflicted).toBe(true)
    expect(out.record?.enhanced).toBe('the written notes')
  })
})

describe('merging a batch', () => {
  it('applies each change once, however often the batch arrives', () => {
    const changes: Change[] = [meeting({ at: 20 }), { entity: 'folder', id: 'f1', at: 21, record: { id: 'f1', name: 'Work' } }]
    const first = mergeBatch(new Map(), changes)
    expect(first.apply).toHaveLength(2)
    const second = mergeBatch(first.locals, changes)
    expect(second.apply).toHaveLength(0)
  })

  it('keeps the newer change when two arrive for the same thing', () => {
    const first = mergeBatch(new Map(), [meeting({ at: 20, record: { id: 'm1', title: 'One' } })])
    const second = mergeBatch(first.locals, [meeting({ at: 30, record: { id: 'm1', title: 'Two' } })])
    expect(second.apply).toHaveLength(1)
    expect(second.apply[0].record?.title).toBe('Two')
  })
})
