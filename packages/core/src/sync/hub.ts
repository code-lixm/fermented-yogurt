import type { Store } from '../store/store'
import type { Change } from '../storage/merge'
import { applySiteChange } from './service'

/**
 * Writing a site into a store that knows nothing about it.
 *
 * The app only applies changes for the meetings it has; the hub of a container has to build the meetings first,
 * because it may be the only one that has ever heard of them.
 */

/** The meetings of a site, in the order they should be written: the meetings first, then what belongs to them. */
export const orderedChanges = (changes: readonly Change[]): Change[] =>
  [...changes].sort((a, b) => (a.entity === 'meeting' ? 0 : 1) - (b.entity === 'meeting' ? 0 : 1))

/** Writes the changes of a site into a store, making the meetings it does not know yet. */
export const applySiteChanges = (store: Store, changes: readonly Change[]): number => {
  let applied = 0
  for (const change of orderedChanges(changes)) {
    if (change.entity === 'meeting' && change.record && !change.deleted && !store.meeting(change.id)) {
      const record = change.record
      const attendees = Array.isArray(record.attendees) ? record.attendees : []
      store.createMeeting(
        {
          title: String(record.title ?? 'Meeting'),
          startedAt: Number(record.startedAt ?? Date.now()),
          endedAt: typeof record.endedAt === 'number' ? record.endedAt : null,
          eventId: null,
          app: null,
          attendees: attendees as Array<{ name: string; email: string | null }>,
          state: 'done',
        },
        change.id,
      )
    }
    applySiteChange(store, change)
    applied++
  }
  return applied
}
