/** The icons and the colours a folder can have.
 *
 * The labels live in the app (they are translated); the keys and the checks are here, so the store can ask
 * whether a value is a folder icon without the app.
 */
export const FOLDER_ICON_IDS = [
  'folder', 'star', 'heart', 'flag', 'bookmark', 'briefcase', 'users', 'handshake', 'message', 'video',
  'calendar', 'clock', 'target', 'lightbulb', 'rocket', 'code', 'palette', 'megaphone', 'graduation', 'book',
  'flask', 'coffee', 'house', 'plane',
] as const
export const FOLDER_COLOR_IDS = [
  'default', 'violet', 'blue', 'teal', 'green', 'amber', 'orange', 'rose',
] as const
export type FolderIconId = (typeof FOLDER_ICON_IDS)[number]
export type FolderColor = (typeof FOLDER_COLOR_IDS)[number]
export type FolderAppearance = { icon: FolderIconId; color: FolderColor }
export const DEFAULT_FOLDER_APPEARANCE: FolderAppearance = { icon: 'folder', color: 'default' }
export const isFolderIcon = (v: unknown): v is FolderIconId => typeof v === 'string' && (FOLDER_ICON_IDS as readonly string[]).includes(v)
export const isFolderColor = (v: unknown): v is FolderColor => typeof v === 'string' && (FOLDER_COLOR_IDS as readonly string[]).includes(v)
export function isFolderAppearance(v: unknown): v is FolderAppearance {
  return !!v && typeof v === 'object' && 'icon' in v && 'color' in v && isFolderIcon(v.icon) && isFolderColor(v.color)
}
