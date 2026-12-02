/** The longest title kept; a pasted paragraph is cut */
export const TITLE_MAX = 200

/** The person's own title: spaces tidied, at most TITLE_MAX characters; blank leaves it as it was */
export function renameMeeting(store: { meeting: (id: string) => unknown; updateMeeting: (id: string, patch: { title: string; titleSource: 'user' }) => unknown }, id: string, raw: string): boolean {
  const title = raw.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX)
  if (!title || !store.meeting(id)) return false
  store.updateMeeting(id, { title, titleSource: 'user' })
  return true
}
