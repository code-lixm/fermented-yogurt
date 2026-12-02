import type { Person } from '../shared/types'

/** One meeting on the calendar, times in ms */
export type CalEvent = { id: string; title: string; start: number; end: number; attendees: Person[]; url: string | null; calendar?: CalendarSource; aliases?: string[]; ownEmail?: string | null; declined?: boolean }
export type CalendarSource = { id: string; name: string; source: string; color?: string }
export const eventIds = (event: CalEvent): string[] => [event.id, ...(event.aliases ?? [])]
export const matchesEvent = (event: CalEvent, id: string | null): boolean => !!id && eventIds(event).includes(id)
/** error: the Mac helper failed, so Fermented Yogurt can't tell (not the same as access turned off). unsupported: no calendar on this computer (Windows, Linux) */
export type CalendarStatus = 'granted' | 'denied' | 'notDetermined' | 'error' | 'unsupported'
